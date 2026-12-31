#!/usr/bin/env node
// Isolated real-Windows Host probe for T06 material-list + D04/D07 partial
// filesystem receipts (scripted LLM, pinned DSH 0.3.0-rc.5 tools/AgentLoop/
// ChatBridge/AsyncTaskRunner, real Windows filesystem).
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
const pinnedModuleVersions = Object.fromEntries(['cordis', 'dsh-tools', 'dsh-tool-fs', 'dsh-agent', 'dsh-agent-loop'].map(name => {
  const manifest = JSON.parse(readFileSync(join(MODULES, '@deepseek-ai', name, 'package.json'), 'utf8'))
  return [name, manifest.version]
}))
const expectedPinnedModuleVersions = {
  cordis: '4.2.1',
  'dsh-tools': '0.3.0-rc.5',
  'dsh-tool-fs': '0.3.0-rc.5',
  'dsh-agent': '0.3.0-rc.5',
  'dsh-agent-loop': '0.3.0-rc.5',
}
if (Object.entries(pinnedModuleVersions).some(([name, version]) => version !== expectedPinnedModuleVersions[name]))
  throw new Error('Host probe requires the pinned DSH/Cordis module set: ' + JSON.stringify(pinnedModuleVersions))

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
const { createUserMessage } = await sdk('dsh-llm')
const { Context } = await sdk('cordis')
const ctx = new Context()
const disposers = []
const plans = new Map()
const streamState = new Map()
const toolResults = []
const chatReplies = []
const tasksForChat = []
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
      async function* toolCall(name, args, id) {
        const block = { type: 'tool-call', id, name, arguments: JSON.stringify(args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      }
      if (plan.kind === 'chat') {
        const text = plan.finalText ?? ('聊天正常 ' + marker)
        chatReplies.push({ marker, count, text, taskStatus: tasksForChat.map(id => runner?.tasks.get(id)?.status ?? 'unknown') })
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (plan.mode === 'followup') {
        if (followupSeen && plan.rewriteIssued !== true) {
          plan.rewriteIssued = true
          yield* toolCall('pwsh', plan.followupArgs, 'call-rewrite-' + marker)
          return
        }
        if (!followupSeen && count === 1) {
          yield* toolCall('pwsh', plan.args, 'call-' + marker)
          return
        }
      } else if (count === 1 && plan.mode === 'patch') {
        yield* toolCall('apply_patch', plan.args, 'call-' + marker)
        return
      } else if (count === 1 && (plan.mode === 'cancel' || plan.mode === 'ok')) {
        yield* toolCall('pwsh', plan.args, 'call-' + marker)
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
if (!ctx.tools.get('pwsh') || !ctx.tools.get('write') || !ctx.tools.get('apply_patch')) throw new Error('DSH tool registration incomplete')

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
let notifyOnline = true
const sent = []
function makeRunner(sink, counter) {
  return new AsyncTaskRunner({
    sendToChat: async (_chatId, text) => { sink.push({ wall: Date.now(), text: String(text) }); return ['synthetic-msg'] },
    log: () => {},
    stateFile: join(ROOT, 'state', 'tasks.json'),
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 4, timeoutMs: 60000 },
    getAdminUsers: () => deps.policy.adminUsers,
    launchAgent: task => { counter.n += 1; return bridge.launchTaskAgent(task) },
    canNotify: () => notifyOnline,
    transitionRuntimeContext: transitionRuntimeContextV1,
    validateEventContext: (context, task, sessionId) => {
      const c = deps.connection
      if (!c?.connected || !c.socket || !Number.isSafeInteger(c.accountGeneration)) return false
      return validateRuntimeContextV1(context, { channel: 'qq', actorId: task.ownerId, conversationId: task.chatId, sessionId, sessionGeneration: 1, taskId: task.id, lifecycle: 'running', accountId: c.selfId, accountGeneration: c.accountGeneration }).ok
    },
  })
}
const launchCounter = { n: 0 }
runner = makeRunner(sent, launchCounter)
bridge.asyncTasks = runner
if (bridge.bindTaskFsObservationEvents(ctx) !== true) throw new Error('project fs/observed listener unavailable')
mkdirSync(join(ROOT, 'state'), { recursive: true })
await runner.start()

const TERMINAL = ['completed', 'failed', 'cancelled']
async function waitTerminal(task, timeout = 30000) {
  const started = Date.now()
  while (!TERMINAL.includes(task.status)) {
    if (Date.now() - started > timeout) throw new Error('task timeout ' + task.status)
    await delay(25)
  }
  // A terminal status is assigned before its notification settles. Await the
  // task lifecycle promise so the probe observes the final delivery outcome.
  if (task?._done) await task._done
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

// Scenario 3: normal chat in a second real Agent completes while the task's real
// tool is still running; then one followup changes sort order and appends a total
// without launching a second task or modifying the original materials.
const marker3 = 'T06LIST-FOLLOWUP-1'
const chatMarker = 'T06LIST-CHAT-1'
const out3 = join(WORK, 'followup-list.txt')
const ps3a = [
  "$ErrorActionPreference='Stop'",
  'Start-Sleep -Milliseconds 2200',
  "$rows = @([pscustomobject]@{Name='long.wav';Ms=3000},[pscustomobject]@{Name='mid.wav';Ms=2000},[pscustomobject]@{Name='short.wav';Ms=1000}) | Sort-Object Ms -Descending",
  "$lines = @('时长从长到短：') + ($rows | ForEach-Object { '{0} ({1} ms)' -f $_.Name, $_.Ms })",
  "Set-Content -LiteralPath '" + out3.replaceAll("'", "''") + "' -Value $lines -Encoding UTF8",
].join('\n')
const ps3b = [
  "$ErrorActionPreference='Stop'",
  "$rows = @([pscustomobject]@{Name='long.wav';Ms=3000},[pscustomobject]@{Name='mid.wav';Ms=2000},[pscustomobject]@{Name='short.wav';Ms=1000}) | Sort-Object Ms",
  "$lines = @('时长从短到长：') + ($rows | ForEach-Object { '{0} ({1} ms)' -f $_.Name, $_.Ms }) + @('合计：3 个可读')",
  "Set-Content -LiteralPath '" + out3.replaceAll("'", "''") + "' -Value $lines -Encoding UTF8",
].join('\n')
const followupInstruction = '改排序：短的放前面，并在清单末尾追加可读条目总数。继续用同一个任务，不要修改原始素材，也不要新建任务。'
plans.set(marker3, { mode: 'followup', args: { command: ps3a }, followupArgs: { command: ps3b }, followupText: followupInstruction, finalText: '清单已更新：改为从短到长，并追加合计。' })
plans.set(chatMarker, { kind: 'chat', finalText: '普通聊天即时回复：我在。' })
const prompt3 = '/task 在隔离目录制作素材清单：按音频时长从长到短排序，列出无法读取的条目，写到 deliver/followup-list.txt，不要修改原始素材 ' + marker3
const receipt3 = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: prompt3 })
if (!receipt3.ok) throw new Error('task3 rejected ' + JSON.stringify(receipt3))
const task3 = runner.tasks.get(receipt3.taskId)
tasksForChat.push(task3.id)
for (let i = 0; i < 100 && task3.status !== 'running'; i++) await delay(25)
// A separate real Agent/session handles ordinary chat while task3's tool sleeps.
const chatHandle = await ctx.agents.create({ sessionId: 'onebot-chat-probe-1', meta: { cwd: WORK }, agentOptions: registry.modelWiring(), setup: async () => {} })
const chatStart = Date.now()
await Promise.resolve(chatHandle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '普通聊天：忙不忙？ ' + chatMarker }], source: { kind: 'plugin:dsh-onebot' } })))
await Promise.race([
  chatHandle.agent.whenIdle(),
  delay(1800).then(() => { throw new Error('ordinary chat was blocked by running task') }),
])
const chatDurationMs = Date.now() - chatStart
const taskStatusAfterChat = task3.status
const chatReply = chatReplies.find(item => item.marker === chatMarker)
let followupReady = false
for (let i = 0; i < 100; i++) {
  if (runner.active.get(task3.id)?.acceptingFollowup === true) { followupReady = true; break }
  await delay(25)
}
const followupRes = await runner.followup({ chatId: 'private:10001', userId: '10001', taskId: task3.id, instruction: followupInstruction })
await waitTerminal(task3, 30000)
await delay(200)
const listText3 = existsSync(out3) ? readFileSync(out3, 'utf8') : ''
const result3 = {
  status: task3.status, toolCalls: task3.toolCalls, toolResults: task3.toolResults, toolErrors: task3.toolErrors,
  attempts: task3.attempts, followupCount: task3.followupCount ?? 0, followupReady, followupResponse: followupRes,
  promptUnchanged: task3.prompt === prompt3.replace(/^\/task\s+/, ''), sessionId: task3.sessionId ?? null,
  chat: { durationMs: chatDurationMs, reply: chatReply?.text ?? null, taskStatusAfterChat, replies: chatReplies.slice() },
  listText: listText3,
  notifications: sent.filter(item => item.text.includes('[' + task3.id + ']')).map(item => item.text),
}
writeFileSync(join(RESULTS, 'result-chat-followup.json'), JSON.stringify(result3, null, 2))
const pass3 = task3.status === 'completed' && task3.toolErrors === 0 && task3.toolCalls >= 2 && task3.attempts === 1 &&
  result3.followupCount === 1 && followupReady && followupRes.ok === true && result3.promptUnchanged === true &&
  chatReply?.text === '普通聊天即时回复：我在。' && taskStatusAfterChat === 'running' && chatDurationMs < 1800 &&
  /时长从短到长：/.test(listText3) && /short\.wav \(1000 ms\)[\s\S]*mid\.wav \(2000 ms\)[\s\S]*long\.wav \(3000 ms\)/.test(listText3) &&
  /合计：3 个可读/.test(listText3) && !/时长从长到短：/.test(listText3) &&
  result3.notifications.length === 1 && /清单已更新/.test(result3.notifications[0] ?? '')
