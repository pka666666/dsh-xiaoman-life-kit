#!/usr/bin/env node
// Networked release check: unpack the exact npm versions targeted by the overlays,
// apply the distributable patches, then compare every resulting file to overlay/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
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
const mismatches = []
const packages = [
  { name: 'dsh-dafeiyu-life', version: '2.8.7' },
  { name: 'dsh-onebot-qq', version: '0.12.1' },
]
try {
  for (const pkg of packages) {
    const overlayRoot = path.join(repo, 'overlay', pkg.name)
    const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file))
    const packDir = path.join(temp, pkg.name)
    const packageRoot = path.join(packDir, 'package')
    fs.mkdirSync(packDir, { recursive: true })
    const packed = JSON.parse(run(npm, ['pack', pkg.name + '@' + pkg.version, '--json', '--pack-destination', packDir], repo))
    const archive = path.join(packDir, packed[0].filename)
    extractTarGz(archive, packageRoot)
    // The overlays and patches intentionally use LF even where the published tarball uses CRLF.
    for (const rel of overlayFiles) {
      const upstream = path.join(packageRoot, rel)
      if (fs.existsSync(upstream) && fs.statSync(upstream).isFile()) {
        const content = fs.readFileSync(upstream, 'utf8')
        fs.writeFileSync(upstream, content.replaceAll('\r\n', '\n'), 'utf8')
      }
    }
    const patch = path.join(repo, 'patches', pkg.name + '.patch')
    run('git', ['apply', '--check', patch], packageRoot)
    run('git', ['apply', patch], packageRoot)
    const overlaySyncPatch = path.join(repo, 'patches', pkg.name + '-overlay-sync.patch')
    if (fs.existsSync(overlaySyncPatch)) {
      for (const [rel, line, radius] of [['lib/life-memory-gateway.mjs', 918, 8], ['lib/personality-evolution.mjs', 24, 8]]) {
        const file = path.join(packageRoot, rel)
        if (fs.existsSync(file)) console.error('[sync-context] ' + rel + '\n' + fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(Math.max(0, line - radius - 1), line + radius).map((value, index) => (Math.max(0, line - radius) + index + 1) + ': ' + value).join('\n'))
      }
      run('git', ['apply', '--check', overlaySyncPatch], packageRoot)
      run('git', ['apply', overlaySyncPatch], packageRoot)
      console.log('[patch-apply] overlay-sync applied: ' + pkg.name + '; index quota import=' + fs.readFileSync(path.join(packageRoot, pkg.name === 'dsh-dafeiyu-life' ? 'index.js' : 'lib/index.js'), 'utf8').includes('LIFE_DECISION_QUOTA'))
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
  }
  if (mismatches.length) throw new Error('patch result differs from overlay:\n' + mismatches.join('\n'))
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
