// Read-only comparison. Only files shipped in overlay/ are in scope.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const overlay = fileURLToPath(new URL('../overlay/', import.meta.url))
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* files(file)
    else if (entry.isFile()) yield path.relative(overlay, file)
    else throw new Error('Unsupported overlay entry: ' + entry.name)
  }
}

function verify(root) {
  if (!statSync(root).isDirectory()) throw new Error('Expected a node_modules directory')
  const totals = { same: 0, missing: 0, different: 0, errors: 0 }
  const entries = [...files(overlay)].sort()
  if (!entries.length) throw new Error('Empty overlay')
  for (const relative of entries) {
    const target = path.join(root, relative)
    const expected = digest(path.join(overlay, relative))
    let status
    try {
      status = statSync(target).isFile() && digest(target) === expected ? 'same' : 'different'
    } catch (error) {
      status = ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'errors'
      if (status === 'errors') console.error(error.code)
    }
    totals[status]++
    if (status !== 'same') console.log(status, relative.split(path.sep).join('/'))
  }
  console.log(JSON.stringify({ total: entries.length, ...totals }))
  return totals.errors ? 2 : totals.same === entries.length ? 0 : 1
}

try {
  const args = process.argv.slice(2)
  if (args[0] === '--node-modules') args.shift()
  if (args.length !== 1 || !args[0] || args[0].startsWith('--')) {
    throw new Error('Usage: node scripts/verify-runtime-overlay.mjs [--node-modules] <node_modules>')
  }
  process.exitCode = verify(path.resolve(args[0]))
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
