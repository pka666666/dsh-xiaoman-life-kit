#!/usr/bin/env node
// 一键门禁：语法检查 → 隐私扫描 → 离线全量测试。不联网、不需要安装 npm 依赖（只用 Node 内置模块）。
// 用法：node scripts/check-all.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const node = process.execPath
const failures = []
const run = (label, args) => {
  const t0 = Date.now()
  console.log(`\n[check-all] ${label}`)
  const r = spawnSync(node, args, { cwd: repo, stdio: 'inherit' })
  const ms = Date.now() - t0
  if (r.error || r.status !== 0) {
    const exitCode = r.status ?? 1
    const detail = r.error ? String(r.error.message || r.error) : `exit=${exitCode}`
    failures.push(`${label}（${detail}，${ms}ms）`)
    console.error(`[check-all] 失败：${label}（${detail}，${ms}ms）`)
    return false
  }
  console.log(`[check-all] 通过：${label}（${ms}ms）`)
  return true
}

const list = (dir, filter) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = path.join(dir, e.name)
  if (e.isDirectory()) return e.name === '.git' ? [] : list(full, filter)
  return filter(full) ? [full] : []
})

// 1) 语法检查：overlay 只含本套件定制过的文件（逐一同步自安装版），全部纳入；另查共享通道、脚本与测试。
const authoredOverlay = list(path.join(repo, 'overlay'), f => /\.m?js$/.test(f))
const sharedTargets = list(path.join(repo, 'shared'), f => /\.m?js$/.test(f))
const syntaxTargets = [
  ...list(path.join(repo, 'scripts'), f => /\.m?js$/.test(f)),
  ...list(path.join(repo, 'test'), f => /\.m?js$/.test(f)),
  ...authoredOverlay,
  ...sharedTargets,
]
console.log(`[check-all] 1/4 语法检查（${syntaxTargets.length} 个文件）`)
for (const file of syntaxTargets) {
  const r = spawnSync(node, ['--check', file], { cwd: repo, encoding: 'utf8' })
  if (r.status !== 0) { console.error(r.stderr || r.stdout); console.error('[check-all] 语法检查失败: ' + path.relative(repo, file)); process.exit(1) }
}
console.log(`[check-all] 通过：语法检查（${syntaxTargets.length} 个文件）`)

// 2) 发行补丁覆盖检查：防止 overlay 新增/修改文件漏进发布补丁
run('2/4 发行补丁覆盖检查 (verify-patch-coverage)', ['scripts/verify-patch-coverage.mjs'])

// 3) 隐私/凭据扫描
run('3/4 隐私扫描 (privacy-scan)', ['scripts/privacy-scan.mjs', '--list'])

// Independent design baseline gate; not a substitute for dependency checks.
run('设计基线锁定检查', ['scripts/verify-design-lock.mjs'])

// 4) 全量离线测试
const testFiles = list(path.join(repo, 'test'), f => /\.test\.mjs$/.test(f)).sort()
run(`4/4 离线测试（${testFiles.length} 个测试文件）`, ['--test', ...testFiles])

if (failures.length) {
  console.error('\n[check-all] 以下门禁未通过：\n - ' + failures.join('\n - '))
  process.exitCode = 1
} else {
  console.log('\n[check-all] 全部门禁通过。')
}