try { await chatHandle.dispose() } catch (e) { writeFileSync(join(RESULTS, 'chat-dispose-error.txt'), String(e?.stack ?? e)) }

// Scenario 4: notification offline at completion; restarting from the same state
// file delivers the existing completed result once and never re-runs the task.
const marker4 = 'T06LIST-NOTIFY-1'
const out4 = join(WORK, 'notify-once.txt')
plans.set(marker4, { mode: 'ok', args: { command: "Set-Content -LiteralPath '" + out4.replaceAll("'", "''") + "' -Value 'CREATED-ONCE' -Encoding ASCII" }, finalText: '通知恢复测试完成。' })
notifyOnline = false
const receipt4 = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 写入一次性通知测试文件，不要重复执行 ' + marker4 })
const task4 = runner.tasks.get(receipt4.taskId)
await waitTerminal(task4, 30000)
await delay(200)
const beforeStop4 = {
  status: task4.status, attempts: task4.attempts, toolCalls: task4.toolCalls, toolResults: task4.toolResults,
  deliveryState: task4.deliveryState ?? 'pending', notified: task4.notified === true,
  file: existsSync(out4) ? readFileSync(out4, 'utf8').trim() : null, launchCount: launchCounter.n,
  notifications: sent.filter(item => item.text.includes('[' + task4.id + ']')).length,
}
await runner.stop()
bridge.unbindTaskFsObservationEvents()
notifyOnline = true
const sent2 = []
const counter2 = { n: 0 }
const runner2 = makeRunner(sent2, counter2)
runner = runner2
bridge.asyncTasks = runner2
if (bridge.bindTaskFsObservationEvents(ctx) !== true) throw new Error('project fs/observed listener unavailable after restore')
await runner2.start()
await runner2.notifyPending()
await delay(150)
const afterFirst4 = sent2.filter(item => item.text.includes('[' + task4.id + ']')).map(item => item.text)
await runner2.notifyPending()
await delay(150)
const afterSecond4 = sent2.filter(item => item.text.includes('[' + task4.id + ']')).map(item => item.text)
const task4r = runner2.tasks.get(task4.id)
const result4 = {
  beforeStop: beforeStop4, afterRestart: {
    status: task4r?.status ?? null, attempts: task4r?.attempts ?? null, toolCalls: task4r?.toolCalls ?? null,
    deliveryState: task4r?.deliveryState ?? null, notified: task4r?.notified === true,
    file: existsSync(out4) ? readFileSync(out4, 'utf8').trim() : null,
    launchCount: counter2.n, notificationCountFirst: afterFirst4.length, notificationCountSecond: afterSecond4.length,
    notificationText: afterFirst4[0] ?? null,
  },
}
writeFileSync(join(RESULTS, 'result-notify-recovery.json'), JSON.stringify(result4, null, 2))
const pass4 = beforeStop4.status === 'completed' && beforeStop4.notifications === 0 && beforeStop4.file === 'CREATED-ONCE' &&
  afterFirst4.length === 1 && afterSecond4.length === 1 && task4r?.status === 'completed' && task4r?.attempts === beforeStop4.attempts &&
  task4r?.toolCalls === beforeStop4.toolCalls && counter2.n === 0 && result4.afterRestart.file === 'CREATED-ONCE' &&
  /✅ 后台任务/.test(afterFirst4[0] ?? '') && /通知恢复测试完成/.test(afterFirst4[0] ?? '')

