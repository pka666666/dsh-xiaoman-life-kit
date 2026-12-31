import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'

const [root, outFile] = process.argv.slice(2)
const node = process.execPath
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const child = path.join(here, 'child-acl.mjs')
const ACCOUNT = 'synthetic-account'
const TAG = crypto.createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const SYS = process.env.SystemRoot || 'C:\\Windows'
const ICACLS = path.join(SYS, 'System32', 'icacls.exe')
const WHOAMI = path.join(SYS, 'System32', 'whoami.exe')
const out = { meta: { node: process.version, platform: process.platform, osRelease: os.release() }, cases: {} }

function flagsOf(text) {
  const flags = []
  for (const m of String(text).matchAll(/:((?:\([^)]*\))+)/g)) flags.push(m[1])
  return flags
}
function aclInfo(target) {
  const r = spawnSync(ICACLS, [target], { encoding: 'utf8', windowsHide: true })
  const stdout = String(r.stdout || '')
  const flags = flagsOf(stdout)
  const count = re => flags.filter(f => re.test(f)).length
  return {
    icaclsStatus: r.status,
    aceCount: flags.length,
    inheritedAces: count(/\(I\)/),
    fullAces: count(/\(F\)/),
    modifyAces: count(/\(M\)/),
    writeAces: count(/\(W\)/),
    readAces: count(/\(R\)/),
    denyAces: count(/\(D\)/),
    flags,
  }
}
const ledgerDir = dataDir => path.join(dataDir, 'qq-foreground-usage')
const lockDir = dataDir => path.join(dataDir, 'qq-foreground-usage-locks')
const ledgerFile = dataDir => path.join(ledgerDir(dataDir), TAG + '.jsonl')
const tmpBase = name => fs.mkdtempSync(path.join(os.tmpdir(), 'r4-acl-' + name + '-'))
const runChild = (dataDir, envExtra = {}, argWriter, preload = null) => {
  const args = []
  if (preload) args.push('--require', preload)
  args.push(child, root, dataDir, ...(argWriter ? [argWriter] : []))
  const r = spawnSync(node, args, {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, ...envExtra },
  })
  let parsed = null
  try { parsed = JSON.parse((r.stdout || '').trim().split('\n').pop()) } catch {}
  return { status: r.status, signal: r.signal, errorCode: r.error?.code ?? null, stdout: (r.stdout || '').slice(0, 200), stderr: (r.stderr || '').slice(0, 200), parsed }
}
const validRow = (sample = 1, writer = '12345678') => JSON.stringify({
  at: '2026-12-31T00:00:00.000Z', accountTag: TAG, generation: 1, writer, sample,
  coverage: 'qq-foreground-projection-delta', status: 'usage-not-reported', outcome: 'completed',
  durationMs: 10, usage: null, cost: null, costStatus: 'price-and-route-unverified',
}) + '\n'

