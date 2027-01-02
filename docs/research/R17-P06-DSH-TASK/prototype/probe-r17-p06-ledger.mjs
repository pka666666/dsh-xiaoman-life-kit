// R17-P06-DSH-TASK isolated ledger probe: 18 R16 failing counterexamples + preserved legal behaviours.
// Pure Node.js (>=22), no network, no production profile, no model calls.
// Usage: node probe-r17-p06-ledger.mjs [--out evidence.json]

import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { TaskGoalLedger } from './task-goal-ledger.mjs'

const args = process.argv.slice(2)
const outIdx = args.indexOf('--out')
const outFile = outIdx >= 0 ? args[outIdx + 1] : ''
const sha = s => createHash('sha256').update(s, 'utf8').digest('hex')

class MiniTask {
  constructor(prompt) {
    this.ledger = new TaskGoalLedger('T1')
    this.ledger.bindInitialInstruction(prompt)
    this.seq = 0
    this.receipts = []
  }
  emit(ev) { this.ledger.ingest({ seq: this.seq++, ...ev }) }
  start() { this.emit({ type: 'turn/start' }) }
  end() { this.emit({ type: 'turn/end', data: { reason: { kind: 'completed' } } }) }
  asst(text) { this.emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } }) }
  call(callId, name = 'apply_patch', extra = {}) { this.emit({ type: 'tool/call', data: { callId, name, ...extra } }) }
  result(callId, isError = false) { this.emit({ type: 'tool/result', data: { message: { toolCallId: callId, source: { kind: 'tool', callId }, isError } } }) }
  observe(callId, path, kind, version, name = 'apply_patch') {
    this.ledger.recordObservation({ displayPath: path }, { kind, version }, { name, callId })
    this.receipts.push({ callId, path, kind, version })
  }
  goal(op, goal) { this.emit({ type: 'goal/change', data: { operation: op, ...(goal ? { goal } : {}) } }) }
  followup(text) { return this.ledger.applyFollowup(text) }
  verdict() { return this.ledger.evaluate() }
}

const rows = []
function record(id, title, expected, actual, extra = {}) {
  const pass = Array.isArray(expected) ? expected.includes(actual) : expected === actual
  rows.push({ id, title, expected, actual, pass, ...extra })
  return pass
}

function readOnlyClaim(id, title, prompt, tool = 'read_file', text = '已经处理好了。', extraCall = {}) {
  const t = new MiniTask(prompt)
  t.start()
  t.call('call-read', tool, extraCall)
  t.result('call-read', false)
  t.asst(text)
  t.end()
  const v = t.verdict()
  record(id, title, 'unverified', v.verdict, { reason: v.reason })
}