// Scenario 5: real DSH apply_patch commits the first file, then a user cancel
// is triggered synchronously by the existing fs/observed event. The caller
// receives only generic ABORTED, while the project keeps the positive receipt.
const marker5 = 'T06LIST-PARTIAL-RECEIPT-1'
const partialDir = join(WORK, 'partial-receipt')
mkdirSync(partialDir, { recursive: true })
const partialPatch = [
  '*** Begin Patch',
  '*** Add File: partial-receipt/first.txt',
  '+first',
  '*** Add File: partial-receipt/second.txt',
  '+second',
  '*** Add File: partial-receipt/third.txt',
  '+third',
  '*** End Patch',
].join('\n')
plans.set(marker5, { mode: 'patch', args: { input: partialPatch }, finalText: '补丁调用结束。' })
const partialEvents = []
let cancelPromise
let cancelIssued = false
const partialOff = ctx.on('fs/observed', (target, observation, actor) => {
  try {
    if (actor?.name !== 'apply_patch') return
    const match = [...runner2.active.entries()].find(([id, live]) =>
      runner2.tasks.get(id)?.prompt?.includes(marker5) &&
      live?.handle?.agent?.session === actor?.agent?.session)
    if (!match) return
    partialEvents.push({ path: target?.displayPath ?? '', kind: observation?.kind ?? '' })
    if (!cancelIssued) {
      cancelIssued = true
      cancelPromise = runner2.handleCommand({
        chatId: 'private:10001', userId: '10001', text: '/task cancel ' + match[0],
      })
      try { Promise.resolve(match[1].handle?.cancel?.({ kind: 'user' })).catch(() => {}) } catch {}
    }
  } catch {}
})
notifyOnline = false
const beforePartialLaunch = counter2.n
const receipt5 = await runner2.handleCommand({
  chatId: 'private:10001', userId: '10001',
  text: '/task 在隔离目录创建三份文件，允许在首项提交后取消 ' + marker5,
})
if (!receipt5.ok) throw new Error('partial receipt task rejected ' + JSON.stringify(receipt5))
const task5 = runner2.tasks.get(receipt5.taskId)
await waitTerminal(task5)
if (cancelPromise) await cancelPromise
partialOff()
const partialFiles = {
  first: existsSync(join(partialDir, 'first.txt')),
  second: existsSync(join(partialDir, 'second.txt')),
  third: existsSync(join(partialDir, 'third.txt')),
  firstText: existsSync(join(partialDir, 'first.txt')) ? readFileSync(join(partialDir, 'first.txt'), 'utf8') : null,
}
const partialNotificationBeforeRecovery = sent2.filter(item =>
  item.text.includes('[' + task5.id + ']') && item.text.includes('宿主文件观察回执')).map(item => item.text)
