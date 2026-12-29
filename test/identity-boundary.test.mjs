import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveSessionAuthority,
  resolveToolTier,
  resolveMediaRootCandidates,
  resolveLifeOwnerId,
  redactIdentityConfig,
  authorizeToolInvocation,
  enqueueTurnIdentity,
  activateTurnIdentity,
  isConfiguredLifeOwnerChat,
  createQqToolExecutionGuard,
  normalizeQqUserId,
} from '../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('role and authenticated sender identity remain aligned across turn FIFO and stop cleanup', () => {
  const chat = { pendingTurnRoles: [], pendingTurnUserIds: [], activeTurnRole: 'member' }
  enqueueTurnIdentity(chat, 'group:30001', 'admin', '100001')
  enqueueTurnIdentity(chat, 'group:30001', 'member', '200001')
  assert.deepEqual(chat.pendingTurnRoles, ['admin', 'member'])
  assert.deepEqual(chat.pendingTurnUserIds, ['100001', '200001'])
  activateTurnIdentity(chat, 'member')
  assert.equal(chat.activeTurnRole, 'admin')
  assert.equal(chat.activeTurnUserId, '100001')
  activateTurnIdentity(chat, 'member')
  assert.equal(chat.activeTurnRole, 'member')
  assert.equal(chat.activeTurnUserId, '200001')

  enqueueTurnIdentity(chat, 'group:30001', 'admin', '100001')
  chat.pendingTurnRoles.length = 0 // upstream /stop clears the role FIFO
  enqueueTurnIdentity(chat, 'group:30001', 'member', '200002')
  assert.deepEqual(chat.pendingTurnUserIds, ['200002'], 'orphaned sender identity is discarded after /stop')
  activateTurnIdentity(chat, 'member')
  assert.equal(chat.activeTurnRole, 'member')
  assert.equal(chat.activeTurnUserId, '200002')

  chat.pendingTurnUserIds.push('stale-id')
  activateTurnIdentity(chat, 'member')
  assert.equal(chat.activeTurnUserId, null, 'host turns never inherit a stale plugin sender')
  assert.deepEqual(chat.pendingTurnUserIds, [])
})

test('malformed sender identity fails closed throughout FIFO and every tool tier', () => {
  const chatId = 'group:30001'
  const chat = { sessionId: 's', pendingTurnRoles: [], pendingTurnUserIds: [] }
  const authority = () => resolveSessionAuthority({ sessionId: 's', chatId, chat, currentAdmin: true })
  const guard = createQqToolExecutionGuard({
    getTier: () => resolveToolTier(authority(), 'all'),
    getChatId: () => chatId,
  })
  for (const malformed of ['', 'not-a-user', ' 100001', '0100001', '1e6', '100001\n', null, false, {}, ['100001'], 1.25, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(normalizeQqUserId(malformed), null)
    enqueueTurnIdentity(chat, chatId, 'admin', malformed)
    activateTurnIdentity(chat, 'member')
    assert.equal(authority(), 'none')
    for (const name of ['ask_user_question', 'qq_group_history', 'qq_send_text', 'read']) {
      assert.equal(typeof guard({ name, arguments: {}, agent: { session: { id: 's' } } }), 'string')
    }
  }
  // Even if a caller skips the FIFO normalization, an invalid active ID fails.
  chat.activeTurnRole = 'member'
  chat.activeTurnUserId = 'not-a-user'
  assert.equal(authority(), 'none')
  enqueueTurnIdentity(chat, chatId, 'admin', 100001)
  activateTurnIdentity(chat, 'member')
  assert.equal(authority(), 'admin')
  assert.equal(guard({ name: 'read', arguments: {}, agent: { session: { id: 's' } } }), undefined)
  enqueueTurnIdentity(chat, chatId, 'member', '200001')
  activateTurnIdentity(chat, 'member')
  assert.equal(authority(), 'member')
  assert.equal(guard({ name: 'qq_group_history', arguments: {}, agent: { session: { id: 's' } } }), undefined)
  // Preserve the existing synthetic group host/bystander member-only path.
  activateTurnIdentity(chat, 'member')
  assert.equal(authority(), 'member')
})

test('unknown and unbound origins fail closed; only explicit host registration can trust a non-QQ session', () => {
  assert.equal(resolveSessionAuthority({ sessionId: 'web-session' }), 'none')
  assert.equal(resolveSessionAuthority({ sessionId: 'web-session', chatId: undefined, trustedHost: false }), 'none')
  assert.equal(resolveSessionAuthority({ sessionId: 'web-session', chatId: undefined, trustedHost: true, currentAdmin: false }), 'none')
  assert.equal(resolveSessionAuthority({ sessionId: 'web-session', chatId: undefined, trustedHost: true, currentAdmin: true }), 'admin')
  assert.equal(resolveSessionAuthority({ sessionId: '', chatId: undefined, trustedHost: true }), 'none')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-1', chatId: 'private:100001', chat: undefined, currentAdmin: true,
  }), 'none')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-1', chatId: 'private:100001',
    chat: { sessionId: 'different-session', activeTurnRole: 'admin' }, currentAdmin: true,
  }), 'none')
  assert.equal(resolveSessionAuthority({
    sessionId: 'malformed-session', chatId: 'unknown:10001',
    chat: { sessionId: 'malformed-session', activeTurnRole: 'admin' }, currentAdmin: true,
  }), 'none', 'non-canonical chat mappings are not trusted QQ contexts')
})