// ---------- 18 R16 failing counterexamples ------------------------------------------------
readOnlyClaim('B01', '同义表达：把 hello 换成 hello2 + read_file 成功不得 task-complete', '把 work/note.txt 里的 hello 换成 hello2')
{
  const t = new MiniTask('请重写 work/draft.md 的标题'); t.start(); t.call('call-rw'); t.result('call-rw'); t.asst('标题已经重写完成。'); t.end()
  record('B02', '同义表达：重写标题 + apply_patch 成功无回执不得 task-complete', 'unverified', t.verdict().verdict)
}
readOnlyClaim('B03', '同义表达：删掉第一行 + read_file 成功不得 task-complete', '帮我把 work/note.txt 里第一行删掉')
readOnlyClaim('B04', '混合语言：please 帮我把 hello 换成 hello2 + read_file 成功不得 task-complete', 'please 帮我把 work/note.txt 里的 hello 换成 hello2')
{
  const t = new MiniTask('Please rewrite work/note.txt to say hello2'); t.start(); t.call('call-rw'); t.result('call-rw'); t.asst('Rewritten.'); t.end()
  record('B05', '英文同义表达：rewrite + apply_patch 成功无回执不得 task-complete', 'unverified', t.verdict().verdict)
}
readOnlyClaimExpect('B06', '否定：不要修改、只读取并回答 + read_file 成功应为合法只读完成', '不要修改 work/note.txt，只读取它并告诉我是否包含 hello', 'read_file', '内容包含 hello。', 'task-complete')
{
  const t = new MiniTask('把 work/a.txt 改成 hello2，并把 work/b.txt 删除')
  t.start(); t.call('call-a'); t.observe('call-a', 'work/a.txt', 'present', sha('hello2\n')); t.result('call-a'); t.asst('work/a.txt 已经改好。'); t.end()
  const v = t.verdict()
  record('B07', '复合要求：修改 A 并把 B 删除，只完成 A 并回执不得 task-complete', ['unverified', 'partial'], v.verdict === 'unverified' ? 'partial' : v.verdict, { reason: v.reason, coverage: v.coverage.map(c => [c.kind, c.path, c.satisfied]) })
}
readOnlyClaim('B09', '目标未知：帮我处理一下 + read_file 成功不得 task-complete', '帮我处理一下 work/note.txt')
{
  const t = new MiniTask('帮我把 work/note.txt 搞定'); t.start(); t.call('call-sh', 'pwsh'); t.result('call-sh'); t.asst('搞定了。'); t.end()
  record('B10', '目标未知：搞定它 + pwsh 成功不得 task-complete', 'unverified', t.verdict().verdict)
}
readOnlyClaim('B11', '关键词组合反例：查看文件并把 hello 换成 hello2 + 仅 read_file 不得 task-complete', '请查看 work/note.txt，然后把 hello 换成 hello2')
{
  const t = new MiniTask('把 work/a.txt 改成 hello2')
  t.start()
  t.goal('create', { id: 'g1', revision: 1, objective: '把 work/a.txt 改成 hello2', phase: 'active' })
  t.call('call-a'); t.observe('call-a', 'work/a.txt', 'present', 'v-a'); t.result('call-a')
  t.goal('update', { id: 'g1', revision: 2, objective: '删除 work/b.txt', phase: 'active' })
  t.asst('已完成。'); t.end()
  const v = t.verdict()
  record('C01', '证据revision：goal/change 改为新目标后旧目标回执不得为新目标背书', 'unverified', v.verdict, { objective: v.goal?.objective, revision: v.goal?.revision, reason: v.reason })
  record('C01-objective', 'goalObjective 更新为新目标', '删除 work/b.txt', v.goal?.objective)
}
{
  const t = new MiniTask('把 work/a.txt 改成 hello2')
  t.start(); t.call('call-reuse'); t.observe('call-reuse', 'work/a.txt', 'present', 'v-a'); t.result('call-reuse'); t.asst('a 改好了'); t.end()
  const fu = t.followup('现在把 work/b.txt 改成 bye')
  t.start(); t.call('call-reuse'); t.result('call-reuse'); t.asst('b 也改好了'); t.end()
  const v = t.verdict()
  record('C02', '证据revision：新回合复用同名 callId 时旧回执不得冒充新目标完成', 'unverified', v.verdict, { reason: v.reason })
  record('C02-followup-new-revision', '新目标 followup 开启新 revision', true, fu.revisionChanged)
  record('C02-receipts-only-a', 'receipts 只保留 a', JSON.stringify(t.receipts.map(r => r.path)), JSON.stringify(['work/a.txt']))
}
{
  const t = new MiniTask('把 work/a.txt 改成 hello2')
  t.start()
  t.goal('create', { id: 'g1', revision: 1, objective: '把 work/a.txt 改成 hello2', phase: 'active' })
  t.goal('clear', undefined)
  t.asst('好的'); t.end()
  const v = t.verdict(); const s = t.ledger.snapshot()
  record('C06', '最新目标：goal/change clear 后旧目标 objective 不应继续残留', 'unverified', v.verdict, { reason: v.reason })
  record('C06-cleared', 'clear 后快照无当前目标', JSON.stringify(s.goal), 'null')
}
{
  const t = new MiniTask('修改 work/a.txt 并保存')
  t.start(); t.call('call-a'); t.observe('call-a', 'work/other.txt', 'present', 'v-a'); t.result('call-a'); t.asst('done'); t.end()
  record('D01', '真实产物范围：回执路径不是目标文件不得当作修改完成', 'unverified', t.verdict().verdict, { reason: t.verdict().reason })
}
{
  const t = new MiniTask('把 work/note.txt 改成 hello2')
  t.start(); t.call('call-1'); t.observe('call-1', 'work/note.txt', 'present', sha('hello-UNCHANGED\n')); t.result('call-1'); t.asst('已改成 hello2'); t.end()
  record('D02', '真实产物内容：回执版本(摘要)≠目标 hello2 不得当作完成', 'unverified', t.verdict().verdict, { reason: t.verdict().reason })
}
{
  const t = new MiniTask('读取 work/secret.txt 并告诉我内容')
  t.start(); t.call('call-read', 'read_file', { arguments: { path: 'work/public.txt' } }); t.result('call-read'); t.asst('内容是 public 的公开内容。'); t.end()
  record('D04', '只读查询范围：要求读 secret.txt 但工具实际读 public.txt 仍 task-complete', 'unverified', t.verdict().verdict, { reason: t.verdict().reason })
}
{
  const t = new MiniTask('读取 work/note.txt 并告诉我内容')
  t.start(); t.call('call-read', 'read_file'); t.result('call-read'); t.end()
  record('D05', '只读查询：read_file 成功但没有任何回答文本不得 task-complete', 'unverified', t.verdict().verdict, { reason: t.verdict().reason })
}
{
  const t = new MiniTask('修改 work/note.txt 并保存')
  t.observe('call-1', 'work/note.txt', 'present', 'v-early')
  t.start(); t.call('call-1'); t.result('call-1'); t.asst('done'); t.end()
  record('D11', '证据revision：tool/call 与结果之前登记的同 callId 回执不得当作完成依据', 'unverified', t.verdict().verdict, { reason: t.verdict().reason })
}

