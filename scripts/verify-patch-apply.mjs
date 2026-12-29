#!/usr/bin/env node
// Use --local-archives <dir> for offline validation against pinned release tarballs.
// Otherwise unpack the exact npm versions targeted by the overlays,
// apply the distributable patches, then compare every resulting file to overlay/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
if (process.argv.length !== 2 && (process.argv.length !== 4 || process.argv[2] !== '--local-archives')) {
  throw new Error('Usage: node scripts/verify-patch-apply.mjs [--local-archives <dir>]')
}
const local = process.argv[3]
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-patch-apply-'))
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const run = (command, args, cwd) => {
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', shell: process.platform === 'win32' && command.endsWith('.cmd'),
  })
  if (result.status !== 0) throw new Error([command, ...args].join(' ') + '\n' + (result.stderr || result.stdout || 'command failed'))
  return result.stdout.trim()
}
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name)
  return entry.isDirectory() ? walk(full) : [full]
})
function extractTarGz(archive, destination) {
  const data = gunzipSync(fs.readFileSync(archive))
  fs.mkdirSync(destination, { recursive: true })
  let offset = 0, longName = '', pax = {}
  const field = (header, start, length) => header.subarray(start, start + length).toString('utf8').split('\0', 1)[0]
  const parsePax = body => {
    const result = {}
    let cursor = 0
    while (cursor < body.length) {
      const space = body.indexOf(0x20, cursor)
      if (space < 0) break
      const recordLength = Number(body.subarray(cursor, space).toString('ascii'))
      if (!Number.isInteger(recordLength) || recordLength <= 0 || cursor + recordLength > body.length) break
      const record = body.subarray(space + 1, cursor + recordLength - 1).toString('utf8')
      const equals = record.indexOf('=')
      if (equals > 0) result[record.slice(0, equals)] = record.slice(equals + 1)
      cursor += recordLength
    }
    return result
  }
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const name = field(header, 0, 100)
    const prefix = field(header, 345, 155)
    const type = field(header, 156, 1) || '0'
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) throw new Error('npm tarball has an invalid entry size')
    const bodyStart = offset + 512
    const body = data.subarray(bodyStart, bodyStart + size)
    if (body.length !== size) throw new Error('npm tarball is truncated')
    offset = bodyStart + Math.ceil(size / 512) * 512
    if (type === 'x' || type === 'g') { pax = { ...pax, ...parsePax(body) }; continue }
    if (type === 'L') { longName = body.toString('utf8').split('\0', 1)[0]; continue }
    const archivePath = pax.path || longName || [prefix, name].filter(Boolean).join('/')
    const relative = archivePath.replace(/^package\//, '')
    pax = {}; longName = ''
    if (!relative || (relative === archivePath && !archivePath.startsWith('package/'))) continue
    if (path.posix.isAbsolute(relative) || relative.split('/').some(part => part === '..')) throw new Error('npm tarball contains an unsafe path: ' + archivePath)
    const target = path.resolve(destination, ...relative.split('/'))
    if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('npm tarball path escapes extraction root')
    if (type === '5') { fs.mkdirSync(target, { recursive: true }); continue }
    if (type !== '0' && type !== '7') continue
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, body)
  }
}
function verifyDshTurnUsageClient() {
  if (local) {
    console.log('[dsh-api] 本地离线归档模式跳过公开 client 运行时检查')
    return
  }
  const version = '0.3.0-rc.5'
  const runtimeRoot = path.join(temp, 'dsh-turn-usage-runtime')
  const packages = [
    { name: '@deepseek-ai/dsh-token-meter', directory: 'dsh-token-meter' },
    { name: '@deepseek-ai/dsh-llm', directory: 'dsh-llm' },
    { name: '@deepseek-ai/dsh-util-values', directory: 'dsh-util-values' },
    { name: '@deepseek-ai/dsh-brand', directory: 'dsh-brand' },
    { name: '@deepseek-ai/dsh-util-crypto', directory: 'dsh-util-crypto' },
    { name: '@deepseek-ai/dsh-error', directory: 'dsh-error' },
  ]
  let tokenMeterRoot
  for (const pkg of packages) {
    const packDir = path.join(temp, 'dsh-api-' + pkg.directory)
    fs.mkdirSync(packDir, { recursive: true })
    const archive = path.join(packDir, JSON.parse(run(
      npm, ['pack', pkg.name + '@' + version, '--json', '--pack-destination', packDir], repo,
    ))[0].filename)
    const packageRoot = path.join(runtimeRoot, 'node_modules', '@deepseek-ai', pkg.directory)
    extractTarGz(archive, packageRoot)
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
    if (manifest.name !== pkg.name || manifest.version !== version) {
      throw new Error('Wrong DSH runtime package: ' + pkg.name + '@' + manifest.version)
    }
    if (pkg.directory === 'dsh-token-meter') tokenMeterRoot = packageRoot
  }
  const tokenManifest = JSON.parse(fs.readFileSync(path.join(tokenMeterRoot, 'package.json'), 'utf8'))
  const clientExport = tokenManifest.exports?.['./client']
  const clientTarget = typeof clientExport === 'string' ? clientExport : clientExport?.default
  if (typeof clientTarget !== 'string' || clientTarget === '') {
    throw new Error('Pinned DSH token-meter package has no public ./client runtime export')
  }
  const clientPath = path.resolve(tokenMeterRoot, clientTarget)
  if (!clientPath.startsWith(tokenMeterRoot + path.sep) || !fs.existsSync(clientPath)) {
    throw new Error('Pinned DSH token-meter ./client export target is missing: ' + clientTarget)
  }
  const clientSource = fs.readFileSync(clientPath, 'utf8')
  if (!clientSource.includes('deriveTurnTokenUsage')) {
    throw new Error('Pinned DSH token-meter ./client export does not expose deriveTurnTokenUsage')
  }
  const pluginRoot = path.join(runtimeRoot, 'node_modules', 'dsh-onebot-qq')
  const pluginLib = path.join(pluginRoot, 'lib')
  fs.mkdirSync(pluginLib, { recursive: true })
  fs.writeFileSync(path.join(pluginRoot, 'package.json'), JSON.stringify({ type: 'module' }))
  const runtimeHelperPath = path.join(pluginLib, 'foreground-token-usage.js')
  fs.copyFileSync(path.join(repo, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-token-usage.js'), runtimeHelperPath)
  const probePath = path.join(runtimeRoot, 'verify-dsh-turn-usage-runtime.mjs')
  fs.copyFileSync(path.join(repo, 'scripts', 'verify-dsh-turn-usage-runtime.mjs'), probePath)
  const output = run(process.execPath, [probePath, runtimeHelperPath], runtimeRoot)
  if (output) console.log(output)
  console.log('[dsh-api] 通过: ' + packages.map(pkg => pkg.name + '@' + version).join(', ') +
    '；真实 npm client import、deriveTurnTokenUsage 与 QQ journal 集成通过')
}

const mismatches = []
const patchedRoots = new Map()
const packages = [
  { name: 'dsh-dafeiyu-life', version: '2.8.7' },
  { name: 'dsh-onebot-qq', version: '0.12.1' },
]
try {
  for (const pkg of packages) {
    const overlayRoot = path.join(repo, 'overlay', pkg.name)
    const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file))
    const packDir = path.join(temp, pkg.name)
    const packageRoot = pkg.name === 'dsh-dafeiyu-life'
      ? path.join(temp, 'node_modules', '@deepseek-ai', 'dsh-dafeiyu-life', 'package')
      : path.join(temp, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq')
    patchedRoots.set(pkg.name, packageRoot)
    fs.mkdirSync(packDir, { recursive: true })
    const archive = local
      ? path.join(local, (pkg.name === 'dsh-dafeiyu-life' ? 'life-' : 'onebot-') + pkg.version + '.tgz')
      : path.join(packDir, JSON.parse(run(npm, ['pack', pkg.name + '@' + pkg.version, '--json', '--pack-destination', packDir], repo))[0].filename)
    extractTarGz(archive, packageRoot)
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
    if (manifest.name !== pkg.name || manifest.version !== pkg.version) throw new Error('Wrong package: ' + archive)
    // The overlays and patches intentionally use LF even where the published tarball uses CRLF.
    for (const rel of overlayFiles) {
      const upstream = path.join(packageRoot, rel)
      if (fs.existsSync(upstream) && fs.statSync(upstream).isFile()) {
        const content = fs.readFileSync(upstream, 'utf8')
        fs.writeFileSync(upstream, content.replaceAll('\r\n', '\n'), 'utf8')
      }
    }
    const patch = path.join(repo, 'patches', pkg.name + '.patch')
    const apply = file => {
      const args = ['-c', 'core.autocrlf=false', 'apply']
      run('git', [...args, '--check', file], packageRoot)
      run('git', [...args, file], packageRoot)
    }
    apply(patch)
    const overlaySyncPatch = path.join(repo, 'patches', pkg.name + '-overlay-sync.patch')
    if (fs.existsSync(overlaySyncPatch)) {
      apply(overlaySyncPatch)
    }
    for (const rel of overlayFiles) {
      const expected = fs.readFileSync(path.join(overlayRoot, rel), 'utf8').replaceAll('\r\n', '\n')
      const actualPath = path.join(packageRoot, rel)
      if (!fs.existsSync(actualPath)) throw new Error(pkg.name + ': patched package is missing ' + rel)
      const actual = fs.readFileSync(actualPath, 'utf8').replaceAll('\r\n', '\n')
      if (actual !== expected) {
        mismatches.push(pkg.name + ': ' + rel)
        const diff = spawnSync('git', ['diff', '--no-index', '--unified=3', '--', actualPath, path.join(overlayRoot, rel)], { cwd: repo, encoding: 'utf8' })
        const detail = String(diff.stdout || diff.stderr || '').slice(0, 24000)
        console.error('[patch-diff] ' + pkg.name + '/' + rel + '\n' + detail)
      }
    }
    console.log('[patch-apply] 通过: ' + pkg.name + '@' + pkg.version + ' (' + overlayFiles.length + ' 个文件逐字节 LF 归一一致)')
    if (pkg.name === 'dsh-dafeiyu-life') {
      // qq-owner-bridge resolves the project-level shared contract five levels above lib/.
      // Recreate that installation layout inside the disposable temp root before importing index.js.
      fs.cpSync(path.join(repo, 'shared'), path.join(temp, 'shared'), { recursive: true })
      const output = run(process.execPath, [path.join(repo, 'scripts', 'verify-identity-memory-runtime.mjs'), packageRoot], repo)
      if (output) console.log(output)
    }
  }
  if (!local) verifyDshTurnUsageClient()
  if (mismatches.length) throw new Error('patch result differs from overlay:\n' + mismatches.join('\n'))
  const result = run(process.execPath, [
    path.join(repo, 'scripts', 'verify-session-rebind.mjs'),
    patchedRoots.get('dsh-dafeiyu-life'), patchedRoots.get('dsh-onebot-qq'),
  ], repo)
  if (result) console.log(result)
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
