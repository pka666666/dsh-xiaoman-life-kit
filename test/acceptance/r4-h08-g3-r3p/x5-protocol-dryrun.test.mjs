// X5 · 回退安全协议夹具级干跑（proof-of-executability，非产品实现）。
// X5a：停写→v3 迁移/在途结算→风险扫描→快照→闸门→未授权旧版被 SQLite 拒绝→
//      授权后旧版只发安全项→恢复核对（旧版痕迹告警、额度/seen 连续）→再升级退役/补发。
// X5b：drain 模式（并列可选，正式选择待所有者裁定）。
// X5c：边界证明——从未运行过闸门能力代码的 v2 库，用户直接启动旧版时协议无法拦截（RED）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createLab, holdSender, minute, T0, recordEvidence, storeModule, outboxRows, userVersionOf } from './lab-harness.mjs'
import { prepareRollback, authorizeOldVersion, setAuthorization, reconcileAfterRollback, riskScan } from './rollback-protocol.mjs'

test('X5a 协议干跑（migrate 模式）：未授权旧版 fail-closed，授权后安全发送，恢复核对成立', async t => {
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x5a-' })
  assert.equal(lab.bridge.queueProactive('主人，这是开场的一条普通分享。').queued, true)
  assert.equal((await lab.bridge.flushProactive()).sent, 1)
  assert.equal(lab.bridge.queueProactive('主人，这是回退前排队的普通分享。', { dedupeKey: 'x5a-normal' }).queued, true)
  const r1 = lab.addMemory('清晨的菜市场有刚出炉的烧饼香气，这个念头值得分享给主人。', 1)
  const r2 = lab.addMemory('窗台上的薄荷长出了新叶子，想把这个小变化告诉主人。', 2)
  lab.setSender(holdSender)
  await lab.queueReflection(r1)
  await lab.queueReflection(r2)
  const file = lab.storeFile()
  lab.bridge.close()
  // 制造一条旧版在途 sending（无发起标记）：领取最旧 pending（x5a-normal）。
  const v2 = await storeModule('v2')
  const s2 = v2.openQqDurableStore({ dir: path.dirname(file) })
  const expectedNormal = outboxRows(file).find(r => r.reason === 'life-share' && r.state === 'pending')
  assert.ok(expectedNormal, '回退前有一条普通分享 pending')
  assert.equal(s2.claimNextOutbox({ at: T0 + 1 }).id, expectedNormal.id)
  s2.close()
  assert.equal(lab.memory.remove(r1.id), true, '主人删除 r1 记忆')
  const riskRaw = riskScan(file)
  assert.equal(riskRaw.boundReflectionsPendingOrSending, 2, '协议前：两条带依据反思暴露在 pending')
  assert.equal(riskRaw.gateArmed, false)
  // ---- 协议：停写后由 v3 迁移 + 结算 + 快照 + 闸门 ----
  const prep = await prepareRollback({ file, backupDir: path.join(lab.root, 'backup'), mode: 'migrate', now: () => T0 + 30 * minute })
  assert.equal(prep.risk.boundReflectionsPendingOrSending, 0, '迁移后带依据反思全部进入 held')
  assert.equal(prep.risk.heldReflections, 2)
  assert.equal(prep.risk.quarantinedUnknown, 1, '旧版在途 sending 隔离 unknown，不交给旧版回收')
  assert.equal(prep.risk.gateArmed, true)
  assert.equal(prep.risk.rollbackAuthorized, false)
  assert.ok(fs.existsSync(prep.backup) && prep.backupSha256.length === 64, '一致性快照与哈希')
  // ---- 未授权：真实 C08 生产桥被 SQLite 闸门拒绝，零外发 ----
  const old = await lab.openOther('c08')
  old.advance(31 * minute)
  assert.throws(() => old.bridge.queueProactive('主人，未授权入队测试。', { dedupeKey: 'x5a-blocked' }), /rollback-gate/, '未授权旧版入队被数据库拒绝（INSERT 闸门）')
  assert.equal((await old.bridge.flushProactive()).sent ?? 0, 0, '无可领取项时零外发')
  // 授权后入队一条安全普通分享，再撤销授权：领取（UPDATE）同样被闸门拒绝。
  authorizeOldVersion(file)
  assert.equal(old.bridge.queueProactive('主人，这是授权后旧版新排的普通分享。', { dedupeKey: 'x5a-authorized' }).queued, true)
  setAuthorization(file, false)
  await assert.rejects(() => old.bridge.flushProactive(), /rollback-gate/, '未授权旧版领取被数据库拒绝（UPDATE 闸门）')
  assert.equal(old.sent.length, 0, '零外发')
  // ---- 运维核对后重新授权 ----
  const authorized = setAuthorization(file, true)
  assert.equal(authorized.rollbackAuthorized, true)
  const r = await old.bridge.flushProactive()
  assert.equal(r.sent, 1, '授权后旧版可发送安全的新普通分享')
  assert.ok(old.sent[0].includes('授权后'))
  assert.equal(old.sent.some(x => x.includes('烧饼') || x.includes('薄荷')), false, 'held 反思对旧版不可见')
  const dayCountAfterOld = old.meta('outbox.dayCount')
  old.close()
  // ---- 恢复核对 ----
  const rec = await reconcileAfterRollback({ file, now: () => T0 + 40 * minute })
  assert.equal(rec.oldCodeDetected, true, 'v3 重开检测到旧版打开过（schemaFloor）')
  assert.equal(rec.dayCount, dayCountAfterOld, '额度计数连续')
  assert.equal(rec.risk.gateArmed, false, '交还执行权前解除闸门')
  assert.equal(userVersionOf(file), 3)
  // ---- 再升级：退役已删除反思、有效反思恰好一次 ----
  const v3 = await lab.openOther('v3')
  v3.advance(37 * minute)
  const retire = await v3.bridge.flushProactive()
  assert.equal(retire.skipped, 'basis-no-longer-valid')
  v3.advance(61_000)
  const send = await v3.bridge.flushProactive()
  assert.equal(send.sent, 1)
  assert.ok(v3.sent.at(-1).includes('薄荷'))
  assert.equal(v3.sent.some(x => x.includes('烧饼')), false)
  v3.close()
  recordEvidence('x5a-protocol-migrate-dryrun', {
    title: '回退协议 migrate 模式干跑',
    result: 'PASS（闸门对真实 C08 生产桥 fail-closed；授权后安全；恢复核对与再升级成立）',
    riskRaw, prepRisk: prep.risk, settledInflight: prep.settledInflight,
    backupSha256: prep.backupSha256,
    unauthorizedBlocked: true, authorizedSent: old.sent, reconciliation: { oldCodeDetected: rec.oldCodeDetected, dayCount: rec.dayCount },
  })
})

