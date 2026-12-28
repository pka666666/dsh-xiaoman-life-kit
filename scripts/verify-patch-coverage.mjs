#!/usr/bin/env node
// Verify that every overlay file is represented in its distributable patch.
// A tiny explicit allowlist is reserved for files intentionally byte-identical
// to the pinned upstream package and kept only for offline module-graph tests.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packages = [
  { dir: 'dsh-dafeiyu-life', unchanged: ['lib/life-private-policy.mjs'] },
  { dir: 'dsh-onebot-qq', unchanged: [] },
]
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name)
  return entry.isDirectory() ? walk(full) : [full]
})
let failed = false
for (const pkg of packages) {
  const overlayRoot = path.join(repo, 'overlay', pkg.dir)
  const patchFile = path.join(repo, 'patches', pkg.dir + '.patch')
  const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file).replaceAll('\\\\', '/')).sort()
  const patch = fs.readFileSync(patchFile, 'utf8')
  const patchPaths = [...patch.matchAll(/^\\+\\+\\+ b\\/(.+)$/gm)].map(match => match[1])
  const duplicates = patchPaths.filter((file, index) => patchPaths.indexOf(file) !== index)
  const unchanged = new Set(pkg.unchanged)
  const missing = overlayFiles.filter(file => !patchPaths.includes(file) && !unchanged.has(file))
  const extra = patchPaths.filter(file => !overlayFiles.includes(file))
  if (duplicates.length || missing.length || extra.length) {
    failed = true
    console.error('[patch-coverage] 失败: ' + pkg.dir)
    if (duplicates.length) console.error('  重复补丁路径: ' + [...new Set(duplicates)].join(', '))
    if (missing.length) console.error('  overlay 未进入补丁: ' + missing.join(', '))
    if (extra.length) console.error('  补丁引用不存在的 overlay 文件: ' + extra.join(', '))
  } else {
    console.log('[patch-coverage] 通过: ' + pkg.dir + ' (' + patchPaths.length + ' 个补丁文件；' + unchanged.size + ' 个明确保持上游原样)')
  }
}
if (failed) process.exit(1)
