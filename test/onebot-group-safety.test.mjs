// 群聊安全边界与群聊主动插话额度：静态接线断言 + 真实 bystander.js 离线行为测试。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

/** overlay 里每个包必须覆盖的文件（上游改动 + 新增模块），少一个就无法重现安装状态。 */
const EXPECTED_OVERLAY = {
  'dsh-onebot-qq': [
    'lib/async-task-runner.js', 'lib/bridge.js', 'lib/bystander.js', 'lib/client.js', 'lib/connection.js', 'lib/correction-cancel.js',
    'lib/group-availability.js', 'lib/group-followup.js', 'lib/group-send-recovery.js', 'lib/group-sticker.js', 'lib/group-topic.js', 'lib/group-vision.js',
    'lib/inbound.js', 'lib/inbound-queue.js', 'lib/index.js', 'lib/interim.js', 'lib/outbound.js', 'lib/prompt.js',
    'lib/prompt-setup.js', 'lib/prompt-paths.js',
    'lib/qq-bridge-channel.mjs', 'lib/reload-doctor.js', 'lib/settings-remote.js', 'lib/stream-first-reply.js',
    'lib/tools.js', 'lib/trace.js', 'lib/xiaoman-qq-authority.js', 'lib/types/bridge.d.ts', 'lib/types/inbound.d.ts',
  ],
  'dsh-dafeiyu-life': [
    'index.js', 'lib/autonomous-planner.mjs', 'lib/conservative-memory-guard.mjs', 'lib/data-backup.mjs', 'lib/emotional-state.mjs',
    'lib/life-experience-readiness.mjs', 'lib/life-settings-control.mjs', 'lib/life-settings-projection.mjs',
    'lib/life-memory-gateway.mjs', 'lib/life-voice-context.mjs', 'lib/management-console.html',
    'lib/management-console.js', 'lib/memory-files-backup.mjs', 'lib/qq-bridge-channel.mjs',
    'lib/qq-durable-store.mjs', 'lib/qq-extraction-guard.mjs', 'lib/qq-owner-bridge.mjs', 'lib/shared-persona.mjs',
    'docs/architecture/2.7.1-dev53-semantic-recall-comment-health.md',
    'docs/architecture/2.7.1-dev70-dynamic-verification-and-visible-life-quotas.md',
    'docs/architecture/2.7.1-dev73-life-pace-and-decision-clarity.md',
  ],
}

test('overlay 覆盖群聊/群邀请相关文件（connection.js、index.js、bystander.js 等）', () => {
  for (const [pkg, files] of Object.entries(EXPECTED_OVERLAY)) {
    for (const rel of files) {
      assert.ok(fs.existsSync(path.join(repoRoot, 'overlay', pkg, rel)), `overlay 缺少 ${pkg}/${rel}`)
    }
  }
  // 接入群邀请要两处一起改：连接层把 request 事件抛出来，插件层才收得到。
  const conn = read('overlay/dsh-onebot-qq/lib/connection.js')
  assert.match(conn, /onRequest = \(\) => undefined;/)
  assert.match(conn, /if \(event\.post_type === 'request'\)/)
  assert.match(conn, /this\.onRequest\(event\)/)
})

test('群邀请自动同意：只放行 groupPolicy=open 或 allowlist 白名单群，忽略 friend 与入群申请', () => {
  const src = read('overlay/dsh-onebot-qq/lib/index.js')
  // 只处理群邀请
  assert.match(src, /if \(event\.request_type !== 'group' \|\| event\.sub_type !== 'invite'\)/)
  // 白名单判定：群号非空，且 open 或 allowlist 命中
  assert.match(src, /const allow = gid !== '' && \(config\.groupPolicy === 'open' \|\| \(config\.groupPolicy === 'allowlist' && config\.groupAllowFrom\.includes\(gid\)\)\)/)
  assert.match(src, /if \(!allow \|\| !flag\)/)
  // 同意动作只针对 invite，且非白名单/无 flag 时提前返回
  assert.match(src, /connection\.call\('set_group_add_request', \{ flag, sub_type: 'invite', approve: true \}\)/)
  // 只注册一次；没有把 friend / add 分支也写进同意路径
  assert.equal((src.match(/set_group_add_request/g) ?? []).length, 1)
  assert.equal(/approve: true[\s\S]{0,80}request_type === 'friend'/.test(src), false)
})

