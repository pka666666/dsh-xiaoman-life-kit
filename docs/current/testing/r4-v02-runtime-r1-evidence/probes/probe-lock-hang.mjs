import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const [root, outFile] = process.argv.slice(2)
const node = process.execPath
const childScript = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'child-turn.mjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-lock-hang-'))
const dataDir = path.join(tmp, 'data')
const ledger = path.join(dataDir, 'qq-foreground-usage')
const lockDir = path.join(dataDir, 'qq-foreground-usage-locks')
fs.mkdirSync(ledger, { recursive: true })
fs.mkdirSync(lockDir, { recursive: true })
const tag = (await import('node:crypto')).createHash('sha256').update('synthetic-account').digest('hex').slice(-16)
// Candidate lock file tag uses sha256? Determine dynamically: create via real meter? Instead seed all plausible tags later.
// Read actual tag from a normal meter write in a separate temp dir.
const data2 = path.join(tmp, 'data2')
const r0 = spawnSync(node, [childScript, root, data2, 'synthetic-account', 'private:1', '11111111', '1'], { encoding: 'utf8', timeout: 10000 })
let lockName = null
if (r0.status === 0) {
  const ld2 = path.join(data2, 'qq-foreground-usage-locks')
  if (fs.existsSync(ld2)) {
    // lock removed after turn; compute from ledger file name
    const files = fs.existsSync(path.join(data2, 'qq-foreground-usage')) ? fs.readdirSync(path.join(data2, 'qq-foreground-usage')) : []
    const ledgerName = files.find(f => f.startsWith('qq-') || f.endsWith('.jsonl'))
    if (ledgerName) lockName = ledgerName.slice(0, -'.jsonl'.length) + '.lock'
  }
}
const result = { meta: { node: process.version, platform: process.platform }, normalTurn: { status: r0.status, stdout: r0.stdout.slice(0, 200) } }
if (lockName) {
  // 1. directory at lock file path (stale-looking and abnormal file)
  const lockPath = path.join(lockDir, lockName)
  fs.mkdirSync(lockPath, { recursive: true })
  const rDir = spawnSync(node, [childScript, root, dataDir, 'synthetic-account', 'private:1', '11111111', '1'], { encoding: 'utf8', timeout: 3000 })
  result.lockIsDirectory = { status: rDir.status, signal: rDir.signal, errorCode: rDir.error?.code ?? null, timedOut: rDir.error?.code === 'ETIMEDOUT', stdout: (rDir.stdout || '').slice(0, 100) }
  fs.rmSync(lockPath, { recursive: true, force: true })

  // 2. stale regular file with dead PID but read-only attribute
  fs.writeFileSync(lockPath, '2147483647')
  fs.chmodSync(lockPath, 0o444)
  const rRo = spawnSync(node, [childScript, root, dataDir, 'synthetic-account', 'private:1', '11111111', '1'], { encoding: 'utf8', timeout: 3000 })
  result.staleReadOnlyLock = { status: rRo.status, signal: rRo.signal, errorCode: rRo.error?.code ?? null, timedOut: rRo.error?.code === 'ETIMEDOUT', stdout: (rRo.stdout || '').slice(0, 100) }
  try { fs.chmodSync(lockPath, 0o666); fs.rmSync(lockPath, { force: true }) } catch {}

  // 3. stale regular file with dead PID writable (control)
  fs.writeFileSync(lockPath, '2147483647')
  const rOk = spawnSync(node, [childScript, root, dataDir, 'synthetic-account', 'private:1', '11111111', '1'], { encoding: 'utf8', timeout: 3000 })
  result.staleDeadPidLock = { status: rOk.status, timedOut: rOk.error?.code === 'ETIMEDOUT', stdout: (rOk.stdout || '').slice(0, 100), lockExistsAfter: fs.existsSync(lockPath) }
} else {
  result.error = 'could not determine lock name'
}
fs.rmSync(tmp, { recursive: true, force: true })
const text = JSON.stringify(result, null, 2) + '\n'
if (outFile) fs.writeFileSync(outFile, text)
console.log(text)