const partialToolResults = toolResults.filter(item => item.sessionId === task5.sessionId)
const partialReceiptPaths = (task5.effectReceipts ?? []).map(item => String(item.path).replaceAll('\\', '/'))

// Force the partial-result notification to fail, then restore the runner from
// disk and retry only delivery. The cancelled task must not be relaunched.
await runner2.stop()
bridge.unbindTaskFsObservationEvents()
notifyOnline = true
const sent3 = []
const counter3 = { n: 0 }
const runner3 = makeRunner(sent3, counter3)
runner = runner3
bridge.asyncTasks = runner3
if (bridge.bindTaskFsObservationEvents(ctx) !== true) throw new Error('project fs/observed listener unavailable after partial restore')
await runner3.start()
await runner3.notifyPending()
await delay(150)
const task5r = runner3.tasks.get(task5.id)
const partialNotification = sent3.filter(item =>
  item.text.includes('[' + task5.id + ']') && item.text.includes('宿主文件观察回执')).map(item => item.text)
const restoredReceiptPaths = (task5r?.effectReceipts ?? []).map(item => String(item.path).replaceAll('\\', '/'))
const result5 = {
  status: task5r?.status, effectStatus: task5r?.effectStatus, attempts: task5r?.attempts,
  toolCalls: task5r?.toolCalls, toolResults: task5r?.toolResults, toolErrors: task5r?.toolErrors,
  observedEvents: partialEvents, files: partialFiles, receipts: task5r?.effectReceipts ?? [],
  receiptCount: task5r?.effectReceiptCount ?? 0, notificationsBeforeRecovery: partialNotificationBeforeRecovery,
  notificationsAfterRecovery: partialNotification, deliveryState: task5r?.deliveryState,
  outerToolResults: partialToolResults, launchDelta: counter2.n - beforePartialLaunch,
  launchesAfterRestore: counter3.n,
}
writeFileSync(join(RESULTS, 'result-partial-receipt.json'), JSON.stringify(result5, null, 2))
const pass5 = task5r?.status === 'cancelled' && task5r?.effectStatus === 'unknown' && task5r?.attempts === 1 &&
  partialEvents.length === 1 && partialFiles.first && !partialFiles.second && !partialFiles.third &&
  partialFiles.firstText === 'first\n' && task5r?.effectReceipts?.length === 1 &&
  restoredReceiptPaths.some(path => path.endsWith('partial-receipt/first.txt')) &&
  task5r?.effectReceiptCount === 1 && result5.launchDelta === 1 && counter3.n === 0 &&
  partialToolResults.some(item => item.isError && /tool call aborted/i.test(item.text)) &&
  partialNotificationBeforeRecovery.length === 0 && partialNotification.length === 1 &&
  task5r?.deliveryState === 'sent-confirmed' &&
  /first\.txt/.test(partialNotification[0]) && /未观察到回执的操作仍未知/.test(partialNotification[0]) &&
  !/second\.txt：操作后观察为/.test(partialNotification[0]) &&
  !/重新派发|自动重试|已恢复原样/.test(partialNotification[0])

