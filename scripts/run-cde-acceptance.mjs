#!/usr/bin/env node
// Orchestrates the isolated C/D real-host probe. It never imports DSH or the QQ plugin itself:
// it copies the read-only upstream onebot package into a disposable scratch tree, overlays the
// worktree files, launches a child with private HOME/DSH_HOME/TEMP, preserves logs, verifies no
// recorded probe PID survives, and removes only that scratch tree.
// It runs unchanged from either a lane worktree (r3-acceptance/lanes/<lane>/scripts) or the
// integrated acceptance checkout (r3-acceptance/repo/scripts): sources come from the parent of
// this script's directory, and the acceptance root is the nearest ancestor that owns the
// extracted upstream package and the artifacts directory.
import { cpSync, existsSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const LANE = resolve(SCRIPT_DIR, '..')
function findAcceptanceRoot(start) {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, 'upstream', 'onebot-0.12.1', 'package')) && existsSync(join(dir, 'artifacts'))) return dir
    const parent = dirname(dir)
    if (parent === dir) throw new Error(`acceptance root not found above ${LANE}: expected an ancestor with upstream/onebot-0.12.1/package and artifacts/`)
    dir = parent
  }
}
const R3 = findAcceptanceRoot(LANE)
const argv = process.argv.slice(2)
const arg = k => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined }
const groups = (arg('groups') ?? 'C,D').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
const stamp = new Date().toISOString().replace(/[-:T]/g, '').replace(/\..+$/, '').slice(0, 14)
const runId = arg('run-id') ?? `cde-${stamp}`
if (!/^cde-[A-Za-z0-9-]+$/.test(runId)) throw new Error('run-id must start cde- and be a plain name')
const NODE = arg('node') ?? 'D:\\AI\\resources\\runtime\\primary-runtime\\dependencies\\node\\bin\\node.exe'
const MODULES = 'D:\\AI\\resources\\app\\dsh\\node_modules'
const root = join(R3, 'scratch', runId)
const logs = join(R3, 'artifacts', 'logs', runId)
const upstream = join(R3, 'upstream', 'onebot-0.12.1', 'package')
if (!existsSync(NODE)) throw new Error('Node 24 runtime not found: ' + NODE)
if (!existsSync(upstream)) throw new Error('upstream copy not found: ' + upstream)
if (existsSync(root)) throw new Error('scratch root already exists: ' + root)
mkdirSync(join(root, 'profiles', 'acceptance', 'node_modules'), { recursive: true })
for (const d of ['home', 'appdata', 'localappdata', 'tmp', 'dsh-home', 'work', 'state', 'shared']) mkdirSync(join(root, d), { recursive: true })
mkdirSync(logs, { recursive: true })
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const installed = join(root, 'profiles', 'acceptance', 'node_modules', 'dsh-onebot-qq')
const sourcePkg = join(R3, 'upstream', 'onebot-0.12.1', 'package')
cpSync(sourcePkg, installed, { recursive: true })
cpSync(join(LANE, 'overlay', 'dsh-onebot-qq'), installed, { recursive: true, force: true })
cpSync(join(LANE, 'shared'), join(root, 'shared'), { recursive: true, force: true })
const hashes = {}
for (const rel of ['lib/bridge.js', 'lib/async-task-runner.js', 'lib/task-profile.js']) hashes['onebot/' + rel] = { overlay: sha(join(LANE, 'overlay', 'dsh-onebot-qq', rel)), installed: sha(join(installed, rel)) }
for (const rel of ['runtime-context.mjs', 'qq-bridge-channel.mjs']) hashes['shared/' + rel] = { source: sha(join(LANE, 'shared', rel)), installed: sha(join(root, 'shared', rel)) }
for (const [k, v] of Object.entries(hashes)) if (new Set(Object.values(v)).size !== 1) throw new Error('installed copy differs from worktree: ' + k)
const runtimeInfo = {}
for (const pkg of ['dsh-tool-pwsh', 'dsh-pwsh-local', 'dsh-tool-bash', 'dsh-bash-local', 'dsh-jobs-local', 'dsh-tool-jobs', 'dsh-subprocess-local', 'dsh-fs-local', 'dsh-tool-fs', 'dsh-cua-windows', 'dsh-cua']) {
  try { const p = join(MODULES, '@deepseek-ai', pkg, 'package.json'); const j = JSON.parse(readFileSync(p, 'utf8')); runtimeInfo[pkg] = { version: j.version, manifestSha256: sha(p) } } catch {}
}
writeFileSync(join(logs, 'environment.json'), JSON.stringify({ runId, node: NODE, nodeModules: MODULES, lane: LANE, scratchRoot: root, installed, hashes, runtimeInfo, nodeVersion: process.version, platform: process.platform, at: new Date().toISOString() }, null, 2))

