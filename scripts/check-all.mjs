#!/usr/bin/env node
// 一键门禁：语法检查 → 隐私扫描 → 离线全量测试。不联网、不需要安装 npm 依赖（只用 Node 内置模块）。
// 用法：node scripts/check-all.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const node = process.execPath
const run = (label, args) => {
  const t0 = Date.now()
  console.log(`\n[check-all] ${label}`)
  const r = spawnSync(node, args, { cwd: repo, stdio: 'inherit' })
  const ms = Date.now() - t0
  if (r.status !== 0) { console.error(`[check-all] 失败：${label}（exit=${r.status}，${ms}ms）`); process.exit(r.status || 1) }
  console.log(`[check-all] 通过：${label}（${ms}ms）`)
}

const list = (dir, filter) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = path.join(dir, e.name)
  if (e.isDirectory()) return e.name === '.git' ? [] : list(full, filter)
  return filter(full) ? [full] : []
})

// 1) 语法检查：只查本套件自己写的入口/模块/脚本/测试，避免对未修改的上游大文件做无意义全扫
const authoredOverlay = list(path.join(repo, 'overlay'), f => /^qq-(?:owner-bridge|durable-store|extraction-guard|bridge-channel)\.mjs$/.test(path.basename(f)) || /^correction-cancel\.js$/.test(path.basename(f)) || /^data-backup\.mjs$/.test(path.basename(f)) || /^memory-files-backup\.mjs$/.test(path.basename(f)) || /^management-console\.js$/.test(path.basename(f)) || /^(?:bystander|client|connection|interim|settings-remote)\.js$/.test(path.basename(f)))
const entryOverlay = ['overlay/dsh-dafeiyu-life/index.js', 'overlay/dsh-onebot-qq/lib/index.js', 'overlay/dsh-onebot-qq/lib/bridge.js'].map(rel => path.join(repo, rel)).filter(f => fs.existsSync(f))
const syntaxTargets = [
  ...list(path.join(repo, 'scripts'), f => /\.m?js$/.test(f)),
  ...list(path.join(repo, 'test'), f => /\.m?js$/.test(f)),
  ...authoredOverlay,
  ...entryOverlay,
]
console.log(`[check-all] 1/3 语法检查（${syntaxTargets.length} 个文件）`)
for (const file of syntaxTargets) {
  const r = spawnSync(node, ['--check', file], { cwd: repo, encoding: 'utf8' })
  if (r.status !== 0) { console.error(r.stderr || r.stdout); console.error('[check-all] 语法检查失败: ' + path.relative(repo, file)); process.exit(1) }
}
console.log(`[check-all] 通过：语法检查（${syntaxTargets.length} 个文件）`)

// 2) 隐私/凭据扫描
run('2/3 隐私扫描 (privacy-scan)', ['scripts/privacy-scan.mjs', '--list'])

// 3) 全量离线测试
const testFiles = list(path.join(repo, 'test'), f => /\.test\.mjs$/.test(f)).sort()
run(`3/3 离线测试（${testFiles.length} 个测试文件）`, ['--test', ...testFiles])

console.log('\n[check-all] 全部门禁通过。')
