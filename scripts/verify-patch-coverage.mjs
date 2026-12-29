#!/usr/bin/env node
// Verify that every overlay file is represented in the base release patch or its
// incremental overlay-sync patch. Duplicate paths across layers are intentional.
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
  const patchFiles = [
    path.join(repo, 'patches', pkg.dir + '.patch'),
    path.join(repo, 'patches', pkg.dir + '-overlay-sync.patch'),
    path.join(repo, 'patches', pkg.dir + '-final-sync.patch'),
  ].filter(file => fs.existsSync(file))
  const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file).split(path.sep).join('/')).sort()
  const patchEntries = patchFiles.map(file => {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    return { file, lines, paths: lines.filter(line => line.startsWith('+++ b/')).map(line => line.slice('+++ b/'.length)) }
  })
  const patchPaths = patchEntries.flatMap(entry => entry.paths)
  const malformedHunks = []
  for (const entry of patchEntries) {
    for (let i = 0; i < entry.lines.length; i++) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(entry.lines[i])
      if (!header) continue
      const expectedOld = header[2] === undefined ? 1 : Number(header[2])
      const expectedNew = header[4] === undefined ? 1 : Number(header[4])
      let actualOld = 0, actualNew = 0
      for (let j = i + 1; j < entry.lines.length; j++) {
        const line = entry.lines[j]
        if (line.startsWith('diff --git ') || line.startsWith('@@ ') || line === '===================================================================' || line.startsWith('--- a/') || line === '--- /dev/null') break
        if (line.startsWith('\\')) continue
        if (line.startsWith(' ')) { actualOld++; actualNew++ }
        else if (line.startsWith('+')) actualNew++
        else if (line.startsWith('-')) actualOld++
        else if (line !== '') malformedHunks.push(entry.file + ': 第 ' + (i + 1) + ' 行 hunk 含非法内容')
      }
      if (actualOld !== expectedOld || actualNew !== expectedNew) {
        malformedHunks.push(entry.file + ': 第 ' + (i + 1) + ' 行 hunk 数量不符：期望 ' + expectedOld + '/' + expectedNew + '，实际 ' + actualOld + '/' + actualNew)
      }
    }
  }
  const duplicates = patchEntries.flatMap(entry => entry.paths.filter((file, index) => entry.paths.indexOf(file) !== index))
  const uniquePaths = [...new Set(patchPaths)]
  const unchanged = new Set(pkg.unchanged)
  const missing = overlayFiles.filter(file => !uniquePaths.includes(file) && !unchanged.has(file))
  const extra = uniquePaths.filter(file => !overlayFiles.includes(file))
  if (duplicates.length || missing.length || extra.length || malformedHunks.length) {
    failed = true
    console.error('[patch-coverage] 失败: ' + pkg.dir)
    if (duplicates.length) console.error('  同一补丁层内重复路径: ' + [...new Set(duplicates)].join(', '))
    if (missing.length) console.error('  overlay 未进入补丁: ' + missing.join(', '))
    if (extra.length) console.error('  补丁引用不存在的 overlay 文件: ' + extra.join(', '))
    for (const issue of malformedHunks.slice(0, 12)) console.error('  ' + issue)
  } else {
    console.log('[patch-coverage] 通过: ' + pkg.dir + ' (' + uniquePaths.length + ' 个补丁文件；' + unchanged.size + ' 个明确保持上游原样；' + Math.max(0, patchEntries.length - 1) + ' 个增量同步层)')
  }
}
if (failed) process.exit(1)
