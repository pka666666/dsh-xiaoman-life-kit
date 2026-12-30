#!/usr/bin/env node
// Use --local-archives <dir> for offline validation against pinned release tarballs.
// Otherwise unpack the exact npm versions targeted by the overlays,
// apply the distributable patches, then compare every resulting file to overlay/.
import fs from 'node:fs'
import { enforceReleaseGraph, classificationCoverage, boundaryViolations, architectureRegressions, classified, legacyCycles } from './architecture-boundaries.mjs'
import { assertArchitectureManifests, loadArchitectureManifests, openLegacyCycles } from './architecture-gates.mjs'
import { scanDependencies, findCycles } from './dependency-inventory.mjs'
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
    const finalSyncPatch = path.join(repo, 'patches', pkg.name + '-final-sync.patch')
    if (fs.existsSync(finalSyncPatch)) {
      apply(finalSyncPatch)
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
  const roots = [...patchedRoots, ['shared', path.join(temp, 'shared')]]
  const inventory = scanDependencies(roots)
  if (process.env.XIAOMAN_AST_AUDIT === '1') {
    const { parse } = await import('./ast-audit/node_modules/acorn/dist/acorn.mjs')
    const { extractAstDependencies } = await import('./ast-dependency-extractor.mjs')
    const ast = scanDependencies(roots, source => extractAstDependencies(source, parse))
    const differences = {}
    for (const field of ['edges','external','unresolved']) {
      const counts = entries => {
        const map = new Map()
        for (const entry of entries) {
          const key = JSON.stringify([entry.from, entry.spec, entry.to ?? null])
          map.set(key, (map.get(key) || 0) + 1)
        }
        return map
      }
      const before = counts(inventory[field]), after = counts(ast[field])
      differences[field] = [...new Set([...before.keys(), ...after.keys()])]
        .filter(key => before.get(key) !== after.get(key))
        .map(key => ({ reference: JSON.parse(key), lexical: before.get(key) || 0, ast: after.get(key) || 0 }))
    }
    differences.dynamic = { lexical: inventory.dynamic, ast: ast.dynamic }
    ast.differences = differences
    console.log('[ast-differences] ' + JSON.stringify(differences))
    const manifestDoc = loadArchitectureManifests()
    const openCycles = openLegacyCycles(manifestDoc)
    const allowedCycles = openCycles ?? legacyCycles
    ast.cycles = findCycles(ast)
    ast.classification = classificationCoverage(ast.nodes)
    ast.regressions = architectureRegressions(ast, allowedCycles)
    fs.writeFileSync(path.join(repo, 'dependency-inventory-ast.json'), JSON.stringify(ast, null, 2) + '\n')
    console.log('[ast-inventory] ' + JSON.stringify(Object.fromEntries(['nodes','edges','unresolved','external','dynamic','cycles'].map(k => [k, ast[k].length]))))
    console.log('[ast-cycle-sites] ' + JSON.stringify(ast.edges.filter(({from,to}) =>
      ast.cycles.some(group=>group.includes(from) && group.includes(to)))))
    console.log('[ast-regressions] ' + JSON.stringify(ast.regressions))
    enforceReleaseGraph(ast, allowedCycles)
    const manifests = assertArchitectureManifests({classified, nodes: ast.nodes, edges: ast.edges, dynamic: ast.dynamic, cycles: ast.cycles, legacyCycles, manifests: manifestDoc})
    console.log('[architecture-manifests] ' + JSON.stringify(manifests.stats))
  }
  inventory.cycles = findCycles(inventory)
  inventory.boundaryViolations = boundaryViolations(inventory)
  // Report coverage explicitly; unknown legacy modules are not implicitly approved.
  inventory.classification = classificationCoverage(inventory.nodes)
  console.log('[architecture-classification] ' + JSON.stringify(Object.fromEntries(Object.entries(inventory.classification).map(([key, values]) => [key, values.length]))))
  console.log('[architecture-boundaries] ' + JSON.stringify(inventory.boundaryViolations))
  console.log('[dependency-cycles] ' + JSON.stringify(inventory.cycles))
  const report = path.join(repo, 'dependency-inventory.json')
  fs.writeFileSync(report, JSON.stringify(inventory, null, 2) + '\n')
  console.log('[dependency-inventory] ' + JSON.stringify(Object.fromEntries(['nodes','edges','unresolved','external','dynamic'].map(k => [k, inventory[k].length]))))
  console.log('[architecture] Lexical comparison only. Release gate requires XIAOMAN_AST_AUDIT=1.')
  if (mismatches.length) throw new Error('patch result differs from overlay:\n' + mismatches.join('\n'))
  const result = run(process.execPath, [
    path.join(repo, 'scripts', 'verify-session-rebind.mjs'),
    patchedRoots.get('dsh-dafeiyu-life'), patchedRoots.get('dsh-onebot-qq'),
  ], repo)
  if (result) console.log(result)
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
