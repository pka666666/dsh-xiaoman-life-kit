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
  if (chatId === undefined) return trustedHost === true && currentAdmin === true ? 'admin' : 'none'
  if (!chat || chat.sessionId !== sessionId) return 'none'
  // Only a private QQ conversation can carry QQ administrator authority.
  // Group members remain members even when the sender is an administrator.
  if (!/^private:[1-9]\d{4,11}$/.test(chatId)) return 'member'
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
export function resolveLifeOwnerId(configuredOwner, adminUsers) {
  const owner = typeof configuredOwner === 'string' ? configuredOwner.trim() : ''
  if (!/^[1-9]\d{4,11}$/.test(owner)) return ''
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