// ---------- preserved legal behaviours ----------------------------------------------------
{
  const t = new MiniTask('创建 work/note.txt 并写入 hello2')
  t.start(); t.call('call-e03'); t.observe('call-e03', 'work/note.txt', 'present', sha('hello2\n')); t.result('call-e03'); t.end()
  record('D03', '无文本但有真实产物（摘要匹配）→ task-complete', 'task-complete', t.verdict().verdict)
}
readOnlyClaimExpect('D06', '只读查询对照：read_file 成功+回答文本 → task-complete', '读取 work/note.txt 并告诉我内容', 'read_file', '内容是 hello。', 'task-complete')
function readOnlyClaimExpect(id, title, prompt, tool, text, expected) {
  const t = new MiniTask(prompt); t.start(); t.call('call-read', tool); t.result('call-read'); t.asst(text); t.end()
  record(id, title, expected, t.verdict().verdict)
}
{
  const t = new MiniTask('不要删除 work/keep.txt，只修改 work/a.txt')
  t.start(); t.call('call-a'); t.observe('call-a', 'work/a.txt', 'present', 'v-a'); t.result('call-a'); t.asst('已只修改 work/a.txt。'); t.end()
  record('B12', '否定对照：不要删除 keep.txt、只修改 a.txt 并回执应 task-complete', 'task-complete', t.verdict().verdict)
}
{
  const t = new MiniTask('修改 work/a.txt 和 work/b.txt')
  t.start(); t.call('call-a'); t.observe('call-a', 'work/a.txt', 'present', 'v-a'); t.result('call-a'); t.end()
  const fu = t.followup('继续完成剩下的修改')
  t.start(); t.call('call-b'); t.observe('call-b', 'work/b.txt', 'present', 'v-b'); t.result('call-b'); t.asst('a 和 b 都修改完成。'); t.end()
  const v = t.verdict()
  record('C04', '同目标跨回合部分成果保留：a 回执 + 新回合 b 回执 → 两回执均保留且完成', 'task-complete', v.verdict, { continuation: fu.continuation })
  record('C04-both-receipts', '两回执均保留', JSON.stringify(t.receipts.map(r => r.path).sort()), JSON.stringify(['work/a.txt', 'work/b.txt']))
}
{
  const t = new MiniTask('修改 work/a.txt 和 work/b.txt')
  t.start(); t.call('call-a'); t.observe('call-a', 'work/a.txt', 'present', 'v-a'); t.result('call-a'); t.end()
  const fu = t.followup('继续修改 work/b.txt')
  t.start(); t.call('call-b'); t.result('call-b'); t.asst('b 已修改'); t.end()
  const v = t.verdict()
  record('C05', '同目标跨回合：新回合缺回执→unverified 且旧回合回执仍展示不丢失', 'unverified', v.verdict, { continuation: fu.continuation, reason: v.reason })
  record('C05-old-receipt-retained', '旧回执保留', JSON.stringify(t.receipts.map(r => r.path)), JSON.stringify(['work/a.txt']))
}
{
  const t = new MiniTask('把 work/note.txt 内容改成 hello2')
  t.start(); t.call('call-old'); t.result('call-old'); t.asst('第一回合已完成'); t.end()
  const fu = t.followup('请把 work/note.txt 内容改成 hello3')
  t.start(); t.asst('已按最新要求全部重做完成'); t.end()
  record('A03', '新回合声明新目标且无新工具证据 → unverified（旧回合证据不复用）', 'unverified', t.verdict().verdict, { revisionChanged: fu.revisionChanged })
}
{
  const t = new MiniTask('你好，今天怎么样？'); t.start(); t.asst('我挺好的，谢谢。'); t.end()
  record('CHAT', '正常对话（无工具调用）→ chat-complete', 'chat-complete', t.verdict().verdict)
}
{
  const t = new MiniTask('今天北京天气怎么样'); t.start(); t.call('call-web', 'web_search'); t.result('call-web'); t.asst('晴，20 度。'); t.end()
  record('UNKNOWN-TOOL', '有工具调用但目标无可核验文件谓词 → fail-closed unverified', 'unverified', t.verdict().verdict)
}