test('all configured admins retain private-DM authority; group and stale roles fail closed', () => {
  const admins = new Set(['100001', '100002'])
  for (const userId of admins) {
    assert.equal(resolveSessionAuthority({
      sessionId: 'session-' + userId,
      chatId: 'private:' + userId,
      chat: { sessionId: 'session-' + userId, activeTurnRole: 'admin' },
      currentAdmin: admins.has(userId),
    }), 'admin')
  }
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-member',
    chatId: 'private:200001',
    chat: { sessionId: 'session-member', activeTurnRole: 'member' },
    currentAdmin: false,
  }), 'member')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-group-member',
    chatId: 'group:30001',
    chat: { sessionId: 'session-group-member', activeTurnRole: 'admin' },
    currentAdmin: false,
  }), 'member', 'group members never inherit admin authority from the group ID')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-group-admin',
    chatId: 'group:30001',
    chat: { sessionId: 'session-group-admin', activeTurnRole: 'admin' },
    currentAdmin: true,
  }), 'admin', 'an authenticated group sender in adminUsers retains admin authority')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-group-midturn',
    chatId: 'group:30001',
    chat: { sessionId: 'session-group-midturn', activeTurnRole: 'member' },
    currentAdmin: true,
  }), 'member', 'adding an admin mid-turn does not elevate the group turn')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-revoked',
    chatId: 'private:100001',
    chat: { sessionId: 'session-revoked', activeTurnRole: 'admin' },
    currentAdmin: false,
  }), 'member', 'removing an admin takes effect during the current turn')
  assert.equal(resolveSessionAuthority({
    sessionId: 'session-promoted',
    chatId: 'private:100002',
    chat: { sessionId: 'session-promoted', activeTurnRole: 'member' },
    currentAdmin: true,
  }), 'member', 'adding an admin does not elevate a turn already in progress')
})

test('Life private context belongs only to lifeOwnerQQ, not every adminUsers member', () => {
  const admins = ['100001', '100002']
  const ownerId = resolveLifeOwnerId('100001', admins)
  assert.equal(isConfiguredLifeOwnerChat('private:100001', ownerId), true)
  assert.equal(isConfiguredLifeOwnerChat('private:100002', ownerId), false)
  assert.equal(isConfiguredLifeOwnerChat('group:100001', ownerId), false)
  assert.equal(isConfiguredLifeOwnerChat('private:100001', ''), false)
  assert.equal(isConfiguredLifeOwnerChat('private:100001', '100002'), false)
})

test('Life private-memory owner is explicit and must also be an administrator', () => {
  const admins = ['100001', '100002']
  assert.equal(resolveLifeOwnerId('100001', admins), '100001')
  assert.equal(resolveLifeOwnerId('100002', admins), '100002')
  assert.equal(resolveLifeOwnerId('', admins), '')
  assert.equal(resolveLifeOwnerId('30003', admins), '')
  assert.equal(resolveLifeOwnerId('abc', admins), '')
  assert.equal(resolveLifeOwnerId('100001', []), '')
})

