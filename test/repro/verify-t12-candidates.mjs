// 隔离验证 T12 两个最小修复候选补丁：
//  1) 先在未改仓库生产代码上跑两个 repro，确认 RED（反例失败、对照通过）；
//  2) 在临时目录镜像副本上 git apply 两个候选补丁（不修改仓库 overlay）；
//  3) 用指向临时补丁文件的 env 运行同一批 repro + T12 真实入口 GREEN 测试，确认全部转绿。
// 运行：node test/repro/verify-t12-candidates.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const reproFiles = [
  'test/repro/t12-owner-admin-revoke.repro.mjs',
  'test/repro/t12-bili-account-switch-inflight.repro.mjs',
]
const greenFiles = ['test/t12-identity-entry-isolation.test.mjs', 'test/t12-scope-isolation.test.mjs']

function runTests(files, env = {}) {
  const r = spawnSync(process.execPath, ['--test', ...files], {
    cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024,
  })
  return { status: r.status, out: String(r.stdout || '') + String(r.stderr || '') }
}
function summary(out) {
  const pass = /ℹ pass (\d+)/.exec(out), fail = /ℹ fail (\d+)/.exec(out)
  return 'pass=' + (pass ? pass[1] : '?') + ' fail=' + (fail ? fail[1] : '?')
}
function applyIn(dir, patchRel) {
  const patchFile = path.join(repoRoot, patchRel)
  for (const extra of [['--check'], []]) {
    const r = spawnSync('git', ['apply', ...extra, patchFile], { cwd: dir, encoding: 'utf8' })
    assert.equal(r.status, 0, 'git apply 失败: ' + r.stderr + r.stdout)
  }
}

// 1) 未改生产 RED
const before = runTests(reproFiles)
assert.notEqual(before.status, 0, '候选验证前置失败：两个 T12 反例在未改生产上必须 RED')
console.log('[t12-candidate] 未改生产 RED 已确认（repro ' + summary(before.out) + '）')

// 2) 临时镜像打补丁
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 't12-candidate-mirror-'))
try {
  const onebotRoot = path.join(temp, 'onebot')
  const lifeRoot = path.join(temp, 'life')
  fs.cpSync(path.join(repoRoot, 'overlay/dsh-onebot-qq'), onebotRoot, { recursive: true })
  fs.mkdirSync(path.join(lifeRoot, 'lib'), { recursive: true })
  fs.copyFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/owner-dm-agent.mjs'), path.join(lifeRoot, 'lib/owner-dm-agent.mjs'))

  applyIn(onebotRoot, 'docs/testing/proposed-patches/T12-onebot-admin-revoke-prompt.patch')
  applyIn(lifeRoot, 'docs/testing/proposed-patches/T12-bili-account-presend.patch')

  const env = {
    T12_ONEBOT_LIB_DIR: path.join(onebotRoot, 'lib'),
    T12_LIFE_DM_FILE: path.join(lifeRoot, 'lib/owner-dm-agent.mjs'),
  }
  const afterRepro = runTests(reproFiles, env)
  assert.equal(afterRepro.status, 0, '应用候选补丁后 repro 必须全部转 GREEN:\n' + afterRepro.out.slice(-3000))
  const afterGreen = runTests(greenFiles, env)
  assert.equal(afterGreen.status, 0, '应用候选补丁后既有 GREEN 测试不得回归:\n' + afterGreen.out.slice(-3000))

  // 仓库 overlay 未被脚本改动（调用方负责核对 git status）
  console.log('[t12-candidate] 补丁应用成功；repro RED→GREEN（' + summary(afterRepro.out) + '）；既有 T12 GREEN 回归（' + summary(afterGreen.out) + '）')
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