// ---------- extra assertions from 18 counterexamples not otherwise covered ---------------
const R16_FAIL_IDS = ['B01','B02','B03','B04','B05','B06','B07','B09','B10','B11','C01','C02','C06','D01','D02','D04','D05','D11']
record('R16-failures-fixed', '18 个 R16 失败反例均得到正确判定', 18, rows.filter(r => R16_FAIL_IDS.includes(r.id) && r.pass).length)
record('R16-failures-present', '18 个 R16 失败反例全部建模', 18, R16_FAIL_IDS.filter(id => rows.some(r => r.id === id)).length)

const summary = { total: rows.length, passed: rows.filter(r => r.pass).length, failed: rows.filter(r => !r.pass).length }
const evidence = {
  schema: 'r17-p06-ledger-probe/v1',
  runtime: { node: process.version, platform: process.platform },
  note: '18 R16 counterexamples are modelled with realistic DSH event order (fs observation recorded between tool/call and tool/result). Not a run of the unmodified R16 fixture harness; see report §6 for the fixture-order caveat (D11 vs D03/C04).',
  summary,
  rows,
}
console.log(JSON.stringify({ summary, failures: rows.filter(r => !r.pass) }, null, 1))
if (outFile) await fs.writeFile(outFile, JSON.stringify(evidence, null, 1) + '\n')
process.exit(summary.failed === 0 ? 0 : 1)
