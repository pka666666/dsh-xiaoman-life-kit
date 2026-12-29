// 最终版「要不要先回一句」回归（0.3.0）：
// 固定/模型预告回执 → ack-fix 8 秒看门狗（已撤回）→ model-decided-ack/qq_send_text 先行 →
// 最终由主人私聊「流式首泡」接管（插件自动把最先完整可见段先发，尾段对齐；没有可见文字不伪造回执）。
// 本文件只做离线静态断言 + 真实 buildPlatformPrompt 纯函数（在临时目录用桩依赖导入 overlay 源码）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ONE = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')
const read = rel => fs.readFileSync(path.join(ONE, rel), 'utf8')

/** overlay 的 prompt.js 只依赖 node:fs、同目录 prompt-paths.js 与 errors.js；给 errors 桩后即可直接导入真实源码。 */
async function loadPrompt() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-kit-prompt-'))
  try {
    fs.copyFileSync(path.join(ONE, 'prompt.js'), path.join(dir, 'prompt.js'))
    fs.copyFileSync(path.join(ONE, 'prompt-paths.js'), path.join(dir, 'prompt-paths.js'))
    fs.writeFileSync(path.join(dir, 'errors.js'), 'export const describeError = e => String(e?.message ?? e)\n')
    return await import(pathToFileURL(path.join(dir, 'prompt.js')).href)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
const prompt = await loadPrompt()

test('平台提示最终文案：主人私聊走自动流式首泡，不再让模型用 qq_send_text 单独预告', () => {
  const owner = prompt.buildPlatformPrompt(false, '', '', 'none', 'tag', true)
  assert.match(owner, /回复先发机制/)
  assert.match(owner, /自动把最先完整的可见一段先发到 QQ/)
  assert.match(owner, /不用为了先回一句而额外调用 qq_send_text/)
  assert.match(owner, /没有可见文字.*不会伪造回执/)
  assert.match(owner, /固定套话/)
  assert.ok(!/可以先用 qq_send_text 单独发一句自然的话/.test(owner), '旧的「模型自行预告」引导应已被流式首泡替代')
  assert.ok(!/工具调用放在同一轮输出/.test(owner), '主人私聊不应再要求做不到的「正文+工具调用同轮输出」')
  assert.ok(!/收到，我去弄/.test(owner), 'ack-fix 的写死短句不得残留在平台提示')
})

test('群聊/非主人私聊保持原文案，不扩大流式首泡或预告引导范围', () => {
  const other = prompt.buildPlatformPrompt(true, '', '', 'none', 'tag')
  assert.match(other, /工具调用放在同一轮输出/)
  assert.ok(!/先用 qq_send_text/.test(other))
  assert.ok(!/不用为了先回一句而额外调用 qq_send_text/.test(other))
})

test('工具描述与 bridge 接线：qq_send_text 仅作额外单独发送，bridge 订阅宿主真实流式事件', () => {
  const toolsSrc = read('tools.js')
  assert.match(toolsSrc, /普通回复会自动流式先发首段，不要仅为了预告长任务而重复调用它/)
  assert.ok(!/适合需要先单独说一句再继续做别的事/.test(toolsSrc), '旧预告引导应从工具描述移除')

  const bridge = read('bridge.js')
  assert.match(bridge, /import \{ StreamFirstReply \} from '\.\/stream-first-reply\.js'/)
  assert.match(bridge, /new StreamFirstReply\(\{/)
  assert.match(bridge, /isOwnerPrivate: chatId => this\._isOwnerLifePrivateChat\(chatId\)/)
  assert.match(bridge, /enabled: cfg\.streamFirstReplyEnabled === true, maxFirstBubbleChars: cfg\.streamFirstReplyMaxChars/)
  assert.match(bridge, /sessionEvents\.on\('agent\/assistant-stream', \(payload\) => this\.streamReply\?\.onAssistantStream\(payload\)\)/)
  assert.match(bridge, /this\.streamReply\?\.arm\(\{[\s\S]{0,260}sourceMessageId: options\.message\.messageId/)
  assert.match(bridge, /if \(!isBystander && options\?\.message !== undefined\) \{[\s\S]{0,200}this\.streamReply\?\.arm/)
  assert.match(bridge, /this\._isOwnerLifePrivateChat\(chatId\)\);/)
  assert.match(bridge, /this\.streamReply\?\.noteIncoming\(\{ chatId: buildChatId\('private', uid\), userId: uid, messageId: String\(event\.message_id\) \}\)/)
  assert.match(bridge, /this\.streamReply\?\.noteRecall\(event\)/)
  assert.match(bridge, /this\.streamReply\?\.onTurnStart\(chatId, session\.id, event\)/)
  assert.match(bridge, /this\.streamReply\??\.onAssistantMessage\(chatId, event\.data\.message, event\.data\)/)
  assert.match(bridge, /this\.streamReply\?\.onTurnEnd\(chatId, session\.id, event, event\.data\.turn\) === true/)
})

test('旧的固定回执、评估、兜底句、8 秒看门狗与 fast-ack 残留全部不存在', () => {
  const bridge = read('bridge.js')
  assert.ok(!/assessTaskReceipt|TASK_RECEIPT_FALLBACK_TEXT|TASK_RECEIPT_WATCHDOG_MS|sendTaskReceiptFallback|armReceiptWatchdog|clearReceiptWatchdog|pendingReceiptStates|activeReceipt|receiptTimers/.test(bridge), 'bridge 不应再有固定回执评估/兜底/看门狗')
  assert.ok(!/TASK_RECEIPT_FALLBACK|generateTaskReceipt|sendTaskReceipt/.test(bridge), '0.2.1 的固定轻量模型回执已被移除')
  assert.ok(!/fastAck|FastAckTracker|sendFastAck|fast-ack\.js/.test(bridge), 'bridge 不应有 ack-fix 的确定性看门狗接线')
  assert.ok(!/收到，我去弄/.test(bridge), 'ack-fix 写死短句不得残留')

  const index = read('index.js')
  assert.ok(!/assessTaskReceipt|generateTaskReceipt|sendTaskReceipt/.test(index), 'index 不应再有独立回执评估/生成调用')
  assert.ok(!/fastAckEnabled|fastAckDelayMs|fastAckText/.test(index), 'index 不应有 ack-fix 的看门狗配置')
  // taskReceiptEnabled 只保留为 schema 里的废弃兼容键：默认 false、不传 bridge、不参与任何逻辑。
  assert.match(index, /taskReceiptEnabled: z\.boolean\(\)\.default\(false\)/)
  assert.match(index, /已废弃（仅兼容旧配置，不再生效）/)
  assert.ok(!/taskReceiptEnabled: config\.taskReceiptEnabled/.test(index), '废弃键不得再透传给 bridge')
  assert.ok(!/generateTaskReceipt: input =>/.test(index))
  assert.ok(!/maxTokens:\s*128/.test(index), '旧回执模型的 128 token 调用不应残留')
  assert.ok(!/abort\.abort\(\),\s*6000/.test(index), '旧回执的 6 秒 AbortController 不应残留')

  assert.equal(fs.existsSync(path.join(ONE, 'fast-ack.js')), false, 'overlay 不应残留 ack-fix 的 fast-ack.js')
  const promptSrc = read('prompt.js')
  assert.ok(!/长一点的事怎么回|收到，我去弄/.test(promptSrc), '平台提示不应有 ack-fix 写死的短句/硬规则')

  const client = read('client.js')
  assert.ok(!/taskReceiptEnabled|fastAck/.test(client), '设置页不应再显示旧的固定/看门狗回执开关')
  const settings = read('settings-remote.js')
  assert.ok(!/taskReceiptEnabled|fastAck/.test(settings), '远端设置 schema 不应再暴露废弃回执开关')
})

test('schema 默认值与 final 架构一致：流式首泡开、/task 开、回查开、退避有界；interim 保留但不再被插件补固定句', () => {
  const index = read('index.js')
  assert.match(index, /interimMessages: z\.boolean\(\)\.default\((?:true|SCHEMA_DEFAULTS\.interimMessages)\)/)
  assert.match(index, /streamFirstReplyEnabled: z\.boolean\(\)\.default\(true\)/)
  assert.match(index, /streamFirstReplyMaxChars: z\.number\(\)\.min\(40\)\.max\(1000\)\.default\(360\)/)
  assert.match(index, /asyncTasksEnabled: z\.boolean\(\)\.default\(true\)/)
  assert.match(index, /asyncTasksMaxConcurrent: z\.number\(\)\.min\(1\)\.max\(8\)\.default\(2\)/)
  assert.match(index, /asyncTasksMaxQueued: z\.number\(\)\.min\(0\)\.max\(50\)\.default\(8\)/)
  assert.match(index, /asyncTasksTimeoutMs: z\.number\(\)\.min\(1000\)\.max\(86400000\)\.default\(1800000\)/)
  assert.match(index, /asyncTasksMaxPromptChars: z\.number\(\)\.min\(16\)\.max\(20000\)\.default\(8000\)/)
  assert.match(index, /asyncTasksMaxResultChars: z\.number\(\)\.min\(100\)\.max\(10000\)\.default\(3500\)/)
  assert.match(index, /groupSendRecoveryEnabled: z\.boolean\(\)\.default\(true\)/)
  assert.match(index, /groupSendRecoveryDelaysMs: z\.array\(z\.number\(\)\)\.default\(\[250, 650\]\)/)
  assert.match(index, /groupSendRecoveryHistoryCount: z\.number\(\)\.min\(4\)\.max\(30\)\.default\(12\)/)
  assert.match(index, /groupSendRecoveryProbeTimeoutMs: z\.number\(\)\.min\(500\)\.max\(15000\)\.default\(4000\)/)
  assert.match(index, /groupBackoffDefaultMs: z\.number\(\)\.min\(1000\)\.max\(86400000\)\.default\(300000\)/)
  assert.match(index, /groupSendErrorBackoffMs: z\.number\(\)\.min\(1000\)\.max\(86400000\)\.default\(60000\)/)
  assert.match(index, /groupBackoffMaxMs: z\.number\(\)\.min\(1000\)\.max\(86400000\)\.default\(86400000\)/)
  for (const key of ['streamFirstReplyEnabled', 'asyncTasksEnabled', 'groupSendRecoveryEnabled', 'groupBackoffDefaultMs', 'groupSendErrorBackoffMs', 'groupBackoffMaxMs']) {
    assert.ok(index.includes(key + ': config.' + key), 'index 应将 ' + key + ' 透传给 bridge')
  }
  assert.ok(!/default\(true\)[^\n]*\n[^\n]*taskReceipt/.test(index), '废弃 taskReceiptEnabled 不默认开启')
})