test('diagnostics config snapshot hides account IDs and local paths', () => {
  const snapshot = redactIdentityConfig({
    adminUsers: ['100001', '100002'],
    lifeOwnerQQ: '100001',
    botQQ: '99999',
    accessToken: 'dummy-access-token-value',
    apiKey: 'dummy-api-key-value',
    password: 'dummy-password-value',
    allowFrom: ['20001'],
    groupAllowFrom: ['30001'],
    mediaDir: 'D:/private/media',
    workspacePath: 'D:/private/workspace',
    groupWorkspacePath: 'D:/private/groups',
    url: 'ws://10.0.0.2:3001?access_token=secret',
    host: '10.0.0.2',
    napcatApiFileRoots: ['D:/private/files'],
    fileRefRoots: ['D:/private/references'],
    permissions: { memberTools: 'all', unknown: 'nested-private-value' },
    sttArgs: [{ token: 'nested-private-value' }, 'D:/private/stt'],
    arbitraryFutureKey: { text: 'nested-private-value' },
  })
  const text = JSON.stringify(snapshot)
  for (const secret of ['100001', '100002', '99999', '20001', '30001', 'D:/private', '10.0.0.2', 'secret', 'dummy-access-token-value', 'dummy-api-key-value', 'dummy-password-value', 'nested-private-value']) {
    assert.equal(text.includes(secret), false, 'diagnostics snapshot leaked ' + secret)
  }
  assert.equal(snapshot.lifeOwnerQQ, '已配置')
  assert.equal(snapshot.accessToken, '已配置')
  assert.equal(snapshot.apiKey, '已配置')
  assert.equal(snapshot.password, '已配置')
  assert.deepEqual(snapshot.adminUsers, ['[REDACTED]'])
  assert.deepEqual(snapshot.allowFrom, ['[REDACTED]'])
  assert.equal(snapshot.permissions.memberTools, 'all')
  assert.deepEqual(redactIdentityConfig(snapshot), snapshot, 'projection is idempotent')
})

test('QQ execution guard denies native DSH tools to members and rechecks live authority', () => {
  let tier = 'member-all'
  let chatId = 'private:200001'
  const guard = createQqToolExecutionGuard({
    getTier: () => tier,
    getChatId: () => chatId,
  })
  const call = (name, args = {}) => guard({
    name, arguments: args,
    agent: { session: { id: 'qq-session' } },
  })
  assert.match(call('read', { path: 'D:/admin/private.txt' }), /安全工具范围/)
  assert.match(call('write', { path: 'D:/admin/private.txt', content: 'x' }), /安全工具范围/)
  assert.match(call('apply_patch', { patch: '...' }), /安全工具范围/)
  assert.match(call('pwsh', { command: 'Get-ChildItem' }), /安全工具范围/)
  assert.match(call('job_start', { command: 'whoami' }), /安全工具范围/)
  assert.match(call('run_code', { code: 'await read({ path: \'D:/admin/private.txt\' })' }), /安全工具范围/)
  assert.equal(call('qq_send_text', { text: 'hello' }), undefined)
  assert.equal(call('qq_group_history', {}), '普通成员只能读取当前群聊的历史记录')
  assert.equal(call('ask_user_question', { questions: [] }), undefined)

  tier = 'send'
  assert.equal(call('qq_send_text', { text: 'hello' }), undefined)
  assert.equal(call('ask_user_question', { questions: [] }), undefined)
  assert.match(call('qq_send_file', { path: 'x' }), /仅允许/)

  tier = 'admin'
  assert.equal(call('read', { path: 'D:/admin/private.txt' }), undefined)
  tier = 'member-all'
  chatId = undefined
  assert.match(call('qq_send_text', { text: 'hello' }), /无法确认当前 QQ 会话/)
  assert.match(guard({ name: 'read', arguments: {}, agent: {} }), /无法验证/)
})

test('memberTools tiers never collapse member-all into administrator authority', () => {
  assert.equal(resolveToolTier('admin', 'none'), 'admin')
  assert.equal(resolveToolTier('member', 'none'), 'none')
  assert.equal(resolveToolTier('member', 'send'), 'send')
  assert.equal(resolveToolTier('member', 'all'), 'member-all')
  assert.equal(resolveToolTier('none', 'all'), 'none')
})

test('member send tier can only send to the originating conversation', () => {
  const currentChatId = 'private:200001'
  assert.equal(authorizeToolInvocation({
    tier: 'send', toolName: 'qq_send_text', args: { text: 'hello' }, currentChatId,
  }).ok, true)
  assert.equal(authorizeToolInvocation({
    tier: 'send', toolName: 'qq_send_image', args: { chat_id: currentChatId, sources: ['image.png'] }, currentChatId,
  }).ok, true)
  assert.equal(authorizeToolInvocation({
    tier: 'send', toolName: 'qq_send_text', args: { chat_id: 'group:30001', text: 'leak' }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'send', toolName: 'qq_send_text', args: { chat_id: 30001, text: 'invalid target type' }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'send', toolName: 'qq_send_file', args: { chat_id: currentChatId, path: 'private.txt' }, currentChatId,
  }).ok, false)
})