test('群聊主动插话：小时额度、档位与兴趣触发模式都已接上', () => {
  const bridge = read('overlay/dsh-onebot-qq/lib/bridge.js')
  assert.match(bridge, /hourlyHighLimit: this\.deps\.config\.bystanderHourlyHighLimit \?\? BYSTANDER_DEFAULTS\.hourlyHighLimit/)
  assert.match(bridge, /hourlyNormalLimit: this\.deps\.config\.bystanderHourlyNormalLimit \?\? BYSTANDER_DEFAULTS\.hourlyNormalLimit/)
  assert.match(bridge, /const interestOnly = this\.deps\.config\.bystanderInterestOnly === true;/)
  assert.match(bridge, /claimReply\(/)
  assert.match(bridge, /releaseReply\(/)
  const interim = read('overlay/dsh-onebot-qq/lib/interim.js')
  assert.match(interim, /this\.ctx\.onFinalSent\?\.\(chatId\)/) // 终稿发出后释放活跃档位
  const settings = read('overlay/dsh-onebot-qq/lib/settings-remote.js')
  assert.match(settings, /bystanderHourlyHighLimit: \[0, 100\]/)
  assert.match(settings, /bystanderHourlyNormalLimit: \[0, 100\]/)
  assert.match(settings, /bystanderCooldownMinutes: \[0, 1440\]/) // 0 = 关闭冷却（原来的下限是 5）
})

/** 把 overlay 的 bystander.js 复制到临时目录，并配一个最小 chat.js 替身，便于离线直接跑真实逻辑。 */
async function loadBystander() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-bystander-'))
  fs.copyFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/bystander.js'), path.join(dir, 'bystander.js'))
  fs.copyFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/group-topic.js'), path.join(dir, 'group-topic.js'))
  fs.writeFileSync(path.join(dir, 'chat.js'), [
    'export const formatClock = t => { const d = new Date(t * 1000); return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0"); };',
    'export const indentPlainBody = s => String(s).split("\\n").map(line => "　　" + line).join("\\n");',
    'export const sanitizeNickname = n => String(n ?? "").replace(/[\\r\\n<>]/g, "").slice(0, 20);',
    '',
  ].join('\n'))
  const mod = await import(pathToFileURL(path.join(dir, 'bystander.js')).href)
  return { mod, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

test('bystander 兴趣档位与每小时额度（真实模块行为）', async () => {
  const { mod, cleanup } = await loadBystander()
  try {
    const { BystanderTracker, HOUR_MS, resolveInterestTopics, BYSTANDER_DEFAULTS } = mod
    assert.equal(HOUR_MS, 3_600_000)
    const entry = (text, time = 1000) => ({ seq: '1', time, userId: '1', nickname: '群友', text })
    const opts = { wakeNames: ['小满'], nowMs: 1_000_000 }
    const base = {
      enabled: true, capacity: 50, cooldownMinutes: 0, dailyLimit: 0, hourlyHighLimit: 10, hourlyNormalLimit: 5,
    }

    // 1) 兴趣模式只吃传入的兴趣画像；固定词表在兴趣模式下不参与。
    const config = { bystanderInterestOnly: true, bystanderHighTopics: ['固定高词'], bystanderTopics: ['固定一般词'] }
    let settings = { ...base, ...resolveInterestTopics(config, { high: ['天文', '小满'], normal: ['摄影'] }) }
    assert.deepEqual(settings.highTopics, ['天文', '小满'])
    assert.deepEqual(settings.topics, ['摄影'])
    const t1 = new BystanderTracker()
    assert.equal(t1.feed('group:g', entry('固定高词出现了'), settings, opts), null)
    assert.deepEqual(t1.feed('group:g', entry('昨晚看了天文观测'), settings, opts), { trigger: 'highTopic', tier: 'high' })
    assert.deepEqual(t1.feed('group:g', entry('最近在学摄影'), settings, opts), { trigger: 'topic', tier: 'normal' })
    assert.deepEqual(t1.feed('group:g', entry('小满在吗'), settings, opts), { trigger: 'wakeName', tier: 'high' })

    // 2) 兴趣模式下普通提问/群里热闹不触发；画像缺失只剩提到名字。
    assert.equal(t1.feed('group:g', entry('今天天气怎么样？'), settings, opts), null)
    const emptySettings = { ...base, ...resolveInterestTopics(config, null) }
    assert.deepEqual(emptySettings.highTopics, [])
    assert.equal(t1.feed('group:g', entry('随便聊聊'), emptySettings, opts), null)
    assert.deepEqual(t1.feed('group:g', entry('小满在吗'), emptySettings, opts), { trigger: 'wakeName', tier: 'high' })

    // 3) 一般兴趣 5 条/小时封顶，非常兴趣可到 10 条；60 分钟滑动窗口到期后恢复。
    const t2 = new BystanderTracker()
    const now = 10_000_000
    for (let i = 0; i < 5; i++) assert.ok(t2.claimReply('group:g', 'normal', settings, now + i * 1000), 'normal claim ' + i)
    assert.equal(t2.claimReply('group:g', 'normal', settings, now + 6000), null)
    assert.equal(t2.feed('group:g', entry('又聊摄影了'), settings, { ...opts, nowMs: now + 7000 }), null)
    for (let i = 5; i < 10; i++) assert.ok(t2.claimReply('group:g', 'high', settings, now + 10_000 + i * 1000), 'high claim ' + i)
    assert.equal(t2.claimReply('group:g', 'high', settings, now + 30_000), null)
    assert.equal(t2.recentReplyCount('group:g', now + 31_000), 10)
    assert.equal(t2.recentReplyCount('group:g', now + HOUR_MS + 1), 9)
    assert.ok(t2.claimReply('group:g', 'high', settings, now + HOUR_MS + 1))

    // 4) 发送失败/空文释放预占：额度不白扣。
    const t3 = new BystanderTracker()
    for (let i = 0; i < 5; i++) assert.ok(t3.claimReply('group:g', 'normal', settings, now + i))
    assert.equal(t3.claimReply('group:g', 'normal', settings, now + 10), null)
    t3.releaseReply('group:g', t3.replyTimes.get('group:g')[0])
    assert.equal(t3.recentReplyCount('group:g', now + 20), 4)
    assert.ok(t3.claimReply('group:g', 'normal', settings, now + 20))

    // 5) 0 = 不限额（默认值），不是“一条都不许发”。
    const unlimited = { ...settings, hourlyHighLimit: 0, hourlyNormalLimit: 0 }
    const t4 = new BystanderTracker()
    for (let i = 0; i < 30; i++) assert.ok(t4.claimReply('group:g', 'high', unlimited, now + i))
    assert.equal(BYSTANDER_DEFAULTS.hourlyHighLimit, 0)
    assert.equal(BYSTANDER_DEFAULTS.hourlyNormalLimit, 0)

    // 6) 回顾提示带档位/已用/上限，并继续保留不可信消息边界。
    const t5 = new BystanderTracker()
    t5.feed('group:g', entry('天文观测分享'), settings, opts)
    const text = t5.buildReviewText('group:g', 'tag', {
      tier: 'high', trigger: 'highTopic', used: 3, limit: 10, highLimit: 10, normalLimit: 5, interestMode: true,
    })
    assert.match(text, /<user_message qq="" nickname="群聊旁听">/)
    assert.match(text, /已经主动发了 3 条/)
    assert.match(text, /上限 10 条（非常感兴趣 10 条，一般感兴趣 5 条）/)
    assert.match(text, /\[\[不回\]\]/)
  } finally {
    cleanup()
  }
})
