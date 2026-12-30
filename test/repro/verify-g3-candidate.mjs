// 隔离验证 G3 最小修复候选补丁：在临时镜像上 git apply（不改仓库 overlay），
// 对同一个「删除依据记忆 → 实际出队」场景做 RED→GREEN 验证，并验证有效依据仍能发送。
// 运行：node test/repro/verify-g3-candidate.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { loadFacadeFactory, createFacade, cleanupDir } from '../fixtures/prep-t08-t11/load-facade.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const patchFile = path.join(repoRoot, 'docs/testing/proposed-patches/G3-proactive-pre-send-basis.patch')

function applyCandidate(root) {
  for (const extra of [['--check'], []]) {
    const r = spawnSync('git', ['apply', ...extra, patchFile], { cwd: root, encoding: 'utf8' })
    if (r.status !== 0) throw new Error('git apply failed: ' + r.stderr + r.stdout)
  }
}

async function runScenario(bridgeModule, mode) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-cand-data-'))
  const memDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-cand-mem-'))
  const policyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-cand-pol-'))
  let clock = new Date(2026, 11, 30, 10, 0, 0).getTime()
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs')).href)
  const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => clock })
  const { createLongTermMemory } = await loadFacadeFactory({ sensitiveSelfText: () => false })
  const facade = createFacade(createLongTermMemory, memDir)
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  let throwOnMemoryRead = false
  const bridge = bridgeModule.createQQOwnerBridge({
    dataDir,
    getConfig: () => ({ masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 30, qqOwnerProactiveDailyLimit: 5 }),
    getOwnerId: () => '123456',
    getLongTermMemory: () => {
      if (throwOnMemoryRead) throw new Error('simulated-memory-read-failure')
      return memory
    },
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { sent.push(text); return { ok: true } },
    logger: { warn() {} },
    now: () => clock,
  })
  try {
    bridge.queueProactive('主人，此前的日常分享。', { reason: 'life-share', dedupeKey: 'warmup' })
    assert.equal((await bridge.flushProactive()).sent, 1)
    clock += 5 * 60_000
    const text = '我在周末的茶馆里记下过一段关于雨天和乌龙的安静联想。'
    const added = memory.addReflectedMemories([{ text, candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:rain-tea', importance: 0.7 }])
    const row = memory.activeMemories().find(m => m.text.includes(text))
    assert.equal(added.added, 1)
    bridge.notifyLifeReflection([row])
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(bridge.status().pendingProactive, 1)
    if (mode === 'forget-basis') assert.equal(memory.remove(row.id), true)
    if (mode === 'read-error') throwOnMemoryRead = true
    clock += 26 * 60_000
    const flushed = await bridge.flushProactive()
    return { flushed, sent, activeTexts: memory.activeMemories().map(m => ({ source: m.source, text: m.text })) }
  } finally {
    bridge.close(); facade.stop()
    cleanupDir(dataDir); cleanupDir(memDir); cleanupDir(policyDir)
  }
}

// 在临时目录按真实 node_modules 深度搭建 Life 包（lib 直接来自仓库 overlay，仅补丁候选修改副本）
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-candidate-mirror-'))
try {
  const lifeRoot = path.join(temp, 'profiles', 'desktop', 'node_modules', 'dsh-dafeiyu-life')
  // qq-owner-bridge 的 shared 相对深度为 lib/../../../../../shared：
  // <root>/profiles/desktop/node_modules/dsh-dafeiyu-life/lib -> 上五级正好为 <root>
  fs.cpSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life'), lifeRoot, { recursive: true })
  fs.mkdirSync(path.join(temp, 'shared'), { recursive: true })
  fs.copyFileSync(path.join(repoRoot, 'shared/qq-bridge-channel.mjs'), path.join(temp, 'shared/qq-bridge-channel.mjs'))
  fs.writeFileSync(path.join(lifeRoot, 'lib/life-interests.mjs'), 'export function listLifeInterests(){return []}\nexport function normalizeCoreInterestTopics(v){return Array.isArray(v)?v:[]}\n')
  applyCandidate(lifeRoot)
  const mod = await import(pathToFileURL(path.join(lifeRoot, 'lib/qq-owner-bridge.mjs')).href)

  const keep = await runScenario(mod, 'keep-basis')
  assert.equal(keep.flushed.sent, 1, '有效依据必须继续发送')
  assert.equal(keep.sent.length, 2)

  const forget = await runScenario(mod, 'forget-basis')
  assert.equal(forget.flushed.sent ?? 0, 0, '删除依据后不得发送')
  assert.equal(forget.flushed.skipped, 'basis-no-longer-valid')
  assert.equal(forget.sent.length, 1, '只发出了 warm-up，未发出已失依据的反思分享')

  const broken = await runScenario(mod, 'read-error')
  assert.equal(broken.flushed.sent ?? 0, 0, '记忆读取异常时不得发送（fail-closed）')
  assert.equal(broken.flushed.skipped, 'basis-no-longer-valid')
  assert.equal(broken.flushed.pending, 0)
  assert.equal(broken.sent.length, 1)
  console.log('[g3-candidate] GREEN：补丁应用成功；keep-basis 发送=1；forget-basis skipped=' + forget.flushed.skipped + '；read-error fail-closed skipped=' + broken.flushed.skipped + '（实际发送器均只调用 warm-up 1 次）')
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
