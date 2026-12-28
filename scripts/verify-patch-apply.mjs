#!/usr/bin/env node
// Networked release check: unpack the exact npm versions targeted by the overlays,
// apply the distributable patches, then compare every resulting file to overlay/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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
const packages = [
  { name: 'dsh-dafeiyu-life', version: '2.8.7' },
  { name: 'dsh-onebot-qq', version: '0.12.1' },
]
try {
  for (const pkg of packages) {
    const overlayRoot = path.join(repo, 'overlay', pkg.name)
    const overlayFiles = walk(overlayRoot).map(file => path.relative(overlayRoot, file))
    const packDir = path.join(temp, pkg.name)
    const extractDir = path.join(packDir, 'extract')
    fs.mkdirSync(extractDir, { recursive: true })
    const packed = JSON.parse(run(npm, ['pack', pkg.name + '@' + pkg.version, '--json', '--pack-destination', packDir], repo))
    const archive = path.join(packDir, packed[0].filename)
    run('tar', ['-xzf', archive, '-C', extractDir], repo)
    const packageRoot = path.join(extractDir, 'package')
    // The overlays and patches intentionally use LF even where the published tarball uses CRLF.
    for (const rel of overlayFiles) {
      const upstream = path.join(packageRoot, rel)
      if (fs.existsSync(upstream) && fs.statSync(upstream).isFile()) {
        const content = fs.readFileSync(upstream, 'utf8')
        fs.writeFileSync(upstream, content.replaceAll('\\r\\n', '\\n'), 'utf8')
      }
    }
    const patch = path.join(repo, 'patches', pkg.name + '.patch')
    run('git', ['apply', '--check', patch], packageRoot)
    run('git', ['apply', patch], packageRoot)
    for (const rel of overlayFiles) {
      const expected = fs.readFileSync(path.join(overlayRoot, rel), 'utf8').replaceAll('\\r\\n', '\\n')
      const actualPath = path.join(packageRoot, rel)
      if (!fs.existsSync(actualPath)) throw new Error(pkg.name + ': patched package is missing ' + rel)
      const actual = fs.readFileSync(actualPath, 'utf8').replaceAll('\\r\\n', '\\n')
      if (actual !== expected) throw new Error(pkg.name + ': patch result differs from overlay: ' + rel)
    }
    console.log('[patch-apply] 通过: ' + pkg.name + '@' + pkg.version + ' (' + overlayFiles.length + ' 个文件逐字节 LF 归一一致)')
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