const baseEnv = {}
for (const key of ['SystemRoot', 'windir', 'ComSpec', 'PATH', 'PATHEXT', 'OS', 'SystemDrive', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'USERNAME', 'PUBLIC']) if (process.env[key] !== undefined) baseEnv[key] = process.env[key]
function runGroup(group) {
  return new Promise(resolvePromise => {
    const env = { ...baseEnv, HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), DSH_HOME: join(root, 'dsh-home'), APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'localappdata'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'),
      DSH_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', NARB_DISABLE_NATIVE_CACHE: '1', CDE_ISOLATED: '1', CDE_DSH_NODE_MODULES: MODULES }
    const child = spawn(NODE, [join(SCRIPT_DIR, 'verify-cde-runtime.mjs'), '--run-root', root, '--results', logs, '--group', group, '--modules', MODULES], { cwd: join(root, 'work'), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = '', err = ''
    child.stdout.on('data', b => { out += b.toString() })
    child.stderr.on('data', b => { err += b.toString() })
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { child.kill() } catch {} }, Number(arg('timeout-ms') ?? 120000))
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      writeFileSync(join(logs, `${runId}.${group}.stdout.log`), out)
      writeFileSync(join(logs, `${runId}.${group}.stderr.log`), err)
      resolvePromise({ group, code, signal, timedOut, stdoutTail: out.slice(-3000), stderrTail: err.slice(-6000) })
    })
  })
}
const runs = []
for (const group of groups) {
  const r = await runGroup(group)
  let summary
  try { summary = JSON.parse(readFileSync(join(logs, `summary-${group}.json`), 'utf8')) } catch { summary = undefined }
  r.results = summary?.results
  r.cleanup = summary?.cleanup
  r.fatal = summary?.fatal
  r.evidence = summary?.evidence
  runs.push(r)
  console.log(`[cde] group ${group}: exit=${r.code} signal=${r.signal} timedOut=${r.timedOut} results=${summary ? Object.entries(summary.results).map(([k, v]) => k + ':' + v.status).join(' ') : 'NO SUMMARY'}`)
  if (summary?.fatal) console.log('[cde] fatal:', summary.fatal.slice(0, 1500))
  if (r.code !== 0 && r.stderrTail) console.log('[cde] stderr tail:', r.stderrTail.slice(-2500))
}
// Preserve probe-created logs/data as artifacts before deleting only the disposable tree.
const preserved = {}
for (const [key, from] of [['cases', join(root, 'cases')], ['work', join(root, 'work')]]) {
  if (existsSync(from)) { const to = join(logs, `preserved-${key}`); cpSync(from, to, { recursive: true, force: true }); preserved[key] = to }
}
let scratchRemoved = false
const resolvedRoot = resolve(root)
if (resolvedRoot === join(R3, 'scratch', runId) && resolvedRoot.startsWith(join(R3, 'scratch') + '\\')) {
  rmSync(resolvedRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  scratchRemoved = !existsSync(resolvedRoot)
}
const residual = runs.flatMap(r => (r.cleanup?.finalResidual ?? []).map(x => ({ group: r.group, ...x })))
const failed = runs.some(r => r.code !== 0 || r.fatal || !r.results || Object.values(r.results).some(x => x.status === 'FAIL'))
const runDoc = { runId, at: new Date().toISOString(), logs, scratchRoot: root, scratchRemoved, preserved, hashes, residual, failed, runs: runs.map(r => ({ group: r.group, exitCode: r.code, signal: r.signal, timedOut: r.timedOut, fatal: r.fatal, results: r.results, cleanup: r.cleanup, stdoutTail: r.stdoutTail })) }
writeFileSync(join(logs, 'run-summary.json'), JSON.stringify(runDoc, null, 2))
console.log(`[cde] logs=${logs}`)
console.log(`[cde] scratchRemoved=${scratchRemoved} residual=${residual.length} failed=${failed}`)
process.exitCode = failed ? 1 : 0
