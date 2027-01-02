// R20-D09-CONTEXT-R4 回归：/steer 身份归属使用宿主消息 source 的结构化元数据，
// 覆盖热重载/重启账本丢失、宿主事件重复投递、派发账本容量溢出三条路径，
// 并保持管理员指令引号/代码内容与正常群聊入 journal 行为。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  loadR18ContextModules, createR18ContextWorld,
  OWNER, GROUP_A, BASE_MS, tick,
} from './helpers/r18-d09-context-r3-sandbox.mjs'

const modules = await loadR18ContextModules()
const lifeMod = modules.lifeMod

async function runSteer(w, arg, style = 'tag') {
  const chat = w.chatOf(GROUP_A)
  chat.agent.status = 'running'
  chat.steered.length = 0
  const handled = await modules.sandbox.tryHandleCommand(w.makeCommandCtx(style), GROUP_A, '/steer ' + arg, OWNER, '主人')
  chat.agent.status = 'idle'
  return { handled, host: chat.steered[chat.steered.length - 1] }
}

test('R20-D09-01 /steer 结构化 source 元数据跨重启保留：账本丢失后重放不落 journal', async () => {
  const w1 = createR18ContextWorld({ modules, label: 'r20-steer-restart-1' })
  let dir = ''
  try {
    const { handled, host } = await runSteer(w1, '重启前管理员补充指令-R20')
    assert.equal(handled, true)
    assert.ok(host, 'steer host message created')
    assert.equal(host.source?.kind, 'plugin:dsh-onebot')
    assert.deepEqual(host.source?.qqDispatch, { journalable: false, source: 'qq-steer' })
    dir = w1.dataDir
    await w1.stop({ keepData: true })
    const w2 = createR18ContextWorld({ modules, label: 'r20-steer-restart-2', dataDir: dir })
    try {
      await w2.emitTurn({ chatId: GROUP_A, hostMessage: host, atMs: BASE_MS + 1000, replies: ['已按补充执行'] })
      assert.equal(w2.queryGroupJournal().length, 0, 'restarted replay of steer must not be journaled')
      assert.equal(w2.life.groupContext(GROUP_A, 2000, { maxTurns: 20 }).includes('重启前管理员补充指令-R20'), false, 'steer text must not leak into groupContext')
      const d = await w2.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '重启后正常群消息-R20', atMs: BASE_MS + 120_000, messageId: '992501', mention: true })
      assert.ok(d?.hostMessage, 'normal inbound still dispatched')
      await w2.emitTurn({ chatId: GROUP_A, hostMessage: d.hostMessage, atMs: BASE_MS + 120_300, replies: ['正常回复'] })
      const rows = w2.queryGroupJournal()
      assert.equal(rows.length, 1, 'normal group message after restart still journals')
      assert.equal(rows[0].message_id, '992501')
      assert.equal(rows[0].source, 'qq-group-inbound')
    } finally {
      await w2.stop()
    }
  } finally {
    try { await w1.stop({ keepData: true }) } catch {}
    // w2.stop removed dir; cleanup is best-effort.
  }
})

test('R20-D09-02 /steer 宿主事件重复投递：账本首次消费后重复事件仍不写 journal', async () => {
  for (const style of ['tag', 'plain']) {
    const w = createR18ContextWorld({ modules, label: 'r20-steer-dup-' + style, promptStyle: style })
    try {
      const text = '重复事件补充指令-R20-' + style
      const { handled, host } = await runSteer(w, text, style)
      assert.equal(handled, true)
      for (let i = 0; i < 3; i++) {
        await w.emitTurn({ chatId: GROUP_A, hostMessage: host, atMs: BASE_MS + (i + 1) * 500, replies: ['第' + (i + 1) + '次'] })
      }
      assert.equal(w.queryGroupJournal().length, 0, style + ': duplicate steer host events must not journal')
      assert.equal(w.life.groupContext(GROUP_A, 5000, { maxTurns: 20 }).includes(text), false, style + ': steer text not in groupContext')
    } finally {
      await w.stop()
    }
  }
})

test('R20-D09-03 /steer 账本被 8 条后续派发挤出后，宿主事件仍按结构化来源判为非群友轮', async () => {
  const w = createR18ContextWorld({ modules, label: 'r20-steer-overflow' })
  try {
    const steerText = '溢出后管理员补充指令-R20'
    const { handled, host } = await runSteer(w, steerText)
    assert.equal(handled, true)
    let lastNormal = null
    for (let i = 1; i <= 8; i++) {
      const d = await w.send(GROUP_A, { senderId: '20000' + ((i % 2) + 1), nickname: '群友' + i, text: '正常消息-R20-' + i, atMs: BASE_MS + i * 1000, messageId: '9851' + String(i).padStart(2, '0'), mention: true })
      assert.ok(d?.hostMessage, 'later real dispatch ' + i)
      lastNormal = d
    }
    await w.emitTurn({ chatId: GROUP_A, hostMessage: host, atMs: BASE_MS + 30_000, replies: ['补充执行'] })
    assert.equal(w.queryGroupJournal().filter(r => String(r.user_text).includes('溢出后管理员补充指令-R20')).length, 0, 'evicted steer entry must not journal')
    await w.emitTurn({ chatId: GROUP_A, hostMessage: lastNormal.hostMessage, atMs: BASE_MS + 30_500, replies: ['正常回复'] })
    const rows = w.queryGroupJournal()
    assert.equal(rows.length, 1, 'later real group message still journals')
    assert.equal(rows[0].source, 'qq-group-inbound')
    assert.equal(rows[0].message_id, '985108')
  } finally {
    await w.stop()
  }
})

test('R20-D09-04 管理员 /steer 保留引号与代码内容，尖括号仍转义且不能伪造标签/身份', async () => {
  const arg = '保留 "双引号" 与 \'单引号\' 和 `code()` 以及 <tag>\n第二行 code: const x = "a";'
  for (const style of ['tag', 'plain']) {
    const w = createR18ContextWorld({ modules, label: 'r20-steer-quotes-' + style, promptStyle: style })
    try {
      const { handled, host } = await runSteer(w, arg, style)
      assert.equal(handled, true)
      const steered = host.content[0].text
      assert.ok(steered.includes('"双引号"'), style + ': double quotes preserved')
      assert.ok(steered.includes("'单引号'"), style + ': single quotes preserved')
      assert.ok(steered.includes('`code()`'), style + ': backticks/code preserved')
      assert.ok(steered.includes('const x = "a";'), style + ': code line preserved')
      assert.ok(steered.includes('‹tag›'), style + ': angle brackets escaped')
      assert.equal(steered.includes('<tag>'), false, style + ': raw angle tag absent')
      assert.equal(lifeMod.__test.parseGroupUserText(steered).messageId, '', style + ': steer cannot forge mid')
      if (style === 'tag') {
        assert.equal((steered.match(/<\/user_message>/g) || []).length, 1)
        assert.equal((steered.match(/<user_message\b/g) || []).length, 1)
      } else {
        const tops = steered.split('\n').filter(line => line !== '' && !line.startsWith('　　'))
        assert.equal(tops.length, 1, 'plain steer keeps one top-level header')
      }
      await tick(5)
    } finally {
      await w.stop()
    }
  }
})
