// X4 · 已确认送达但结算落库失败（存储故障注入，SQLite trigger）。
// X4a：completeOutbox 的 DELETE 被阻止 → 保守记 outcome-unknown、清正文、不重发、额度低估；
//      故障解除后重启不复活；迟到回执经生产 API 仍被拒绝。
// X4b：结算与失败隔离同时被阻止（双重存储故障）→ flush 拒绝、行留在途；
//      故障解除后租约到期恢复仍 fail-closed 隔离 unknown。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createLab, wireTransportV3, holdSender, minute, recordEvidence, storeModule, outboxRows } from './lab-harness.mjs'

test('X4a 确认送达但结算 DELETE 失败：outcome-unknown、不重发、额度低估、迟到回执拒绝', async t => {
  const lab = await createLab(t, { version: 'v3', rootPrefix: 'r3p-x4a-' })
  assert.equal(lab.bridge.queueProactive('主人，这是开场的一条普通分享。').queued, true)
  assert.equal((await lab.bridge.flushProactive()).sent, 1)
  const row = lab.addMemory('巷口的旧书店今天开门了，想起主人说过想找的那本画册。', 1)
  const w = await wireTransportV3()
  lab.setSender(w.send)
  await lab.queueReflection(row)
  lab.advance(6 * minute)
  w.setCall(async () => ({ message_id: 'x4a-receipt' })) // 真实确认回执
  lab.db(d => d.exec("CREATE TRIGGER lab_block_settle BEFORE DELETE ON outbox BEGIN SELECT RAISE(ABORT, 'lab-settlement-write-failure'); END"))
  const r = await lab.bridge.flushProactive()
  assert.equal(w.wire.length, 1, 'RPC 已发起且收到确认回执')
  assert.equal(r.reason, 'outcome-unknown', '结算落库失败保守记未知，不伪造成功')
  const after = lab.reflections()[0]
  assert.equal(after.state, 'failed')
  assert.equal(after.text, '', '未知结果清正文')
  assert.ok(after.dispatched_at > 0)
  assert.equal(after.error, 'outcome-unknown')
  assert.equal(lab.meta('outbox.dayCount'), '1', '额度低估：实际送达 2 次仅计 1（已知保守残余）')
  assert.equal(lab.seen().some(s => s.id === after.id), false, '不得为未结算行写 seen')
  // 故障解除 + 时间推进 + 重启：不得重发
  lab.db(d => d.exec('DROP TRIGGER lab_block_settle'))
  lab.advance(31 * minute)
  assert.equal((await lab.bridge.flushProactive()).sent ?? 0, 0)
  lab.restart()
  lab.advance(11 * minute)
  assert.equal((await lab.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(w.wire.length, 1, '全程仅一次 RPC')
  // 迟到回执经生产存储 API 仍被拒绝
  const v3 = await storeModule('v3')
  const late = v3.openQqDurableStore({ dir: path.dirname(lab.storeFile()) })
  assert.equal(late.completeOutbox(after.id, { outcome: 'sent' }), false)
  late.close()
  assert.equal(lab.reflections()[0].state, 'failed')
  recordEvidence('x4a-confirmed-settlement-delete-failure', {
    title: '确认送达但结算落库失败（DELETE 故障）',
    result: 'PASS（保守 fail-closed 语义成立；额度低估为已知残余，与验收 §5.5 一致）',
    rpcCalls: w.wire.length, dayCount: lab.meta('outbox.dayCount'),
    row: { state: after.state, error: after.error, dispatchedAtGt0: after.dispatched_at > 0 },
  })
})

test('X4b 结算与隔离同时失败：flush 拒绝、行留在途；故障解除后恢复仍隔离 unknown', async t => {
  const lab = await createLab(t, { version: 'v3', rootPrefix: 'r3p-x4b-' })
  const row = lab.addMemory('雨停之后路面反光像碎银子，想把这一刻告诉主人。', 2)
  const w = await wireTransportV3()
  lab.setSender(holdSender) // 先持留，避免入队自动 flush 提前发送
  await lab.queueReflection(row)
  lab.advance(6 * minute)
  lab.setSender(w.send)
  w.setCall(async () => ({ message_id: 'x4b-receipt' }))
  lab.db(d => d.exec(`
    CREATE TRIGGER lab_block_delete BEFORE DELETE ON outbox BEGIN SELECT RAISE(ABORT, 'lab-double-failure'); END;
    CREATE TRIGGER lab_block_state BEFORE UPDATE OF state ON outbox BEGIN SELECT RAISE(ABORT, 'lab-double-failure'); END;
  `))
  await assert.rejects(() => lab.bridge.flushProactive(), /lab-double-failure/, '双重故障下 flush 如实拒绝，不伪造结果')
  assert.equal(w.wire.length, 1)
  const stuck = lab.reflections()[0]
  assert.equal(stuck.state, 'held', '隔离写也失败时行保持在途（held + 租约）')
  assert.ok(stuck.dispatched_at > 0)
  assert.notEqual(stuck.text, '')
  // 故障解除后重启：租约到期恢复必须 fail-closed
  lab.db(d => d.exec('DROP TRIGGER lab_block_delete; DROP TRIGGER lab_block_state;'))
  lab.advance(11 * minute)
  lab.restart()
  const quarantined = lab.reflections()[0]
  assert.equal(quarantined.state, 'failed')
  assert.equal(quarantined.text, '')
  assert.equal(quarantined.error, 'outcome-unknown')
  lab.advance(31 * minute)
  assert.equal((await lab.bridge.flushProactive()).sent ?? 0, 0, '不得重发')
  assert.equal(w.wire.length, 1)
  recordEvidence('x4b-double-settlement-failure-recovery', {
    title: '结算与隔离双重落库失败后的恢复',
    result: 'PASS（恢复路径仍 fail-closed：dispatched_at>0 租约到期 → unknown，不重发）',
    rpcCalls: w.wire.length,
  })
})