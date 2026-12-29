/**
 * Pure local authority resolution for QQ and explicitly registered host sessions.
 * A missing QQ mapping is never treated as proof that a caller is trusted.
 */
export function resolveSessionAuthority({
  sessionId,
  chatId,
  chat,
  currentAdmin = false,
  trustedHost = false,
} = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return 'none'
  if (chatId === undefined) return trustedHost === true ? 'admin' : 'none'
  if (!chat || chat.sessionId !== sessionId) return 'none'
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
