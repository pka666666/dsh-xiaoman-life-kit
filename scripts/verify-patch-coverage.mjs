#!/usr/bin/env node
// Verify that every overlay file is represented in its distributable patch.
// The sole allowlist entry is byte-identical to the pinned upstream package
// and retained only for offline module-graph tests.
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
  const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file).split(path.sep).join('/')).sort()
  const patchPaths = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/)
    .filter(line => line.startsWith('+++ b/')).map(line => line.slice('+++ b/'.length))
  const patchLines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/)
  const malformedHunks = []
  for (let i = 0; i < patchLines.length; i++) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(patchLines[i])
    if (!header) continue
    const expectedOld = header[2] === undefined ? 1 : Number(header[2])
    const expectedNew = header[4] === undefined ? 1 : Number(header[4])
    let actualOld = 0, actualNew = 0
    for (let j = i + 1; j < patchLines.length; j++) {
      const line = patchLines[j]
      if (line.startsWith('@@ ') || line === '===================================================================' || line.startsWith('--- a/') || line === '--- /dev/null') break
      if (line.startsWith('\\\\')) continue
      if (line.startsWith(' ')) { actualOld++; actualNew++ }
      else if (line.startsWith('+')) actualNew++
      else if (line.startsWith('-')) actualOld++
      else if (line !== '') malformedHunks.push('第 ' + (i + 1) + ' 行 hunk 含非法内容')
    }
    if (actualOld !== expectedOld || actualNew !== expectedNew) {
      malformedHunks.push('第 ' + (i + 1) + ' 行 hunk 数量不符：期望 ' + expectedOld + '/' + expectedNew + '，实际 ' + actualOld + '/' + actualNew)
    }
  }
  const duplicates = patchPaths.filter((file, index) => patchPaths.indexOf(file) !== index)
  const unchanged = new Set(pkg.unchanged)
  const missing = overlayFiles.filter(file => !patchPaths.includes(file) && !unchanged.has(file))
  const extra = patchPaths.filter(file => !overlayFiles.includes(file))
  if (duplicates.length || missing.length || extra.length || malformedHunks.length) {
    failed = true
    console.error('[patch-coverage] 失败: ' + pkg.dir)
    if (duplicates.length) console.error('  重复补丁路径: ' + [...new Set(duplicates)].join(', '))
    if (missing.length) console.error('  overlay 未进入补丁: ' + missing.join(', '))
    if (extra.length) console.error('  补丁引用不存在的 overlay 文件: ' + extra.join(', '))
    for (const issue of malformedHunks.slice(0, 12)) console.error('  ' + issue)
  } else {
    console.log('[patch-coverage] 通过: ' + pkg.dir + ' (' + patchPaths.length + ' 个补丁文件；' + unchanged.size + ' 个明确保持上游原样)')
  }
}
if (failed) process.exit(1)
