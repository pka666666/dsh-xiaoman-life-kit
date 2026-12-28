#!/usr/bin/env node
// 生成 patches/<包名>.patch：上游 npm 包（未修改的原版解包目录）→ overlay 的完整 unified diff。
//
// 用法：
//   node scripts/make-patches.mjs --life-upstream <解包的 dsh-dafeiyu-life 2.8.7 目录> \
//                                --onebot-upstream <解包的 dsh-onebot-qq 0.12.1 目录> [--write]
//
// 不给 --write 时只打印统计（dry-run）。脚本零依赖、不联网；上游解包目录可用
// `curl -L https://registry.npmjs.org/dsh-onebot-qq/-/dsh-onebot-qq-0.12.1.tgz | tar -xz` 得到（包内容在 package/ 下）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const getArg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const write = args.includes('--write')
const packages = [
  { dir: 'dsh-dafeiyu-life', upstream: getArg('--life-upstream') },
  { dir: 'dsh-onebot-qq', upstream: getArg('--onebot-upstream') },
]
if (packages.some(p => !p.upstream)) {
  console.error('用法: node scripts/make-patches.mjs --life-upstream <dir> --onebot-upstream <dir> [--write]')
  process.exit(2)
}

/** 按行切分，保留行尾换行符（便于正确处理“文件末尾无换行”）。 */
const splitLines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Myers O(ND) 差分；输入是行数组，返回 [{ op: '=' | '-' | '+', line }]。 */
function diffLines(a, b) {
  const n = a.length
  const m = b.length
  const max = n + m
  if (max === 0) return []
  const v = new Map([[1, 0]])
  const trace = []
  let dFound = -1
  for (let d = 0; d <= max; d++) {
    trace.push(new Map(v))
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v.get(k - 1) ?? -Infinity) < (v.get(k + 1) ?? -Infinity))
      let x = down ? (v.get(k + 1) ?? 0) : (v.get(k - 1) ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x++; y++ }
      v.set(k, x)
      if (x >= n && y >= m) { dFound = d; break }
    }
    if (dFound >= 0) break
  }
  if (dFound < 0) throw new Error('差分失败：未找到编辑路径')
  // 回溯
  const ops = []
  let x = n
  let y = m
  for (let d = dFound; d > 0; d--) {
    const prev = trace[d]
    const k = x - y
    const down = k === -d || (k !== d && (prev.get(k - 1) ?? -Infinity) < (prev.get(k + 1) ?? -Infinity))
    const prevK = down ? k + 1 : k - 1
    const prevX = prev.get(prevK) ?? 0
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) { ops.push({ op: '=', line: a[x - 1] }); x--; y-- }
    if (down) { ops.push({ op: '+', line: b[y - 1] }); y-- }
    else { ops.push({ op: '-', line: a[x - 1] }); x-- }
  }
  while (x > 0 && y > 0) { ops.push({ op: '=', line: a[x - 1] }); x--; y-- }
  while (x > 0) { ops.push({ op: '-', line: a[x - 1] }); x-- }
  while (y > 0) { ops.push({ op: '+', line: b[y - 1] }); y-- }
  return ops.reverse()
}

/** 把 ops 折成 unified diff 文本（含 3 行上下文）。 */
function unifiedHunks(ops, context = 3) {
  const out = []
  let i = 0
  // 每个 op 的原始行号（a 侧 / b 侧）前缀和
  const aBefore = new Array(ops.length + 1)
  const bBefore = new Array(ops.length + 1)
  aBefore[0] = 0
  bBefore[0] = 0
  for (let k = 0; k < ops.length; k++) {
    aBefore[k + 1] = aBefore[k] + (ops[k].op === '-' || ops[k].op === '=' ? 1 : 0)
    bBefore[k + 1] = bBefore[k] + (ops[k].op === '+' || ops[k].op === '=' ? 1 : 0)
  }
  while (i < ops.length) {
    while (i < ops.length && ops[i].op === '=') i++
    if (i >= ops.length) break
    let start = i
    for (let c = 0; c < context && start > 0 && ops[start - 1].op === '='; c++) start--
    let end = i
    let tail = 0
    let broke = false
    while (end < ops.length) {
      if (ops[end].op === '=') {
        tail++
        if (tail > context * 2) { broke = true; break } // 中间相同行 > 2*context 才拆成两个 hunk
      } else {
        tail = 0
      }
      end++
    }
    // 拆开时尾部只保留 context 行上下文（end 是排他边界）
    if (broke) end = end - tail + 1 + context
    const slice = ops.slice(start, end)
    const aStart = aBefore[start]
    const bStart = bBefore[start]
    const aCount = slice.filter(o => o.op !== '+').length
    const bCount = slice.filter(o => o.op !== '-').length
    out.push(`@@ -${aCount === 0 ? aStart : aStart + 1},${aCount} +${bCount === 0 ? bStart : bStart + 1},${bCount} @@`)
    for (const o of slice) {
      const prefix = o.op === '=' ? ' ' : o.op
      const line = o.line.endsWith('\n') ? o.line.slice(0, -1) : o.line
      out.push(prefix + line)
      if (!o.line.endsWith('\n')) out.push('\\ No newline at end of file')
    }
    i = end
  }
  return out
}

const walk = dir => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])

let failed = false
for (const pkg of packages) {
  const overlayRoot = path.join(repo, 'overlay', pkg.dir)
  const upstreamRoot = path.resolve(pkg.upstream)
  if (!fs.existsSync(overlayRoot)) { console.error('缺少 overlay 目录: ' + overlayRoot); process.exit(2) }
  if (!fs.existsSync(upstreamRoot)) { console.error('找不到上游解包目录: ' + upstreamRoot); process.exit(2) }
  const files = walk(overlayRoot).map(f => path.relative(overlayRoot, f).replaceAll('\\', '/')).sort()
  const chunks = []
  let added = 0
  let modified = 0
  let unchanged = 0
  for (const rel of files) {
    const overPath = path.join(overlayRoot, rel)
    const upPath = path.join(upstreamRoot, rel)
    const overText = fs.readFileSync(overPath, 'utf8').replaceAll('\r\n', '\n')
    const exists = fs.existsSync(upPath)
    const upText = exists ? fs.readFileSync(upPath, 'utf8').replaceAll('\r\n', '\n') : ''
    if (exists && upText === overText) { unchanged++; continue }
    const ops = diffLines(splitLines(upText), splitLines(overText))
    const hunks = unifiedHunks(ops)
    if (hunks.length === 0) { unchanged++; continue }
    chunks.push('===================================================================')
    chunks.push(exists ? `--- a/${rel}` : '--- /dev/null')
    chunks.push(`+++ b/${rel}`)
    chunks.push(...hunks)
    if (exists) modified++
    else added++
  }
  const patchText = chunks.length === 0 ? '' : chunks.join('\n') + '\n'
  console.log(`${pkg.dir}: ${files.length} 个 overlay 文件；修改 ${modified}、新增 ${added}、与上游一致 ${unchanged}；补丁 ${patchText.length} 字节`)
  if (write) {
    const outFile = path.join(repo, 'patches', `${pkg.dir}.patch`)
    fs.mkdirSync(path.dirname(outFile), { recursive: true })
    fs.writeFileSync(outFile, patchText)
    fs.rmSync(path.join(repo, 'patches', `${pkg.dir}-overlay-sync.patch`), { force: true })
    console.log('  已写入 ' + outFile + '（完整补丁已合并；清理增量同步层）')
  }
}
process.exit(failed ? 1 : 0)
