/**
 * Pure local authority resolution for QQ and explicitly registered host sessions.
 * A missing QQ mapping is never treated as proof that a caller is trusted.
 */
/**
 * Keep the authenticated initiator ID aligned with the existing role FIFO.
 * Upstream /stop clears pendingTurnRoles; a subsequent enqueue drops orphan IDs.
 */
export function enqueueTurnIdentity(chat, chatId, role, senderId) {
  if (!Array.isArray(chat.pendingTurnRoles)) chat.pendingTurnRoles = []
  if (!Array.isArray(chat.pendingTurnUserIds)) chat.pendingTurnUserIds = []
  if (chat.pendingTurnRoles.length === 0) chat.pendingTurnUserIds.length = 0
  const split = typeof chatId === 'string' ? chatId.indexOf(':') : -1
  const kind = split > 0 ? chatId.slice(0, split) : 'private'
  const target = split > 0 ? chatId.slice(split + 1) : String(chatId ?? '')
  const rawId = senderId ?? (kind === 'private' ? target : null)
  const userId = typeof rawId === 'number' ? String(rawId)
    : typeof rawId === 'string' ? rawId : null
  chat.pendingTurnUserIds.push(userId)
  chat.pendingTurnRoles.push(role)
}

export function activateTurnIdentity(chat, hostRole) {
  const role = chat.pendingTurnRoles.shift()
  const userId = chat.pendingTurnUserIds?.shift() ?? null
  if (role !== undefined) {
    chat.activeTurnRole = role
    chat.activeTurnUserId = userId
  }
  else {
    if (chat.pendingTurnUserIds) chat.pendingTurnUserIds.length = 0
    chat.activeTurnRole = hostRole
    chat.activeTurnUserId = null
  }
  return { role: chat.activeTurnRole, userId: chat.activeTurnUserId }
}

export function resolveSessionAuthority({
  sessionId,
  chatId,
  chat,
  currentAdmin = false,
  trustedHost = false,
} = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return 'none'
  if (chatId === undefined) return trustedHost === true && currentAdmin === true ? 'admin' : 'none'
  if (!chat || chat.sessionId !== sessionId) return 'none'
  // Only canonical private/group QQ chat IDs are valid mapped contexts.
  // A group admin is trusted only when the plugin turn carries that sender's
  // authenticated QQ ID; host-originated group turns have no such identity.
  if (!/^private:[1-9]\d{5,15}$/.test(chatId) &&
      !/^group:[1-9]\d{4,15}$/.test(chatId)) return 'none'
  // Turn role is frozen at turn/start to prevent mid-turn privilege elevation.
  // Current admin membership is checked again so revocation takes effect immediately.
  if (chat.activeTurnRole === 'admin' && currentAdmin === true) return 'admin'
  return 'member'
}

export function resolveToolTier(authority, memberTools) {
  if (authority === 'admin') return 'admin'
  if (authority !== 'member') return 'none'
  if (memberTools === 'all') return 'member-all'
  if (memberTools === 'send') return 'send'
  return 'none'
}

/** Return only roots permitted by the resolved local authority. */
export function resolveMediaRootCandidates({ authority, tier, mediaDir, workspace } = {}) {
  const roots = []
  if (authority === 'admin') {
    if (typeof mediaDir === 'string' && mediaDir.trim() !== '') roots.push(mediaDir)
    if (typeof workspace === 'string' && workspace.trim() !== '') roots.push(workspace)
    return roots
  }
  if (tier === 'send' || tier === 'member-all') {
    if (typeof mediaDir === 'string' && mediaDir.trim() !== '') roots.push(mediaDir)
  }
  return roots
}

/** The Life private-memory owner is a separate identity, never adminUsers[0]. */
/** Match only the explicitly configured Life owner, not the wider admin list. */
export function isConfiguredLifeOwnerChat(chatId, ownerId) {
  if (typeof chatId !== 'string' || typeof ownerId !== 'string') return false
  const match = /^private:([1-9]\d{5,15})$/.exec(chatId)
  return Boolean(match && /^[1-9]\d{5,15}$/.test(ownerId) && match[1] === ownerId)
}

export function resolveLifeOwnerId(configuredOwner, adminUsers) {
  const owner = typeof configuredOwner === 'string' ? configuredOwner.trim() : ''
  if (!/^[1-9]\d{5,15}$/.test(owner)) return ''
  if (!Array.isArray(adminUsers) || !adminUsers.map(String).includes(owner)) return ''
  return owner
}

/** Remove private account identifiers and local paths before diagnostics export. */
export function redactIdentityConfig(config) {
  const out = { ...config }
  const redactList = value => Array.isArray(value) && value.length > 0 ? ['[REDACTED]'] : []
  const redactConfigured = value => typeof value === 'string' && value !== '' ? '已配置' : '未配置'
  for (const key of ['adminUsers', 'allowFrom', 'groupAllowFrom']) out[key] = redactList(config?.[key])
  for (const key of ['botQQ', 'selfId', 'lifeOwnerQQ', 'ownerQQ', 'ownerId', 'ownerUid', 'dmOwnerUid', 'accessToken', 'consoleToken', 'apiToken', 'apiKey', 'apiSecret', 'clientSecret', 'password', 'passwd', 'token', 'secret']) {
    if (key in out) out[key] = redactConfigured(config?.[key])
  }
  for (const key of ['mediaDir', 'workspacePath', 'groupWorkspacePath', 'url', 'host']) {
    if (key in out) out[key] = redactConfigured(config?.[key])
  }
  for (const key of ['napcatApiFileRoots', 'fileRefRoots']) {
    if (key in out) out[key] = redactList(config?.[key])
  }
  return out
}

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