test('X5b 协议干跑（drain 模式）：未发起带依据反思显式退役，旧版与再升级均无泄露', async t => {
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x5b-' })
  assert.equal(lab.bridge.queueProactive('主人，这是一条普通分享。', { dedupeKey: 'x5b-normal' }).queued, true)
  const r1 = lab.addMemory('深夜的便利店灯光很暖，这个画面想留给主人。', 3)
  lab.setSender(holdSender)
  await lab.queueReflection(r1)
  const file = lab.storeFile()
  lab.bridge.close()
  const prep = await prepareRollback({ file, backupDir: path.join(lab.root, 'backup'), mode: 'drain', now: () => T0 + 30 * minute })
  assert.equal(prep.drained, 1, 'drain 退役一条未发起带依据反思')
  assert.equal(prep.risk.heldReflections, 0)
  assert.equal(prep.risk.boundReflectionsPendingOrSending, 0)
  authorizeOldVersion(file)
  const old = await lab.openOther('c08')
  old.advance(31 * minute)
  const r = await old.bridge.flushProactive()
  assert.equal(r.sent, 1)
  assert.ok(old.sent[0].includes('普通分享'))
  old.close()
  const rec = await reconcileAfterRollback({ file, now: () => T0 + 40 * minute })
  assert.equal(rec.oldCodeDetected, true)
  const v3 = await lab.openOther('v3')
  v3.advance(37 * minute)
  await v3.bridge.flushProactive()
  assert.equal(v3.sent.some(x => x.includes('便利店')), false, 'drain 后反思永不外发')
  assert.ok(outboxRows(file).some(x => x.error === 'rollback-retired'), '退役痕迹保留')
  v3.close()
  recordEvidence('x5b-protocol-drain-dryrun', {
    title: '回退协议 drain 模式干跑',
    result: 'PASS（drain 为可选模式；是否采用待所有者裁定）',
    drained: prep.drained, risk: prep.risk,
  })
})

test('X5c 边界证明：从未运行闸门能力代码的 v2 库，直接启动旧版无法被协议拦截（RED）', async t => {
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x5c-', withMemory: false })
  const file = lab.storeFile()
  lab.bridge.close()
  const v2 = await storeModule('v2')
  const s2 = v2.openQqDurableStore({ dir: path.dirname(file) })
  s2.enqueueOutbox({ id: 'x5c-reflection', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：这条反思的依据记忆已被主人删除。', reason: 'life-reflection', at: T0, basis: JSON.stringify(['deleted-row', 'b'.repeat(64)]) })
  s2.close()
  const risk = riskScan(file)
  assert.equal(risk.boundReflectionsPendingOrSending, 1, '风险检测能发现暴露的带依据反思')
  assert.equal(risk.gateArmed, false, '但没有任何闸门存在于该库')
  // 用户直接启动旧版（不经过协议）：
  const old = await lab.openOther('c08')
  old.advance(20 * minute)
  for (let i = 0; i < 3 && old.bridge.status().pendingProactive > 0; i++) { await old.bridge.flushProactive(); old.advance(6 * minute) }
  old.close()
  assert.equal(old.sent.length, 1, '边界事实：协议无法约束未安装闸门的库 + 直接启动的旧版')
  assert.ok(old.sent[0].includes('依据记忆已被主人删除'))
  recordEvidence('x5c-direct-launch-boundary', {
    title: '无法控制用户直接启动旧版本的实际边界',
    result: 'RED-BOUNDARY（检测可行、拦截不可行；需外部控制或旧版自身配合，见报告 §6）',
    risk, delivered: old.sent,
  })
})