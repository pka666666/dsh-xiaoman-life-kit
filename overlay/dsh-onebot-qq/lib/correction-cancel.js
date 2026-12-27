// 主人显式纠正/撤回口令：取消正在生成的回合（借鉴"纠正即取消"的交互语义，独立实现）。
//
// 边界：
// - 只对管理员（policy.adminUsers）生效，普通群成员不能借此打断主人的回合；
// - 只认纯文本、短句、整句就是纠正口令（长度上限 24 个字符），带媒体/引用/合并转发的消息不拦；
// - 只取消真正处于 running 的回合；没有运行中的回合时返回 false，让消息照常进入正常流程；
// - 取消动作复用 /stop 的同一组收尾：agent.cancel({ kind: 'user' })、清 loop 残料、清 pendingTurnRoles 角色位、
//   stopDeferredTracking、放弃未答的 foreground 问题。已提交进宿主队列的消息无法从桥接层逐条撤回，这里只清桥接自己的账。

export const EXPLICIT_CORRECTION_RE = /^(?:不对|等等|等一下|慢着|先别回|别回|先别回复|不要回|撤回|当我没说|算了不用了|算了别回了|我说错了|我说错了别回|刚才(?:那个|那句|说的)(?:不算|发错了|搞错了|说错了|作废))[，,！!。.…~\s]*$/
export const EXPLICIT_CORRECTION_MAX_CHARS = 24

export function isExplicitCorrectionCancelText(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!s || [...s].length > EXPLICIT_CORRECTION_MAX_CHARS) return false
  if (s.startsWith('/')) return false
  return EXPLICIT_CORRECTION_RE.test(s)
}

/** 从 OneBot v11 消息事件里取纯文本；带任何非文本段（图片/表情/回复等）一律返回空串。 */
export function extractPlainTextFromEvent(event) {
  if (!event || event.post_type !== 'message') return ''
  const message = event.message
  if (Array.isArray(message)) {
    let text = ''
    for (const seg of message) {
      if (!seg || seg.type !== 'text') return ''
      text += String(seg.data?.text ?? '')
    }
    return text.trim()
  }
  if (typeof message === 'string') return message.replace(/\[CQ:[^\]]*\]/g, '').trim()
  if (typeof event.raw_message === 'string') return event.raw_message.replace(/\[CQ:[^\]]*\]/g, '').trim()
  return ''
}

/**
 * 判断事件是否命中并执行取消。返回 true 表示已消费该事件（不再进模型/命令路由）。
 * @param {object} input
 * @param {object} input.event OneBot v11 事件
 * @param {string|number} input.selfId 机器人 QQ（避免把自己的话当纠正）
 * @param {string[]} input.adminUsers 管理员 QQ 列表
 * @param {Map<string, any>} input.chats ChatBridge.chats
 * @param {(chatId:string)=>string} input.buildChatId OneBot chat id 构造器（private:/group:）
 * @param {(chatId:string)=>void} [input.stopDeferredTracking]
 * @param {(chatId:string)=>void} [input.abandonForegroundWaits]
 * @param {(level:string, message:string)=>void} [input.log]
 */
export function applyExplicitCorrectionCancel({ event, selfId = '', adminUsers = [], chats, buildChatId, stopDeferredTracking, abandonForegroundWaits, log = () => {} } = {}) {
  if (!event || event.post_type !== 'message') return false
  const kind = event.message_type === 'group' ? 'group' : event.message_type === 'private' ? 'private' : ''
  if (!kind) return false
  const senderId = String(event.user_id ?? event.sender?.user_id ?? '')
  if (!senderId || (selfId && senderId === String(selfId))) return false
  const admins = (Array.isArray(adminUsers) ? adminUsers : []).map(String)
  if (!admins.includes(senderId)) return false
  const text = extractPlainTextFromEvent(event)
  if (!isExplicitCorrectionCancelText(text)) return false
  const target = kind === 'group' ? event.group_id : event.user_id
  if (target === undefined || target === null || target === '') return false
  const chatId = buildChatId(kind, String(target))
  const chat = chats?.get?.(chatId)
  if (!chat || !chat.agent || chat.agent.status !== 'running') return false
  try { chat.agent.cancel({ kind: 'user' }) }
  catch (error) { log('warn', '纠正取消失败: ' + String(error?.message || error).slice(0, 120)); return false }
  // 与 /stop 对齐：丢弃延迟补发的循环残料与排队角色位。
  chat.loopPending = null
  if (Array.isArray(chat.loopBuffer)) chat.loopBuffer.length = 0
  if (Array.isArray(chat.pendingTurnRoles)) chat.pendingTurnRoles.length = 0
  try { stopDeferredTracking?.(chatId) } catch { /* ignore */ }
  try { abandonForegroundWaits?.(chatId) } catch { /* ignore */ }
  log('info', '主人显式纠正/撤回，已取消在途回合: ' + chatId)
  return true
}