test('member-all is current-chat scoped and never grants NapCat API or forwarding', () => {
  const currentChatId = 'group:30001'
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_send_file', args: { chat_id: currentChatId, path: 'media.png' }, currentChatId,
  }).ok, true)
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_group_history', args: { chat_id: currentChatId }, currentChatId,
  }).ok, true)
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_group_history', args: {}, currentChatId,
  }).ok, true, 'omitted chat_id resolves to the current chat')
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_group_history', args: { chat_id: 'group:40001' }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_group_history', args: { chat_id: 'group:30001' }, currentChatId: 'private:200001',
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_napcat_api', args: { action: 'get_friend_list' }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'member-all', toolName: 'qq_send_forward', args: { chat_id: currentChatId }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'none', toolName: 'qq_send_text', args: { text: 'hello' }, currentChatId,
  }).ok, false)
  assert.equal(authorizeToolInvocation({
    tier: 'admin', toolName: 'qq_napcat_api', args: { action: 'get_friend_list' }, currentChatId,
  }).ok, true)
  assert.equal(authorizeToolInvocation({
    tier: 'admin', toolName: 'qq_send_text', args: { chat_id: 'private:99999', text: 'admin target' }, currentChatId,
  }).ok, true)
})

test('media roots are role-scoped: members get plugin media only, admins get their workspace, unknown callers get none', () => {
  assert.deepEqual(resolveMediaRootCandidates({
    authority: 'admin', tier: 'admin', mediaDir: 'D:/media', workspace: 'D:/work/admin',
  }), ['D:/media', 'D:/work/admin'])
  assert.deepEqual(resolveMediaRootCandidates({
    authority: 'admin', tier: 'admin', mediaDir: 'D:/media',
  }), ['D:/media'], 'trusted host sessions have no QQ chat workspace')
  assert.deepEqual(resolveMediaRootCandidates({
    authority: 'member', tier: 'member-all', mediaDir: 'D:/media', workspace: 'D:/work/group',
  }), ['D:/media'])
  assert.deepEqual(resolveMediaRootCandidates({
    authority: 'member', tier: 'send', mediaDir: 'D:/media', workspace: 'D:/work/group',
  }), ['D:/media'])
  assert.deepEqual(resolveMediaRootCandidates({
    authority: 'none', tier: 'none', mediaDir: 'D:/media', workspace: 'D:/work',
  }), [])
})

test('bridge and tool registration use the local identity and target-scope gates', () => {
  const bridge = fs.readFileSync(path.join(root, 'overlay/dsh-onebot-qq/lib/bridge.js'), 'utf8')
  const tools = fs.readFileSync(path.join(root, 'overlay/dsh-onebot-qq/lib/tools.js'), 'utf8')
  const schema = fs.readFileSync(path.join(root, 'overlay/dsh-onebot-qq/lib/index.js'), 'utf8')
  assert.match(bridge, /resolveSessionAuthority/)
  assert.match(bridge, /agentCtx\.tools\.guard\(createQqToolExecutionGuard/)
  assert.match(bridge, /createQqToolExecutionGuard/)
  assert.match(bridge, /this\.deps\.resolveTrustedHostUserId/)
  assert.match(bridge, /enqueueTurnIdentity/)
  assert.match(bridge, /activateTurnIdentity/)
  assert.match(bridge, /this\.deps\.policy\?\.lifeOwnerQQ/)
  assert.match(bridge, /chatId === 'private:' \+ source\.owner &&[\s\S]{0,220}adminUsers\?\.map\(String\)\.includes\(source\.owner\) === true/, 'direct turn requires matching private chat and live admin membership')
  assert.match(bridge, /if \(this\._isOwnerLifePrivateChat\(chatId\)\) this\.syncOwnerAgreementTool\(agentCtx, chatId\)/, 'only the configured Life owner private Agent reconciles the owner-agreement tool')
  assert.match(bridge, /current !== channel/, 'registered agreement tools fail closed after a Life channel reload')
  assert.match(bridge, /channel\.getOwnerId\(\) !== configuredOwner/, 'Life agreement keeps an explicit owner-only binding')
  assert.match(bridge, /captureTrustedAdminTurn\(agent\)/, 'generic admin task trust is separate from Life ownership')
  assert.match(tools, /captureTrustedAdminTurn\(exec\?\.agent\)/, 'task follow-up consumes the generic admin proof')
  assert.match(tools, /proof\.ownerId !== match\[1\]/)
  assert.match(tools, /request !== args\.instruction\.trim\(\)/)
  assert.match(bridge, /this\.deps\.connection\?\.accountGeneration === source\.generation/)
  assert.match(bridge, /canEditFiles\(sessionId\)[\s\S]{0,120}currentSessionAuthority/)
  assert.match(bridge, /resolveMediaRootCandidates/)
  assert.match(tools, /authorizeToolInvocation/)
  assert.match(tools, /currentChatId/)
  assert.match(schema, /成员媒体仅可读插件媒体目录/)
  assert.match(schema, /sendToChat\('private:' \+ lifeOwnerQQ/)
  assert.doesNotMatch(schema, /sendToChat\('dm:' \+ lifeOwnerQQ/)
})
