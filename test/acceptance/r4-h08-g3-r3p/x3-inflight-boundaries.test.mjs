// X3 · 在途 sending 与迟到回执边界。
// X3a：旧版 v2 在途 sending（无发起标记）→ v3 首升统一隔离 unknown（不重发、不计额）。
// X3b：v3 已发起（dispatched_at>0）的普通分享在途崩溃 → 直退 C08 →
//      C08 recoverStaleOutbox 退回 pending 并再次发送（回退方向在途重发风险，RED 观察）。
// X3c：已隔离 failed/outcome-unknown 行的迟到回执：v3 拒绝改写 vs C08 无守卫可改写。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createLab, wireTransportV3, minute, T0, immediate, recordEvidence, storeModule, outboxRows, userVersionOf, snapDb } from './lab-harness.mjs'

test('X3a v2 在途 sending 首升 v3：隔离 unknown、不重发、日志/额度/seen 保留、幂等', async t => {
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x3a-' })
  const v2 = await storeModule('v2')
  assert.equal(v2.QQ_STORE_SCHEMA_VERSION, 2)
  const dir = path.dirname(lab.storeFile())
  lab.bridge.close()
  const s2 = v2.openQqDurableStore({ dir })
  s2.enqueueOutbox({ id: 'x3a-normal', text: '主人，这是一条 v2 普通分享。', reason: 'life-share', at: T0 })
  s2.enqueueOutbox({ id: 'x3a-inflight', text: '主人，这是一条 v2 在途普通分享。', reason: 'life-share', at: T0 + 1 })
  s2.enqueueOutbox({ id: 'x3a-reflection', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：v2 带依据反思。', reason: 'life-reflection', at: T0 + 2, basis: JSON.stringify(['row-1', 'a'.repeat(64)]) })
  assert.equal(s2.claimNextOutbox({ at: T0 + 3 }).id, 'x3a-normal')
  s2.completeOutbox('x3a-normal', { at: T0 + 4, outcome: 'sent' })
  assert.equal(s2.claimNextOutbox({ at: T0 + 5 }).id, 'x3a-inflight', 'v2 在途行 sending 且无发起标记')
  s2.setMeta('outbox.day', '2026-12-30'); s2.setMeta('outbox.dayCount', '1')
  s2.appendOwnerTurn({ turnKey: 'x3a-turn', at: T0, userText: '主人说过的一句话', assistantText: '小满的回应' })
  const file = s2.file
  s2.close()
  const v3 = await storeModule('v3')
  const warns = []
  const s3 = v3.openQqDurableStore({ dir, warn: m => warns.push(String(m)) })
  const row = id => snapDb(file, d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
  assert.equal(row('x3a-inflight').state, 'failed')
  assert.equal(row('x3a-inflight').text, '')
  assert.equal(row('x3a-inflight').error, 'outcome-unknown')
  assert.equal(row('x3a-reflection').state, 'held')
  assert.equal(s3.getMeta('outbox.dayCount'), '1')
  assert.equal(s3.hasSeenOutbox('x3a-normal'), true)
  assert.equal(s3.ownerCount(), 1)
  assert.ok(warns.some(w => w.includes('旧版在途消息缺少发起标记')))
  const floor = s3.stats().schemaFloor
  s3.close()
  const s3b = v3.openQqDurableStore({ dir })
  assert.equal(s3b.stats().schemaFloor, floor)
  assert.equal(s3b.stats().quarantinedUnknown, 1, '重复打开不得二次隔离或复活')
  assert.equal(row('x3a-inflight').state, 'failed')
  s3b.close()
  recordEvidence('x3a-v2-inflight-upgrade-quarantine', {
    title: 'v2 在途 sending 首升隔离', result: 'PASS（与 IND-07 一致）',
    inflight: row('x3a-inflight'), reflectionState: row('x3a-reflection').state,
  })
})

test('X3b v3 已发起普通分享在途崩溃后直退 C08：旧版回收并重发（回退方向在途风险 RED 观察）', async t => {
  const lab = await createLab(t, { version: 'v3', rootPrefix: 'r3p-x3b-' })
  const w = await wireTransportV3()
  lab.setSender(w.send)
  const text = '主人，这是一条 v3 已发起但回执丢失的普通分享。'
  assert.equal(lab.bridge.queueProactive(text, { dedupeKey: 'x3b-inflight' }).queued, true)
  w.setCall(() => new Promise(() => {})) // RPC 已发起，回执永不返回（崩溃前事实）
  void lab.bridge.flushProactive()
  await immediate(); await immediate()
  assert.equal(w.wire.length, 1, 'RPC 确已发起一次')
  const rows = outboxRows(lab.storeFile())
  const sending = rows.find(r => r.text === text)
  assert.equal(sending.state, 'sending')
  assert.ok(sending.dispatched_at > 0, '发起标记已持久化')
  const file = lab.storeFile()
  lab.bridge.close() // 崩溃：回执丢失
  lab.advance(11 * minute) // 超过 10 分钟租约
  // ---- 不做任何停写/结算，直接启动真实 C08 ----
  const old = await lab.openOther('c08')
  const recovered = outboxRows(file).find(r => r.id === sending.id)
  assert.equal(recovered.state, 'pending', 'C08 recoverStaleOutbox 无视 dispatched_at，把已发起行退回 pending')
  assert.equal(recovered.error, 'recovered-stale-lease')
  old.advance(2 * minute) // 越过 C08 回收时设置的 retryMs 退避
  const r = await old.bridge.flushProactive()
  assert.equal(r.sent, 1, 'C08 会再次发送这条可能已送达的普通分享')
  assert.equal(old.sent[0], text)
  old.close()
  recordEvidence('x3b-v3-inflight-rollback-resend', {
    title: 'v3 已发起在途行直退 C08 的重发风险',
    result: 'RED-OBSERVED（held 保护只覆盖带依据反思；普通分享在途行不在保护范围）',
    wireAttemptsBeforeCrash: w.wire.length,
    c08Resent: old.sent,
    note: '外部是否真实送达未知；C08 重发构成潜在重复打扰。正式回退协议必须先结算/隔离 dispatched_at>0 的在途行（含普通分享），drainReflectionsForRollback 不覆盖该场景。',
  })
})

test('X3c 迟到回执守卫对比：v3 拒绝改写已隔离行，C08 无守卫可改写并写 seen', async t => {
  const lab = await createLab(t, { version: 'v3', rootPrefix: 'r3p-x3c-', withMemory: false })
  lab.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis,state,dispatched_at,lease_until,error) VALUES(?,?,?,?,?,'failed',?,0,'outcome-unknown')")
    .run('x3c-unknown', '', 'life-share', T0, '', T0))
  const file = lab.storeFile()
  const dir = path.dirname(file)
  lab.bridge.close()
  const v3 = await storeModule('v3')
  const s3 = v3.openQqDurableStore({ dir })
  assert.equal(s3.completeOutbox('x3c-unknown', { outcome: 'sent' }), false, 'v3：迟到回执不得改写已隔离行')
  assert.equal(s3.completeOutbox('x3c-unknown', { outcome: 'sent' }), false, 'v3：重复回执同样拒绝')
  assert.equal(s3.hasSeenOutbox('x3c-unknown'), false)
  s3.close()
  const c08 = await storeModule('c08')
  const s1 = c08.openQqDurableStore({ dir })
  const accepted = s1.completeOutbox('x3c-unknown', { at: T0 + minute })
  const seenWritten = s1.hasSeenOutbox('x3c-unknown')
  const rowAfter = snapDb(file, d => d.prepare('SELECT * FROM outbox WHERE id = ?').get('x3c-unknown'))
  s1.close()
  assert.equal(accepted, true, 'C08：completeOutbox 无在途状态守卫，已隔离行也被结算')
  assert.equal(seenWritten, true, 'C08：迟到回执会写 seen（可能掩盖未知结果）')
  assert.equal(rowAfter, undefined)
  recordEvidence('x3c-late-receipt-guard-contrast', {
    title: '迟到/重复回执守卫的版本差异',
    result: 'OBSERVED（v3 拒绝；C08 接受并改写，属验收报告 §5.9 非阻断观察的旧版侧印证）',
    v3Accepted: false, c08Accepted: accepted, c08SeenWritten: seenWritten,
  })
})