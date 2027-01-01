// Independent fallback-lock probe: with linkSync forced to EPERM, the O_EXCL
// fallback must still serialize 2 processes and leave no lock residue.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const tree = resolve(process.argv[2] || 'trees/pr78')
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const worker = join(here, 'worker-turn.mjs')
const preload = join(here, 'preload-no-hardlink.cjs')
const ACCOUNT = 'SIM_FALLBACK_ACCOUNT_SECRET'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const dir = mkdtempSync(join(tmpdir(), 'r3-fallback-'))
function run(writer, n, startAt) {
  return new Promise(resolveP => {
    const child = spawn(process.execPath, ['--require', preload, worker, meterUrl, dir, ACCOUNT, writer, String(n), '524288'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    // worker-turn has no startAt arg; start simultaneously via spawn burst
    child.on('exit', code => resolveP({ code, out: out.trim(), err: err.trim().slice(0, 200) }))
  })
}
const [a, b] = await Promise.all([run('aaaa1111', 25), run('bbbb2222', 25)])
const { ForegroundUsageMeter } = await import(meterUrl)
const s = new ForegroundUsageMeter({ read: () => null, dataDir: dir }).retainedSummary({ account: ACCOUNT })
const lockDir = join(dir, 'qq-foreground-usage-locks')
console.log(JSON.stringify({
  workers: { a, b },
  summary: { state: s.state, samples: s.samples, damaged: s.damaged, gaps: { persistedSamples: s.gaps.persistedSamples, retainedSamples: s.gaps.retainedSamples,
    skippedSamples: s.gaps.skippedSamples, metadataComplete: s.gaps.metadataComplete } },
  lockDirEntries: existsSync(lockDir) ? readdirSync(lockDir).map(n => n.startsWith(tag) ? 'tag' + n.slice(tag.length) : 'other') : [],
}, null, 2))
rmSync(dir, { recursive: true, force: true })