// Scenario 6: the same pinned apply_patch tool completes all operations. The
// host event observer records each committed path without downgrading success.
const marker6 = 'T06LIST-COMPLETE-RECEIPTS-1'
const completeDir = join(WORK, 'complete-receipts')
mkdirSync(completeDir, { recursive: true })
const completePatch = [
  '*** Begin Patch',
  '*** Add File: complete-receipts/first.txt',
  '+first',
  '*** Add File: complete-receipts/second.txt',
  '+second',
  '*** Add File: complete-receipts/third.txt',
  '+third',
  '*** End Patch',
].join('\n')
plans.set(marker6, { mode: 'patch', args: { input: completePatch }, finalText: '三项文件均已完成。' })
const beforeCompleteLaunch = counter3.n
const receipt6 = await runner3.handleCommand({
  chatId: 'private:10001', userId: '10001',
  text: '/task 在隔离目录完整创建三份文件并核对 ' + marker6,
})
if (!receipt6.ok) throw new Error('complete receipt task rejected ' + JSON.stringify(receipt6))
const task6 = runner3.tasks.get(receipt6.taskId)
await waitTerminal(task6)
const completeFiles = ['first.txt', 'second.txt', 'third.txt'].map(name => ({
  name, exists: existsSync(join(completeDir, name)),
  text: existsSync(join(completeDir, name)) ? readFileSync(join(completeDir, name), 'utf8') : null,
}))
const completePaths = (task6.effectReceipts ?? []).map(item => String(item.path).replaceAll('\\', '/'))
const completeNotification = sent3.filter(item => item.text.includes('[' + task6.id + ']')).map(item => item.text)
const result6 = {
  status: task6.status, effectStatus: task6.effectStatus, attempts: task6.attempts,
  toolCalls: task6.toolCalls, toolResults: task6.toolResults, toolErrors: task6.toolErrors,
  files: completeFiles, receipts: task6.effectReceipts ?? [], receiptCount: task6.effectReceiptCount ?? 0,
  notifications: completeNotification, launchDelta: counter3.n - beforeCompleteLaunch,
}
writeFileSync(join(RESULTS, 'result-complete-receipts.json'), JSON.stringify(result6, null, 2))
const pass6 = task6.status === 'completed' && task6.toolErrors === 0 && task6.attempts === 1 &&
  task6.toolCalls === 1 && task6.effectReceipts?.length === 3 && task6.effectReceiptCount === 3 &&
  completeFiles.every(item => item.exists && item.text === item.name.replace('.txt', '') + '\n') &&
  completePaths.some(path => path.endsWith('complete-receipts/first.txt')) &&
  completePaths.some(path => path.endsWith('complete-receipts/second.txt')) &&
  completePaths.some(path => path.endsWith('complete-receipts/third.txt')) &&
  result6.launchDelta === 1 && completeNotification.length === 1 &&
  /✅ 后台任务/.test(completeNotification[0]) && /三项文件均已完成/.test(completeNotification[0]) &&
  !/待核对|不代表实际验收结果/.test(completeNotification[0])

let cleanupOk = false
try {
  await runner.stop()
  bridge.unbindTaskFsObservationEvents()
  for (const dispose of disposers.reverse()) await dispose()
  cleanupOk = true
} catch (e) { writeFileSync(join(RESULTS, 'cleanup-error.txt'), String(e?.stack ?? e)) }
const summary = {
  pass: pass1 && pass2 && pass3 && pass4 && pass5 && pass6,
  passMaterialList: pass1, passCancel: pass2, passConcurrentChatFollowup: pass3,
  passNotifyRecovery: pass4, passPartialReceipt: pass5, passCompleteReceipts: pass6,
  pinnedModuleVersions, cleanupOk, root: ROOT,
  resultFiles: ['result-material-list.json', 'result-cancel.json', 'result-chat-followup.json',
    'result-notify-recovery.json', 'result-partial-receipt.json', 'result-complete-receipts.json'],
}
writeFileSync(join(RESULTS, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary))
// Deliberately retain the isolated run-root for evidence; caller decides removal.
process.exitCode = summary.pass && cleanupOk ? 0 : 1
