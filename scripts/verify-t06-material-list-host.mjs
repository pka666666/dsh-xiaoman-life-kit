#!/usr/bin/env node
// Isolated real-Windows Host probe for T06 material-list task (scripted LLM,
// real DSH 0.3.0-rc.5 tools/AgentLoop/ChatBridge/AsyncTaskRunner, real fs).
// This is NOT a real-model or real-QQ acceptance. Every touched file is under
// a disposable --run-root tree; the tree is retained locally as evidence.
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve, relative, sep } from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const argv = process.argv.slice(2)
const arg = k => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined }
const ROOT = resolve(arg('run-root') ?? '')
const MODULES = resolve(arg('modules') ?? '')
if (!arg('run-root') || !arg('modules')) throw new Error('usage: verify-t06-material-list-host.mjs --run-root <isolated-dir> --modules <DSH-node_modules> [--ffmpeg <ffmpeg>]')
if (!ROOT.toLowerCase().startsWith('d:\\xiaoman-acceptance-') && !ROOT.includes('t06-host')) throw new Error('run-root must be an isolated acceptance directory')
if (existsSync(ROOT) && readdirSync(ROOT).some(n => !['profiles', 'shared'].includes(n))) throw new Error('run-root must only contain prepared profiles/ and shared/ trees: ' + ROOT)
mkdirSync(ROOT, { recursive: true })
const RESULTS = join(ROOT, 'results')
mkdirSync(RESULTS, { recursive: true })
const WORK = join(ROOT, 'work')
mkdirSync(WORK, { recursive: true })
process.chdir(WORK)
const INSTALLED = join(ROOT, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq')
const SHARED = join(ROOT, 'shared')
if (!existsSync(INSTALLED) || !existsSync(SHARED)) throw new Error('patched profile package/shared missing under run-root')

const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex')
const snapshot = dir => {
  const out = []
  const walk = d => {
    for (const ent of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(d, ent.name)
      const rel = relative(dir, full).split(sep).join('/')
      if (ent.isDirectory()) { out.push({ rel, type: 'dir' }); walk(full) }
      else { const st = statSync(full); out.push({ rel, type: 'file', size: st.size, mtimeMs: st.mtimeMs, sha256: sha(full) }) }
    }
  }
  walk(dir)
  return out
}

// Synthesize real PCM WAV files with known durations (ms) without external media.
function writeWav(file, seconds) {
  const sampleRate = 8000
  const samples = Math.max(1, Math.round(sampleRate * seconds))
  const data = Buffer.alloc(samples, 0x80)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  writeFileSync(file, Buffer.concat([header, data]))
}

const hooks = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent("export default class Disabled { constructor(){throw Error('no network')} } export {Disabled as WebSocketServer}") }
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(INSTALLED).href + '/')) return { shortCircuit: true, url: pathToFileURL(createRequire(resolve(MODULES, '../package.json')).resolve(spec)).href }
    if (spec === '@napi-rs/canvas') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent("export const GlobalFonts = {}; export function createCanvas(){ throw Error('no rendering') } export { createCanvas as loadImage }") }
    return next(spec, context)
  },
})
let ChatBridge, AsyncTaskRunner, transitionRuntimeContextV1, validateRuntimeContextV1
try {
  ({ ChatBridge } = await import(pathToFileURL(join(INSTALLED, 'lib/bridge.js')).href))
  ;({ AsyncTaskRunner } = await import(pathToFileURL(join(INSTALLED, 'lib/async-task-runner.js')).href))
  ;({ transitionRuntimeContextV1, validateRuntimeContextV1 } = await import(pathToFileURL(join(SHARED, 'runtime-context.mjs')).href))
} finally { hooks.deregister() }

