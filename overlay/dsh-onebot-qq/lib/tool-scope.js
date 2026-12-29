const SEND_TIER_TOOLS = new Set([
  'qq_send_text',
  'qq_send_segments',
  'qq_send_image',
])
const MEMBER_ALL_TOOLS = new Set([
  ...SEND_TIER_TOOLS,
  'qq_send_voice',
  'qq_send_video',
  'qq_send_file',
  'qq_group_history',
])
const ADMIN_ONLY_TOOLS = new Set([
  'qq_send_forward',
  'qq_napcat_api',
])
const MEMBER_SEND_TOOLS = new Set([
  ...SEND_TIER_TOOLS,
  'qq_send_voice',
  'qq_send_video',
  'qq_send_file',
])

function denied(reason) {
  return { ok: false, reason }
}

/**
 * Member tools are confined to the conversation that supplied the current turn.
 * Admin-only account APIs and cross-context forwarding never become member tools,
 * even when memberTools is configured as "all".
 */
export function authorizeToolInvocation({ tier, toolName, args, currentChatId } = {}) {
  if (tier === 'admin') return { ok: true }
  if (tier === 'none') return denied('当前会话没有 QQ 工具权限')
  if (ADMIN_ONLY_TOOLS.has(toolName)) return denied('该工具仅管理员可用')
  if (tier === 'send' && !SEND_TIER_TOOLS.has(toolName)) {
    return denied('当前会话仅允许在本会话发送文本、分段消息或图片')
  }
  if (tier === 'member-all' && !MEMBER_ALL_TOOLS.has(toolName)) {
    return denied('该工具不在普通成员的安全工具范围内')
  }
  if (tier !== 'send' && tier !== 'member-all') return denied('当前会话没有 QQ 工具权限')
  if (typeof currentChatId !== 'string' || currentChatId === '') {
    return denied('无法确认当前 QQ 会话，已拒绝工具调用')
  }

  if (MEMBER_SEND_TOOLS.has(toolName)) {
    const requested = args?.chat_id
    if (requested !== undefined && requested !== null) {
      if (typeof requested !== 'string') return denied('普通成员不能指定其他 QQ 会话')
      if (requested !== '' && requested !== currentChatId) {
        return denied('普通成员只能向发起当前回合的 QQ 会话发送内容')
      }
    }
    return { ok: true }
  }

  if (toolName === 'qq_group_history') {
    const match = /^group:([1-9]\d{4,15})$/.exec(currentChatId)
    if (!match) return denied('普通成员只能读取当前群聊的历史记录')
    const requestedChatId = args?.chat_id
    if (requestedChatId !== undefined && requestedChatId !== null &&
        (typeof requestedChatId !== 'string' || requestedChatId !== currentChatId)) {
      return denied('普通成员只能读取当前群聊的历史记录')
    }
    return { ok: true }
  }

  return denied('该工具不在普通成员的安全工具范围内')
}

export const memberToolNames = Object.freeze({
  send: Object.freeze([...SEND_TIER_TOOLS]),
  all: Object.freeze([...MEMBER_ALL_TOOLS]),
  adminOnly: Object.freeze([...ADMIN_ONLY_TOOLS]),
})
