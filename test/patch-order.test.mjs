import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PATCH_ORDER, assertKnownPatchFiles, orderedPatchFiles, repo } from '../scripts/patch-order.mjs'

const read = rel => fs.readFileSync(path.join(repo, rel), 'utf8')

test('canonical patch order is explicit and covers all incremental layers', () => {
  assert.deepEqual(PATCH_ORDER.suffixes, ['.patch', '-overlay-sync.patch', '-final-sync.patch'])
  assert.deepEqual(PATCH_ORDER.required, ['.patch'])
  assert.deepEqual(PATCH_ORDER.packages, ['dsh-dafeiyu-life', 'dsh-onebot-qq'])
  assert.equal(assertKnownPatchFiles().length, 6)
  for (const pkg of PATCH_ORDER.packages) {
    const files = orderedPatchFiles(pkg).map(file => path.basename(file))
    assert.equal(files[0], pkg + '.patch')
    assert.deepEqual(files, PATCH_ORDER.suffixes.map(s => pkg + s).filter(name => fs.existsSync(path.join(repo, 'patches', name))))
  }
})

test('staging, install and release verification all use the canonical order', () => {
  const python = read('scripts/staging/prepare_stage.py')
  assert.match(python, /scripts\/patch-order\.json/)
  assert.match(python, /for suffix in PATCH_SUFFIXES:/)
  assert.doesNotMatch(python, /for suffix in \("\.patch", "-overlay-sync\.patch"\)/)
  for (const file of [
    'scripts/verify-patch-apply.mjs',
    'scripts/verify-patch-coverage.mjs',
    'scripts/install-overlay.mjs',
  ]) {
    const source = read(file)
    assert.match(source, /from '\.\/patch-order\.mjs'/, file)
    assert.match(source, /orderedPatchFiles|assertKnownPatchFiles/, file)
  }
})

test('ordered patch chain fails closed on missing base or unrecognized layer', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-patch-order-'))
  try {
    fs.mkdirSync(path.join(temp, 'patches'))
    assert.throws(() => orderedPatchFiles('dsh-onebot-qq', temp), /Missing required release patch/)
    fs.writeFileSync(path.join(temp, 'patches', 'dsh-onebot-qq.patch'), '')
    assert.deepEqual(orderedPatchFiles('dsh-onebot-qq', temp).map(file => path.basename(file)), ['dsh-onebot-qq.patch'])
    fs.writeFileSync(path.join(temp, 'patches', 'dsh-onebot-qq-final-sync.patch'), '')
    assert.deepEqual(orderedPatchFiles('dsh-onebot-qq', temp).map(file => path.basename(file)), [
      'dsh-onebot-qq.patch', 'dsh-onebot-qq-final-sync.patch',
    ])
    fs.writeFileSync(path.join(temp, 'patches', 'dsh-onebot-qq-hotfix.patch'), '')
    assert.throws(() => assertKnownPatchFiles(temp), /Unrecognized release patch layers/)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('patch coverage gate passes with the canonical chain', () => {
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts', 'verify-patch-coverage.mjs')], {
    cwd: repo, encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
})