const sdk = async name => import(pathToFileURL(join(MODULES, '@deepseek-ai', name, 'lib/index.js')).href)
const { Context } = await sdk('cordis')
const ctx = new Context()
const disposers = []
const plans = new Map()
const streamState = new Map()
const toolResults = []
function blocksText(message) {
  const c = message?.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(b => typeof b === 'string' ? b : b?.text ?? b?.content ?? '').join('')
  return ''
}
function findMarker(messages) {
  for (const m of messages ?? []) for (const match of blocksText(m).matchAll(/T06LIST-[A-Z0-9-]+/g)) if (plans.has(match[0])) return match[0]
  return undefined
}
const llm = {
  async prepareCall(config) {
    return { config, adapterDefaults: {}, async *stream(request) {
      const marker = findMarker(request.messages)
      if (!marker) throw new Error('scripted LLM received no known T06 marker')
      const plan = plans.get(marker)
      const count = (streamState.get(marker) ?? 0) + 1
      streamState.set(marker, count)
      const followupSeen = (request.messages ?? []).some(m => blocksText(m).includes(plan.followupText ?? '\u0000'))
      if (count === 1 && plan.mode === 'cancel') {
        const block = { type: 'tool-call', id: 'call-' + marker, name: 'pwsh', arguments: JSON.stringify(plan.args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (count === 1) {
        const block = { type: 'tool-call', id: 'call-' + marker, name: 'pwsh', arguments: JSON.stringify(plan.args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const text = plan.finalText ?? ('已完成 ' + marker)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  },
}
ctx.provide('llm', llm)
let runner
ctx.on('session/event', (session, event) => {
  if (event?.type === 'tool/result') {
    const msg = event.data?.message
    toolResults.push({ sessionId: session?.id, callId: msg?.toolCallId ?? msg?.source?.callId, isError: msg?.isError === true, text: Array.isArray(msg?.content) ? msg.content.map(b => b?.text ?? '').join('').slice(0, 500) : '' })
  }
  try { runner?.onSessionEvent?.(session?.id ?? session, event) } catch {}
})
async function mount(name, config) {
  const mod = await sdk(name)
  const plugin = mod.default ?? mod
  const fiber = config === undefined ? ctx.plugin(plugin) : ctx.plugin(plugin, config)
  disposers.push(() => fiber.dispose())
  await fiber.await()
}
for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools', 'dsh-tool-registry-native', 'dsh-subprocess-local', 'dsh-jobs-local', 'dsh-shell-env']) await mount(name)
await mount('dsh-pwsh-local', { cwd: WORK, pwshPath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' })
await mount('dsh-fs-local', { cwd: WORK })
await mount('dsh-working-directory', { defaultDirectory: WORK })
await mount('dsh-agent')
await mount('dsh-agent-loop')
await mount('dsh-tool-jobs', {})
await mount('dsh-tool-pwsh', {})
await mount('dsh-tool-fs', {})
if (!ctx.tools.get('pwsh') || !ctx.tools.get('write')) throw new Error('DSH tool registration incomplete')

const attached = new Set()
const workspace = { attachSession(id) { attached.add(id) }, detachSession(id) { attached.delete(id) } }
const deps = {
  agents: ctx.agents, ctx, sessionEvents: ctx,
  policy: { adminUsers: ['10001', '20002'] },
  connection: { selfId: 'bot-01', socket: { id: 'offline-socket-1' }, accountGeneration: 1, connected: true },
  config: {}, log() {},
  workspaceRegistry: { resolveByPath: () => workspace, create() { throw new Error('unexpected workspace create') } },
}
const registry = { effectiveCwd: () => WORK, modelWiring: () => ({ provider: 'offline', model: 'probe' }) }
const bridge = Object.assign(Object.create(ChatBridge.prototype), { deps, stopping: false, registry })
const sent = []
runner = new AsyncTaskRunner({
  sendToChat: async (_chatId, text) => { sent.push({ wall: Date.now(), text: String(text) }); return ['synthetic-msg'] },
  log: () => {},
  stateFile: join(ROOT, 'state', 'tasks.json'),
  settings: { enabled: true, maxConcurrent: 2, maxQueued: 4, timeoutMs: 60000 },
  getAdminUsers: () => deps.policy.adminUsers,
  launchAgent: task => bridge.launchTaskAgent(task),
  canNotify: () => true,
  transitionRuntimeContext: transitionRuntimeContextV1,
  validateEventContext: (context, task, sessionId) => {
    const c = deps.connection
    if (!c?.connected || !c.socket || !Number.isSafeInteger(c.accountGeneration)) return false
    return validateRuntimeContextV1(context, { channel: 'qq', actorId: task.ownerId, conversationId: task.chatId, sessionId, sessionGeneration: 1, taskId: task.id, lifecycle: 'running', accountId: c.selfId, accountGeneration: c.accountGeneration }).ok
  },
})
bridge.asyncTasks = runner
mkdirSync(join(ROOT, 'state'), { recursive: true })
await runner.start()

const TERMINAL = ['completed', 'failed', 'cancelled']
async function waitTerminal(task, timeout = 30000) {
  const started = Date.now()
  while (!TERMINAL.includes(task.status)) {
    if (Date.now() - started > timeout) throw new Error('task timeout ' + task.status)
    await delay(25)
  }
}

// Prepare isolated real media directory (originals must remain untouched).
const materials = join(WORK, '素材 目录')
mkdirSync(materials, { recursive: true })
writeWav(join(materials, 'short.wav'), 1.0)
writeWav(join(materials, 'long.wav'), 3.0)
writeWav(join(materials, 'mid.wav'), 2.0)
writeFileSync(join(materials, 'broken.wav'), 'NOT A WAV FILE - unreadable material entry\n')
const beforeMaterials = snapshot(materials)
const outputDir = join(WORK, 'deliver')
mkdirSync(outputDir, { recursive: true })
const outFile = join(outputDir, 'duration-list.txt')
const ffmpeg = arg('ffmpeg') ?? 'ffmpeg'
const marker = 'T06LIST-MAT-1'
const ps = [
  "$ErrorActionPreference='Stop'",
  "$dir='" + materials.replaceAll("'", "''") + "'",
  "$out='" + outFile.replaceAll("'", "''") + "'",
  "$ff='" + ffmpeg + "'",
  "$rows = Get-ChildItem -LiteralPath $dir -File | ForEach-Object {",
  "  $name=$_.Name; $ms=$null",
  "  if ($name -like '*.wav') { $prev=$ErrorActionPreference; $ErrorActionPreference='Continue'; try { $line = ((& $ff -hide_banner -i $_.FullName 2>&1) | Out-String) } finally { $ErrorActionPreference=$prev }; if ($line -match 'Duration: (\\d+):(\\d+):(\\d+)\\.(\\d+)') { $ms = [int64]$Matches[1]*3600000 + [int64]$Matches[2]*60000 + [int64]$Matches[3]*1000 + [int64]($Matches[4].PadRight(3,'0').Substring(0,3)) } }",
  "  [pscustomobject]@{ Name=$name; Ms=$ms }",
  "}",
  "$ok = $rows | Where-Object { $null -ne $_.Ms } | Sort-Object Ms -Descending",
  "$bad = $rows | Where-Object { $null -eq $_.Ms } | Sort-Object Name",
  "$lines = @('时长从长到短：') + ($ok | ForEach-Object { '{0} ({1} ms)' -f $_.Name, $_.Ms }) + @('无法读取：') + ($bad | ForEach-Object { $_.Name })",
  "Set-Content -LiteralPath $out -Value $lines -Encoding UTF8",
].join('\n')
plans.set(marker, { mode: 'ok', args: { command: ps }, finalText: '素材清单已生成，原始素材未修改。' })
const receipt = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 在隔离目录制作素材清单：按音频时长从长到短排序，列出无法读取的条目，写到 deliver/duration-list.txt，不要修改原始素材 ' + marker })
if (!receipt.ok) throw new Error('task rejected ' + JSON.stringify(receipt))
const task1 = runner.tasks.get(receipt.taskId)
await waitTerminal(task1)
const afterMaterials = snapshot(materials)
const listText = existsSync(outFile) ? readFileSync(outFile, 'utf8') : ''
const result1 = {
  status: task1.status, toolCalls: task1.toolCalls, toolResults: task1.toolResults, toolErrors: task1.toolErrors,
  attempts: task1.attempts, receiptText: sent[0]?.text, notifications: sent.slice(1).map(item => item.text),
  listText, originalsUnchanged: JSON.stringify(beforeMaterials) === JSON.stringify(afterMaterials), beforeMaterials, afterMaterials, toolResults: toolResults.slice(),
}
writeFileSync(join(RESULTS, 'result-material-list.json'), JSON.stringify(result1, null, 2))
const pass1 = task1.status === 'completed' && task1.toolErrors === 0 && task1.attempts === 1 &&
  result1.originalsUnchanged && /时长从长到短：/.test(listText) && /long\.wav \(3000 ms\)[\s\S]*mid\.wav \(2000 ms\)[\s\S]*short\.wav \(1000 ms\)/.test(listText) &&
  /无法读取：[\s\S]*broken\.wav/.test(listText) && sent.filter(x => x.text.includes('[' + task1.id + ']')).length === 1

// Scenario 2: status while running + cancel during a real delayed pwsh write; late write must not happen.
const marker2 = 'T06LIST-CANCEL-1'
const late = join(WORK, 'late-cancel.txt')
plans.set(marker2, { mode: 'cancel', args: { command: "Start-Sleep -Milliseconds 2500; Set-Content -LiteralPath '" + late.replaceAll("'", "''") + "' -Value 'SHOULD_NOT_EXIST'" } })
const receipt2 = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 延迟写入测试 ' + marker2 })
const task2 = runner.tasks.get(receipt2.taskId)
await delay(300)
const statusRunning = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task status ' + task2.id })
const cancel = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task cancel ' + task2.id })
await waitTerminal(task2)
await delay(800)
const result2 = {
  status: task2.status, effectStatus: task2.effectStatus, cancelRequested: task2.cancelRequested ?? false, attempts: task2.attempts,
  runningStatusText: sent.find(item => item.text.includes('独立会话执行中'))?.text ?? null,
  cancelResponse: cancel,
  notifications: sent.filter(item => item.text.includes('[' + task2.id + ']')).map(item => item.text),
  lateExists: existsSync(late),
}
writeFileSync(join(RESULTS, 'result-cancel.json'), JSON.stringify(result2, null, 2))
const pass2 = result2.status === 'cancelled' && result2.effectStatus === 'unknown' && result2.lateExists === false &&
  /独立会话执行中/.test(result2.runningStatusText ?? '') && /待核对|可能部分生效/.test(result2.notifications.join('\n'))

let cleanupOk = false
try {
  for (const dispose of disposers.reverse()) await dispose()
  await runner.stop()
  cleanupOk = true
} catch (e) { writeFileSync(join(RESULTS, 'cleanup-error.txt'), String(e?.stack ?? e)) }
const summary = { pass: pass1 && pass2, passMaterialList: pass1, passCancel: pass2, cleanupOk, root: ROOT, resultFiles: ['result-material-list.json', 'result-cancel.json'] }
writeFileSync(join(RESULTS, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary))
// Deliberately retain the isolated run-root for evidence; caller decides removal.
process.exitCode = summary.pass && cleanupOk ? 0 : 1