// 1. Fresh isolated directory: ACL applied to ledger dir + new files
{
  const tmp = tmpBase('fresh'), dataDir = path.join(tmp, 'data')
  const r = runChild(dataDir, {}, 'aa000001')
  const ld = ledgerDir(dataDir), file = ledgerFile(dataDir), lockD = lockDir(dataDir)
  out.cases.fresh = {
    child: r,
    ledgerDirExists: fs.existsSync(ld), ledgerFileExists: fs.existsSync(file),
    ledgerDirModeOctal: fs.existsSync(ld) ? (fs.lstatSync(ld).mode & 0o777).toString(8) : null,
    ledgerDirAcl: fs.existsSync(ld) ? aclInfo(ld) : null,
    ledgerFileAcl: fs.existsSync(file) ? aclInfo(file) : null,
    lockDirAcl: fs.existsSync(lockD) ? aclInfo(lockD) : null,
    lockDirEntries: fs.existsSync(lockD) ? fs.readdirSync(lockD).length : null,
    dataDirAcl: aclInfo(dataDir),
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 2. Pre-existing ledger directory with explicit Everyone full ACE
{
  const tmp = tmpBase('explicitdir'), dataDir = path.join(tmp, 'data'), ld = ledgerDir(dataDir)
  fs.mkdirSync(ld, { recursive: true })
  const grant = spawnSync(ICACLS, [ld, '/grant', '*S-1-1-0:(OI)(CI)F'], { encoding: 'utf8', windowsHide: true })
  const before = aclInfo(ld)
  const r = runChild(dataDir, {}, 'aa000002')
  out.cases.preexistingExplicitEveryoneDir = {
    grantStatus: grant.status, before,
    child: r,
    afterDir: aclInfo(ld),
    afterFile: fs.existsSync(ledgerFile(dataDir)) ? aclInfo(ledgerFile(dataDir)) : null,
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 3a. Pre-existing directory + pre-existing ledger file with only inherited ACLs
{
  const tmp = tmpBase('existingfile'), dataDir = path.join(tmp, 'data'), ld = ledgerDir(dataDir)
  fs.mkdirSync(ld, { recursive: true })
  fs.writeFileSync(ledgerFile(dataDir), validRow(1))
  const beforeDir = aclInfo(ld), beforeFile = aclInfo(ledgerFile(dataDir))
  const r = runChild(dataDir, {}, 'aa000003')
  out.cases.preexistingInheritedFile = {
    beforeDir, beforeFile, child: r,
    afterDir: aclInfo(ld), afterFile: aclInfo(ledgerFile(dataDir)),
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 3b. Pre-existing ledger file + .old with explicit Everyone ACE
{
  const tmp = tmpBase('explicitfile'), dataDir = path.join(tmp, 'data'), ld = ledgerDir(dataDir)
  fs.mkdirSync(ld, { recursive: true })
  fs.writeFileSync(ledgerFile(dataDir), validRow(1))
  fs.writeFileSync(ledgerFile(dataDir) + '.old', validRow(1, '87654321'))
  const g1 = spawnSync(ICACLS, [ledgerFile(dataDir), '/grant', '*S-1-1-0:F'], { encoding: 'utf8', windowsHide: true })
  const g2 = spawnSync(ICACLS, [ledgerFile(dataDir) + '.old', '/grant', '*S-1-1-0:F'], { encoding: 'utf8', windowsHide: true })
  const beforeFile = aclInfo(ledgerFile(dataDir)), beforeOld = aclInfo(ledgerFile(dataDir) + '.old')
  const r = runChild(dataDir, {}, 'aa000004')
  out.cases.preexistingExplicitEveryoneFile = {
    grantStatus: [g1.status, g2.status], beforeFile, beforeOld, child: r,
    afterDir: aclInfo(ld), afterFile: aclInfo(ledgerFile(dataDir)), afterOld: aclInfo(ledgerFile(dataDir) + '.old'),
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 4-7. whoami / icacls failures simulated via test-only child_process.spawnSync preload.
const preload = path.join(here, 'acl-spawn-mock.cjs')
function runMocked(mode, writer) {
  const tmp = tmpBase(mode), dataDir = path.join(tmp, 'data')
  const r = runChild(dataDir, { R4_ACL_MOCK: mode }, writer, preload)
  const ld = ledgerDir(dataDir), file = ledgerFile(dataDir)
  const res = {
    child: r, ledgerDirExists: fs.existsSync(ld), ledgerFileExists: fs.existsSync(file),
    ledgerDirAcl: fs.existsSync(ld) ? aclInfo(ld) : null,
    ledgerFileAcl: fs.existsSync(file) ? aclInfo(file) : null,
  }
  fs.rmSync(tmp, { recursive: true, force: true })
  return res
}
out.cases.whoamiUnavailable = runMocked('whoami-missing', 'aa000005')
out.cases.whoamiInvalidOutput = runMocked('whoami-invalid', 'aa000007')
out.cases.icaclsNonZero = runMocked('icacls-fail', 'aa000006')
out.cases.icaclsHang = runMocked('icacls-hang', 'aa000008')
out.cases.whoamiHang = runMocked('whoami-hang', 'aa000009')

const text = JSON.stringify(out, null, 2) + '\n'
if (outFile) fs.writeFileSync(outFile, text)
console.log(JSON.stringify({ ok: true, cases: Object.keys(out.cases) }, null, 2))
