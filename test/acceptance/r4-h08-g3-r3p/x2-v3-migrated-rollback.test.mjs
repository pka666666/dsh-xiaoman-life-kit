// X2 · 对比：v3 已迁移库回退 C08 再升级全过程。
// v2 建库 → v3 迁移（held 隔离）→ 删除一条记忆 → C08 全链路 flush + 溢出压力 →
// 再升级 v3：告警、依据复核退役、有效反思恰好一次、日志/额度/seen 保留。
// 另附 X2b：C08 自建的无依据反思在再升级后被 v3 以 basis-invalid 退役。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createLab, holdSender, minute, T0, recordEvidence, outboxRows, userVersionOf, metaOf, seenRows, storeModule } from './lab-harness.mjs'

test('X2 v3 已迁移回退 C08 再升级：held 不可见不可淘汰、重开告警、退役/补发与状态保留', async t => {
  // ---- 阶段 0：用真实 v2 存储代码建一个 v2 库（不是 v3 自迁自） ----
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x2-' })
  assert.equal(lab.bridge.queueProactive('主人，这是开场的一条普通分享。').queued, true)
  assert.equal((await lab.bridge.flushProactive()).sent, 1)
  const r1 = lab.addMemory('雨后走过的小路很安静，树叶还挂着水滴。', 1)
  const r2 = lab.addMemory('傍晚的风把窗帘吹起来，想起小时候的夏天。', 2)
  lab.setSender(holdSender)
  await lab.queueReflection(r1)
  await lab.queueReflection(r2)
  assert.equal(lab.bridge.queueProactive('主人，这是回退前排队的一条普通分享。', { dedupeKey: 'x2-normal' }).queued, true)
  const file = lab.storeFile()
  assert.equal(userVersionOf(file), 2)
  lab.bridge.close()
  // ---- 阶段 1：v3 打开同一库完成迁移（pending 带依据反思 → held） ----
  const v3mod = await storeModule('v3')
  const warnsMig = []
  const mig = v3mod.openQqDurableStore({ dir: path.dirname(file), warn: m => warnsMig.push(String(m)) })
  assert.equal(mig.stats().schema, 3)
  assert.ok(warnsMig.some(w => w.includes('迁移到 v3')))
  const migrated = outboxRows(file).filter(r => r.reason === 'life-reflection')
  assert.equal(migrated.length, 2)
  assert.ok(migrated.every(r => r.state === 'held' && r.text !== '' && r.dispatched_at === 0))
  mig.close()
  // ---- 阶段 2：v3 生产桥 reopen，删除 r1 记忆，写入一条私聊日志 ----
  // 用 openOther('v3') 在同一个 root 上打开 v3 生产桥。
  const v3 = await lab.openOther('v3', { sender: holdSender })
  // 让两条 held 各尝试一次（basis 有效但发送持留），确认 held 退避语义。
  v3.advance(6 * minute)
  const holdAttempt = await v3.bridge.flushProactive()
  assert.ok(['not-dispatched', 'send-failed'].includes(holdAttempt.reason), '持留发送不得升级成未知结果')
  assert.equal(lab.memory.remove(r1.id), true, '主人删除 r1 对应记忆')
  v3.db(d => d.prepare('INSERT INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('x2-journal-1', T0, 'm-1', 'h-1', 0, '[]', '回退前的主人私聊', '回退前的小满回应', T0))
  const dayCountBefore = metaOf(file, 'outbox.dayCount')
  v3.close()
  // ---- 阶段 3：真实 C08 生产桥回退 ----
  const old = await lab.openOther('c08')
  old.advance(20 * minute)
  const oldFlush = []
  for (let i = 0; i < 5 && old.bridge.status().pendingProactive > 0; i++) {
    oldFlush.push(await old.bridge.flushProactive())
    old.advance(6 * minute)
  }
  // C08 溢出压力：灌入 25 条普通分享，held 不得被淘汰或改写。
  for (let i = 0; i < 25; i++) old.bridge.queueProactive('主人，C08 普通分享编号' + i, { dedupeKey: 'x2-overflow-' + i })
  const heldDuringOld = outboxRows(file).filter(r => r.reason === 'life-reflection')
  assert.equal(heldDuringOld.length, 2)
  assert.ok(heldDuringOld.every(r => r.state === 'held' && r.text !== ''), 'C08 溢出不得淘汰或改写 held')
  assert.ok(old.bridge.status().pendingProactive <= 20)
  const dayCountAfterOld = metaOf(file, 'outbox.dayCount')
  const versionAfterOld = userVersionOf(file)
  const deliveredOld = old.sent.slice()
  old.close()
  assert.equal(versionAfterOld, 1, 'C08 把 user_version 盖回 1')
  assert.equal(deliveredOld.length, 1, 'C08 只发出普通分享')
  assert.ok(deliveredOld[0].includes('普通分享'))
  assert.equal(deliveredOld.some(x => x.includes('小路') || x.includes('窗帘')), false, '已删除与有效反思都不得被 C08 发出')
  // ---- 阶段 4：再升级 v3 ----
  const again = await lab.openOther('v3')
  assert.ok(again.warns.some(w => w.includes('旧版代码')), '重开必须告警旧版打开过')
  assert.equal(userVersionOf(file), v3mod.QQ_STORE_SCHEMA_VERSION)
  assert.equal(metaOf(file, 'outbox.schemaFloor'), '3', 'schemaFloor 只增不减')
  assert.equal(metaOf(file, 'outbox.dayCount'), dayCountAfterOld, '再升级不得丢失 C08 已结算额度')
  assert.equal(again.db(d => d.prepare('SELECT COUNT(*) AS n FROM owner_journal WHERE turn_key = ?').get('x2-journal-1').n), 1, '私聊日志保留')
  assert.equal(seenRows(file).filter(s => s.outcome === 'legacy').length, 1, 'C08 发送的普通分享 seen(legacy) 保留')
  again.advance(26 * minute) // 越过 C08 最后一次尝试的 retry-wait 与 cooldown
  const retire = await again.bridge.flushProactive()
  assert.equal(retire.skipped, 'basis-no-longer-valid')
  assert.equal(retire.sent, 0)
  again.advance(61_000)
  const send = await again.bridge.flushProactive()
  assert.equal(send.sent, 1)
  assert.ok(again.sent.at(-1).includes('窗帘'), '有效反思 r2 恰好发出一次')
  assert.equal(again.sent.some(x => x.includes('小路')), false, '已删除记忆反思永不外发')
  assert.ok(seenRows(file).some(s => s.outcome === 'basis-invalid'), '已删除记忆反思以 basis-invalid 退役')
  assert.equal(outboxRows(file).some(r => r.reason === 'life-reflection' && r.text.includes('窗帘')), false, 'r2 已结算离库')
  again.advance(31 * minute)
  await again.bridge.flushProactive() // 可能发出溢出的普通分享，但反思不得重复
  assert.equal(again.sent.filter(x => x.includes('窗帘')).length, 1, '有效反思不得重复补发')
  assert.equal(again.sent.some(x => x.includes('小路')), false)
  again.close()
  recordEvidence('x2-v3-migrated-rollback-reupgrade', {
    title: 'v3 已迁移回退 C08 再升级全链路',
    result: 'PASS（自动数据隔离成立，与 IND-08 一致）',
    dayCount: { before: dayCountBefore, afterOld: dayCountAfterOld },
    userVersionAfterOld: versionAfterOld,
    deliveredOld, heldDuringOld: heldDuringOld.map(r => ({ id: r.id, state: r.state, textLen: r.text.length })),
    reupgrade: { warnedOldCode: true, retiredDeleted: true, validSentOnce: true },
  })
})

test('X2b C08 自建无依据反思：再升级后 v3 以 basis-invalid 退役、零外发零额度', async t => {
  const lab = await createLab(t, { version: 'c08', rootPrefix: 'r3p-x2b-' })
  lab.setSender(holdSender)
  // C08 的 notifyLifeReflection 不绑定 basis（旧版语义）。
  lab.bridge.notifyLifeReflection([{ text: '旧版自己产生的一条没有依据绑定的反思念头。' }])
  await new Promise(r => setImmediate(r))
  const file = lab.storeFile()
  const rows = outboxRows(file).filter(r => r.reason === 'life-reflection')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].state, 'pending')
  assert.equal(rows[0].basis ?? '', '', 'C08 入队不写 basis（旧版表甚至没有该列）')
  lab.bridge.close()
  const v3 = await lab.openOther('v3')
  v3.advance(20 * minute)
  const r = await v3.bridge.flushProactive()
  assert.equal(r.skipped, 'basis-no-longer-valid')
  assert.equal(r.sent, 0)
  assert.equal(v3.sent.length, 0, '无依据反思不得被 v3 外发')
  assert.ok(v3.seen().some(s => s.outcome === 'basis-invalid'))
  assert.equal(v3.meta('outbox.dayCount'), '0', '退役不占额度')
  v3.close()
  recordEvidence('x2b-c08-unbound-reflection-reupgrade', {
    title: 'C08 无依据反思再升级处置',
    result: 'PASS（v3 对 basis 为空的反思确定退役，不猜测正文）',
  })
})