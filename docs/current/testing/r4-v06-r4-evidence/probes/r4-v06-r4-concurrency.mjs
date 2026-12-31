// R4-V06-R4 independent concurrency probe: runtime writes / normal reads racing an ordinary restore.
// Two real processes on one synthetic data dir. Offline isolation is the documented requirement;
// this probe records what actually happens when it is violated (corruption vs lost update).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { pathToFileURL, fileURLToPath } from 'node:url'

const stage = path.resolve(process.argv[2])
const role = process.argv[3]
const label = process.argv[4] || 'candidate'
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const NAME = 'long-term-memory/dafeiyu.json'
const text = v => JSON.stringify(v, null, 2) + '\n'
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const row = (id, t) => ({ id, text: t, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner' })
const identity = (memories, deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] } })
const runtime = async d => (await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)).createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r4c' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })

if (role === 'writer' || role === 'reader') {
  const d = process.argv[5], secs = Number(process.argv[6] || 8)
  const m = await runtime(d); const t0 = Date.now(); const stats = { role, ok: 0, threw: 0, errors: {} }
  while (Date.now() - t0 < secs * 1000) {
    try { if (role === 'writer') { const r = m.addManual('synthetic concurrent write ' + Math.random().toString(36).slice(2, 8)); if (r.ok) stats.ok++ } else { m.list(); stats.ok++ } }
    catch (e) { stats.threw++; const k = String(e?.code || e?.message || e).slice(0, 60); stats.errors[k] = (stats.errors[k] || 0) + 1 }
  }
  console.log(JSON.stringify(stats)); process.exit(0)
}

const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r4-conc-'))
const seed = path.join(root, 'seed'); fs.mkdirSync(path.join(seed, 'long-term-memory'), { recursive: true }); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'long-term-memory', 'dafeiyu.json'), text(identity([])))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const T = dataBackup.createLifeMemoryBackup(seed)
const files = { ...T.files, [NAME]: text(identity([row('keep', 'synthetic keep')], [{ ...row('gone', 'synthetic gone'), deletedAt: '2026-12-29T00:00:00.000Z' }])) }
const bundle = { ...T, files, hashes: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])) }
const out = {}
for (const peer of ['writer', 'reader']) {
  const d = path.join(root, 'live-' + peer); fs.mkdirSync(path.join(d, 'long-term-memory'), { recursive: true })
  fs.writeFileSync(path.join(d, 'long-term-memory', 'dafeiyu.json'), text(identity([row('gone', 'synthetic gone')], [])))
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), stage, peer, label, d, '8'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let childOut = ''; child.stdout.on('data', b => { childOut += b }); child.stderr.on('data', b => { childOut += b })
  const closed = new Promise(resolve => child.on('close', resolve))
  const t0 = Date.now(); const rs = { ok: 0, threw: 0, errors: {} }
  while (Date.now() - t0 < 7000) { try { dataBackup.restoreLifeMemoryBackup(d, bundle); rs.ok++ } catch (e) { rs.threw++; const k = String(e?.code || e?.message || e).slice(0, 60); rs.errors[k] = (rs.errors[k] || 0) + 1 } }
  await closed
  const peerStats = JSON.parse(childOut.trim().split(/\r?\n/).filter(Boolean).pop() || '{}')
  const file = path.join(d, 'long-term-memory', 'dafeiyu.json')
  let canon = null, parseOk = true; try { canon = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { parseOk = false }
  const leftovers = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-/.test(e.name)) leftovers.push(path.relative(d, f)) } }; walk(d)
  out[peer] = { restore: rs, peer: peerStats, finalCanonicalParses: parseOk, memories: canon?.memories?.length, deletedIds: canon?.deleted?.map(x => x.id), goneResurrected: Boolean(canon?.memories?.some(x => x.id === 'gone')), concurrentWritesSurviving: canon?.memories?.filter(x => x.text.startsWith('synthetic concurrent write')).length, leftovers }
}
fs.rmSync(root, { recursive: true, force: true })
console.log(JSON.stringify({ label, ...out }))
const corrupt = Object.values(out).some(x => !x.finalCanonicalParses || x.goneResurrected || x.leftovers.length)
console.log(JSON.stringify({ label, summary: { cases: Object.keys(out).length, noCorruptionNoResurrectionNoResidue: !corrupt } }))
process.exitCode = corrupt ? 1 : 0
