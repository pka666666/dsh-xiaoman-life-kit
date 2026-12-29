/**
 * Pure local authority resolution for QQ and explicitly registered host sessions.
 * A missing QQ mapping is never treated as proof that a caller is trusted.
 */
/** Canonical QQ user identity; reject coercible objects and unsafe JS numbers. */
export function normalizeQqUserId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const id = String(value)
  return /^[1-9]\d{5,15}$/.test(id) ? id : null
}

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
  const rawId = senderId === undefined ? (kind === 'private' ? target : null) : senderId
  const userId = normalizeQqUserId(rawId)
  // A supplied malformed identity is not the same as a synthetic group turn
  // with no sender. Preserve that distinction even after replacing the ID.
  const malformed = senderId !== undefined && (userId === null ||
    (kind === 'private' && userId !== target))
  chat.pendingTurnUserIds.push(userId)
  chat.pendingTurnRoles.push(malformed ? 'none' : role)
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
  if (chat.activeTurnRole === 'none') return 'none'
  const initiatorId = chat.activeTurnUserId
  if (initiatorId !== undefined && initiatorId !== null) {
    const id = normalizeQqUserId(initiatorId)
    if (id === null || (chatId.startsWith('private:') && chatId !== 'private:' + id)) return 'none'
  }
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

/**
 * Diagnostics are a positive projection, not a copy with guessed secret keys.
 * No user-controlled free text, object keys, path, identifier, or URL is retained.
 */
export function redactIdentityConfig(config) {
  const out = {}
  const configured = value => typeof value === 'string' && value !== '' && value !== '未配置' ? '已配置' : '未配置'
  for (const key of ['adminUsers', 'allowFrom', 'groupAllowFrom', 'napcatApiFileRoots', 'fileRefRoots']) {
    if (key in (config ?? {})) out[key] = Array.isArray(config[key]) && config[key].length > 0 ? ['[REDACTED]'] : []
  }
  for (const key of ['botQQ', 'selfId', 'lifeOwnerQQ', 'ownerQQ', 'ownerId', 'ownerUid', 'dmOwnerUid',
    'accessToken', 'consoleToken', 'apiToken', 'apiKey', 'apiSecret', 'clientSecret', 'password', 'passwd', 'token', 'secret',
    'mediaDir', 'workspacePath', 'groupWorkspacePath', 'url', 'host']) {
    if (key in (config ?? {})) out[key] = configured(config[key])
  }
  for (const key of ['requireMention', 'pokeEnabled', 'replyCountsAsMention', 'atAllCountsAsMention',
    'ignoreSelf', 'actionAuditEnabled', 'traceEnabled', 'recordInbound', 'inboxRedact', 'injectEnabled', 'injectDryRun']) {
    if (typeof config?.[key] === 'boolean') out[key] = config[key]
  }
  const enumFields = {
    mode: ['forward', 'reverse'],
    memberTools: ['none', 'send', 'all'],
    promptStyle: ['tag', 'plain'],
    logLevel: ['debug', 'info', 'warn', 'error'],
  }
  for (const [key, allowed] of Object.entries(enumFields)) {
    if (allowed.includes(config?.[key])) out[key] = config[key]
  }
  if (enumFields.memberTools.includes(config?.permissions?.memberTools)) {
    out.permissions = { memberTools: config.permissions.memberTools }
  }
  return out
}

const SEND_TIER_TOOLS = new Set([
  'qq_send_text',
  'qq_send_segments',
  'qq_send_image',
  'ask_user_question',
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
  if (tier === 'member-all' && !MEMBER_ALL_TOOLS.has(toolName) && toolName !== 'ask_user_question') {
    return denied('该工具不在普通成员的安全工具范围内')
  }
  if (tier === 'send' && toolName === 'ask_user_question') return { ok: true }
  if (tier !== 'send' && tier !== 'member-all') return denied('当前会话没有 QQ 工具权限')
  if (toolName === 'ask_user_question') return { ok: true }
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


/**
 * Create a monotonic DSH tools.guard callback for one QQ Agent scope.
 * The guard is deliberately broader than the qq_* wrappers: every native
 * DSH tool call made by a member QQ Agent is checked, and unknown tool names
 * fail closed. Identity and admin membership are re-resolved for every call.
 */
export function createQqToolExecutionGuard({ getTier, getChatId } = {}) {
  if (typeof getTier !== 'function' || typeof getChatId !== 'function') {
    throw new TypeError('QQ tool execution guard requires live identity resolvers')
  }
  return execution => {
    try {
      const sessionId = execution?.agent?.session?.id
      if (typeof sessionId !== 'string' || sessionId === '') {
        return '无法验证当前 QQ Agent 身份，已拒绝工具调用'
      }
      const tier = getTier(sessionId)
      const currentChatId = getChatId(sessionId)
      const authorization = authorizeToolInvocation({
        tier,
        toolName: execution?.name,
        args: execution?.arguments,
        currentChatId,
      })
      return authorization.ok ? undefined : authorization.reason
    }
    catch {
      return 'QQ 工具权限校验失败，已拒绝工具调用'
    }
  }
}
