#!/usr/bin/env node
// 把 overlay 下两个插件的修改文件 + 共享跨插件通道复制到本机 DSH profile。默认 dry-run；--apply 才写入。
// 先备份将被覆盖/新增位置上的旧文件到 <profile>/life-kit-backup/<timestamp>/（不会备份进 node_modules）。
// 共享通道目标：<DSH_HOME>/shared/qq-bridge-channel.mjs（profile 位于 <DSH_HOME>/profiles/<name>）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertKnownPatchFiles, orderedPatchFiles } from './patch-order.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
assertKnownPatchFiles()
const args = process.argv.slice(2)
const getArg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const profile = path.resolve(getArg('--profile') || process.env.DSH_PROFILE_DIR || '')
const dshHome = path.resolve(getArg('--dsh-home') || path.resolve(profile, '..', '..'))
const apply = args.includes('--apply')
const force = args.includes('--force')
if (!getArg('--profile') && !process.env.DSH_PROFILE_DIR) { console.error('用法: node scripts/install-overlay.mjs --profile <DSH_PROFILE_DIR> [--dsh-home <DSH_HOME>] [--apply] [--force]'); process.exit(2) }
if (!fs.existsSync(path.join(profile, 'node_modules'))) { console.error('找不到 profile/node_modules: ' + profile); process.exit(2) }

const packages = [
  { dir: 'dsh-dafeiyu-life', version: '2.8.7' },
  { dir: 'dsh-onebot-qq', version: '0.12.1' },
]
const plan = []
for (const pkg of packages) {
  const targetRoot = path.join(profile, 'node_modules', pkg.dir)
  const pkgFile = path.join(targetRoot, 'package.json')
  if (!fs.existsSync(pkgFile)) { console.error('缺少已安装包: ' + pkg.dir); process.exit(2) }
  let installed = ''
  try { installed = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).version || '' } catch { /* handled below */ }
  if (installed !== pkg.version && !force) { console.error(`${pkg.dir} 安装版本是 ${installed || '未知'}，overlay 针对 ${pkg.version}；确认兼容后加 --force。`); process.exit(2) }
  const sourceRoot = path.join(repo, 'overlay', pkg.dir)
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
  for (const src of walk(sourceRoot)) {
    const rel = path.relative(sourceRoot, src)
    const dst = path.join(targetRoot, rel)
    if (!dst.startsWith(targetRoot + path.sep)) throw new Error('拒绝越界目标: ' + dst)
    plan.push({ pkg: pkg.dir, rel, src, dst, exists: fs.existsSync(dst) })
  }
}
// 跨插件通道唯一实现：两个插件包内只剩 re-export 垫片，均指向 <DSH_HOME>/shared/qq-bridge-channel.mjs。
// 包内垫片在 <DSH_HOME>/profiles/<name>/node_modules/<pkg>/lib 下，向上 5 层的 ../../../../../shared；
// life 的 index.js 在包根，向上 4 层的 ../../../../shared；二者都解析到同一文件 <DSH_HOME>/shared/qq-bridge-channel.mjs。
for (const sharedFile of ['qq-bridge-channel.mjs', 'runtime-context.mjs']) {
  const sharedSrc = path.join(repo, 'shared', sharedFile)
  const sharedDst = path.join(dshHome, 'shared', sharedFile)
  if (!fs.existsSync(sharedSrc)) { console.error('缺少共享模块: ' + sharedSrc); process.exit(2) }
  plan.push({ pkg: 'shared', rel: sharedFile, src: sharedSrc, dst: sharedDst, exists: fs.existsSync(sharedDst) })
}
// Install must not diverge from the canonical release patch chain used by staging and CI.
for (const pkg of packages) {
  const chainPaths = new Set(orderedPatchFiles(pkg.dir).flatMap(file =>
    fs.readFileSync(file, 'utf8').split(/\r?\n/)
      .filter(line => line.startsWith('+++ b/'))
      .map(line => line.slice('+++ b/'.length)),
  ))
  const missing = plan
    .filter(row => row.pkg === pkg.dir && !chainPaths.has(row.rel.split(path.sep).join('/')))
    .map(row => row.rel.split(path.sep).join('/'))
  if (missing.length) {
    console.error('overlay 文件未进入当前发行补丁链（见 scripts/patch-order.json）: ' + missing.join(', '))
    process.exit(2)
  }
}
console.log((apply ? '准备安装' : 'DRY RUN（不会写入）') + ` profile=${profile} dshHome=${dshHome}；写入 ${plan.length} 个文件`)
for (const row of plan) console.log(`  ${row.exists ? '替换' : '新增'} ${row.pkg}/${row.rel.replaceAll('\\', '/')}`)
if (!apply) { console.log('\n加 --apply 执行；旧文件会先备份到 profile/life-kit-backup/<timestamp>/。'); process.exit(0) }
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupRoot = path.join(profile, 'life-kit-backup', stamp)
for (const row of plan) {
  if (row.exists) {
    const backup = path.join(backupRoot, row.pkg, row.rel)
    fs.mkdirSync(path.dirname(backup), { recursive: true })
    fs.copyFileSync(row.dst, backup)
  }
  fs.mkdirSync(path.dirname(row.dst), { recursive: true })
  fs.copyFileSync(row.src, row.dst)
}
fs.writeFileSync(path.join(backupRoot, 'MANIFEST.json'), JSON.stringify({ at: new Date().toISOString(), profile, files: plan.map(({ pkg, rel, exists }) => ({ pkg, rel: rel.replaceAll('\\', '/'), existed: exists })) }, null, 2))
console.log(`\n已写入 ${plan.length} 个文件。旧文件备份：${backupRoot}`)
console.log('请按 README 配置 personaFile / QQ 白名单后完整重启 DSH；回滚只需把备份覆盖回 profile/node_modules（共享通道还要覆盖回 <DSH_HOME>/shared）。')
