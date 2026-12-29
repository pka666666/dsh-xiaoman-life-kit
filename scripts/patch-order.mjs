// Single source of truth for the ordered release patch chain.
// staging/prepare_stage.py reads scripts/patch-order.json directly; Node release
// verification and install use these helpers so no consumer can silently skip a layer.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PATCH_ORDER = JSON.parse(
  fs.readFileSync(path.join(repo, 'scripts', 'patch-order.json'), 'utf8'),
)

export function orderedPatchFiles(packageName, repoRoot = repo) {
  const required = new Set(PATCH_ORDER.required)
  const files = []
  for (const suffix of PATCH_ORDER.suffixes) {
    const file = path.join(repoRoot, 'patches', packageName + suffix)
    if (fs.existsSync(file)) {
      files.push(file)
    } else if (required.has(suffix)) {
      throw new Error('Missing required release patch: ' + file)
    }
  }
  return files
}

export function assertKnownPatchFiles(repoRoot = repo) {
  const dir = path.join(repoRoot, 'patches')
  const expected = new Set(
    PATCH_ORDER.packages.flatMap(pkg => PATCH_ORDER.suffixes.map(suffix => pkg + suffix)),
  )
  const actual = fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.patch'))
    .map(entry => entry.name)
  const unknown = actual.filter(name => !expected.has(name))
  if (unknown.length) {
    throw new Error('Unrecognized release patch layers (canonical order in scripts/patch-order.json): ' + unknown.join(', '))
  }
  return actual.sort()
}
