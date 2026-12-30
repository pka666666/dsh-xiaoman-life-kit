// Isolated measurement adapter only (not part of the candidate repo).
// npm 11/12 do not write the root package-lock.json when --no-save is passed,
// but scripts/h05-r3/run-benchmark.mjs requires runtime/package-lock.json.
// This shim forwards every npm invocation to the pinned npm 11.21.3 CLI after
// removing the --no-save flag, so the isolated runtime lock is written.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const npmCli = join(here, 'npm11', 'package', 'bin', 'npm-cli.js')
const original = process.argv.slice(2)
const forwarded = original.filter(arg => arg !== '--no-save')
if (original.length !== forwarded.length) {
  console.error('[h05-r3 npm-shim] removed --no-save for isolated runtime lock generation')
}
const result = spawnSync(process.execPath, [npmCli, ...forwarded], { stdio: 'inherit' })
process.exit(result.status ?? 1)
