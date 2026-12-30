// R4-VH08-B 独立验收判定：对候选跑独立反例矩阵；对基线跑同矩阵确认 RED。
import { makeWorld, PATHS } from './vh08b-driver.mjs'

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('ok   - ' + name) }
  else { fail++; failures.push(name); console.log('FAIL - ' + name + (detail ? '  | ' + detail : '')) }
}
const J = v => JSON.stringify(v)

const which = process.argv[2] || 'candidate'
const file = which === 'baseline' ? PATHS.baseline : PATHS.candidate
const W = opts => makeWorld({ filePath: file, mode: opts.mode || 'normal' })(opts)

console.log('=== 被测文件: ' + which + ' (' + file + ') ===')

// --- S1 正常授权路径不得误拦：同账号同代次，文字回复正常发送 ---
{
  const r = await W({})
  check('S1 正常回复发送 1 条', r.sent.length === 1, J(r.sent))
  check('S1 结果 ok 且 done', r.result.ok === true && r.result.burst?.status === 'confirmed', J(r.result.burst))
}
// --- S1b 正常写操作路径：同账号 like 执行且报告成功 ---
{
  const r = await W({ write: true })
  check('S1b 正常 like 执行 1 次', r.writes.length === 1 && r.writes[0].tag === 'a1b2c3d4e5f60718' && r.writes[0].epoch === 1, J(r.writes))
  check('S1b 写结果 confirmed', r.result.writeOutcome === 'confirmed', String(r.result.writeOutcome))
  check('S1b 不谎称未完成', r.result.ok === true, J(r.result))
}
// --- S2 模型思考期 tag+epoch 切换：回复被拦 ---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'model' })
  check('S2 切号后 0 发送', r.sent.length === 0, J(r.sent))
  check('S2 无跨账号气泡', r.sentUnderForeignAccount.length === 0)
  check('S2 结果不 ok', r.result.ok !== true)
}
// --- S3 模型思考期仅 epoch 切换（同 tag 重登）：同样拦截 ---
for (const m of ['flip-epoch', 'flip-tag']) {
  const r = await W({ mode: m, flipPoint: 'model' })
  check('S3 ' + m + ' 思考期切换 0 发送', r.sent.length === 0, J(r.sent))
}
// --- S4 写操作边界（V08 缺口①）：思考期切换 → 写派发被拦截 ---
{
  const r = await W({ mode: 'flip-epoch', flipPoint: 'model', write: true })
  check('S4 思考期代次切换 like 未派发', r.writes.length === 0, J(r.writes))
  check('S4 无气泡', r.sent.length === 0)
  const r2 = await W({ mode: 'flip-tag', flipPoint: 'model', write: true })
  check('S4b 思考期 tag 切换 like 未派发', r2.writes.length === 0, J(r2.writes))
}
// --- S4c 派发许可后切号：旧动作在原绑定下结算，不谎称、不跨账号续聊 ---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'write', write: true, writeResult: { ok: true, summary: '已确认点赞' } })
  check('S4c like 在原绑定下派发 1 次', r.writes.length === 1 && r.writes[0].epoch === 1 && r.writes[0].isCurrentNow === true, J(r.writes))
  check('S4c writeOutcome 如实 confirmed', r.result.writeOutcome === 'confirmed', String(r.result.writeOutcome))
  check('S4c 切号后无气泡', r.sent.length === 0)
  check('S4c 回合停止不续', r.result.ok !== true)
}
// --- S5 写在新账号前已确认、切号后不改写历史（不虚报未执行）---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'write', write: true, writeResult: { ok: true, summary: '已确认点赞' } })
  check('S5 like 已在原账号执行 1 次', r.writes.length === 1 && r.writes[0].epoch === 1, J(r.writes))
  check('S5 writeOutcome 保持 confirmed', r.result.writeOutcome === 'confirmed', String(r.result.writeOutcome))
  check('S5 切号后无气泡', r.sent.length === 0)
}
// --- S6 多气泡部分发出：首条确认后、第 2 条 probe await 期间切号（V08 缺口③）---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'probe', multi: true })
  check('S6 只发出首条', r.sent.length === 1 && r.sent[0].text === '第一条。', J(r.sent))
  check('S6 无第二条跨账号', !r.sent.some(s => s.text === '第二条。'))
  check('S6 burst partial 且 confirmed=1', r.result.burst?.confirmed === 1 && ['partial', 'partial-unknown'].includes(r.result.burst?.status), J(r.result.burst))
  check('S6 条目记 partial', r.result.ok === false)
}
// --- S7 send 闭包边界：beforeSend 通过后 send 前切号 ---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'send', multi: true })
  check('S7 首条发出后停止', r.sent.length === 1, J(r.sent))
  check('S7 首条按原绑定准入', r.sent.length === 1 && r.sent[0].tag === 'a1b2c3d4e5f60718' && r.sent[0].epoch === 1, J(r.sent))
  check('S7 无气泡在新账号下准入', r.sentUnderForeignAccount.length === 0)
}
// --- S8 迟到/未决回执：写结果 unknown 不盲重试、不虚报（V08 要求 + 任务⑤）---
{
  const r = await W({ mode: 'flip-epoch', flipPoint: 'write', write: true, writeResult: { ok: false, uncertain: true } })
  check('S8 writeOutcome=unknown', r.result.writeOutcome === 'unknown', String(r.result.writeOutcome))
  check('S8 不盲重试（只 1 次写尝试）', r.writes.length <= 1, J(r.writes))
  check('S8 无确认气泡', r.sent.length === 0)
}
// --- S9 considerSilence：epoch-only 切换须拦截（V08 缺口②），含 probe 期间切换 ---
{
  const r = await W({ mode: 'flip-epoch', flipPoint: 'model', silence: true })
  check('S9 纯代次切换沉默续聊被拦', r.sent.length === 0, J(r.sent))
  const r2 = await W({ mode: 'flip-epoch', flipPoint: 'probe', silence: true })
  check('S9b probe 期间代次切换被拦', r2.sent.length === 0, J(r2.sent))
  const r3 = await W({ silence: true })
  check('S9c 正常沉默续聊仍可发（不误拦）', r3.sent.length === 1, J(r3.sent))
}
// --- S10 批处理绑定：组间切号不将旧组重绑到新账号 ---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'between-groups', twoGroups: true })
  check('S10 批次不跨账号继续', r.result.batch.length <= 1 || r.sentUnderForeignAccount.length === 0, J(r.result.batch) + J(r.sent))
}
// --- S11 切号后投影收口：不回写旧对话快照/已确认回执不投影到新账号 ---
{
  const r = await W({ mode: 'flip-both', flipPoint: 'model' })
  check('S11 切号后无经历/回执投影', r.projections.every(p => p.flippedAtCall === false), J(r.projections))
}

console.log('\n# pass=' + pass + ' fail=' + fail)
if (failures.length) { console.log('失败项: ' + failures.join(' ; ')); process.exit(1) }
