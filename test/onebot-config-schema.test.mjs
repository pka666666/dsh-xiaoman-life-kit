// T01 配置单一来源回归：OneBot 配置默认值/键清单由 onebot-config-schema.js 统一提供，
// index.js 的 Config schema 与 settings-remote.js 的 Remote 校验/快照共用同一份元数据。
// 测试全部离线：静态读取源码 + 轻量 z 桩求值 Config 表达式 + 直接导入真实 settings-remote 模块。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SETTINGS_GROUPS, SCHEMA_DEFAULTS, NOTICE_KEYS, PENDING_SCHEMA_KEYS, SECRET_KEYS,
  ENUM_KEYS, NUMBER_KEYS, NUMBER_RANGE, BOOLEAN_KEYS, STRING_KEYS, STRING_ARRAY_KEYS, ALL_KEYS,
} from '../overlay/dsh-onebot-qq/lib/onebot-config-schema.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')
const schemaSrc = read('overlay/dsh-onebot-qq/lib/onebot-config-schema.js')
const settingsSrc = read('overlay/dsh-onebot-qq/lib/settings-remote.js')
const indexSrc = read('overlay/dsh-onebot-qq/lib/index.js')
const settings = await import('../overlay/dsh-onebot-qq/lib/settings-remote.js')

/** 轻量 schemastery 桩：只记录 Config 表达式里的类型、默认值、枚举项与 min/max。 */
function createZodStub() {
  const wrap = node => ({
    default(value) { node.default = value; node.hasDefault = true; return wrap(node) },
    min(value) { node.min = value; return wrap(node) },
    max(value) { node.max = value; return wrap(node) },
    role(value) { node.role = value; return wrap(node) },
    deprecated() { node.deprecated = true; return wrap(node) },
    description() { return wrap(node) },
    _node: node,
  })
  const z = {
    object(shape) { return wrap({ type: 'object', shape }) },
    union(options) { return wrap({ type: 'union', options: options.map(option => option._node ?? option) }) },
    const(value) { return wrap({ type: 'const', value }) },
    string() { return wrap({ type: 'string' }) },
    number() { return wrap({ type: 'number' }) },
    boolean() { return wrap({ type: 'boolean' }) },
    array(item) { return wrap({ type: 'array', item: item._node ?? item }) },
  }
  return z
}

function loadIndexConfig() {
  const start = indexSrc.indexOf('export const Config = z.object({')
  assert.ok(start >= 0, 'index.js 应保留 export const Config = z.object({ ... })')
  const close = indexSrc.indexOf('\n});', start)
  assert.ok(close > start, '找不到 Config 结束行')
  const expression = indexSrc.slice(start + 'export const Config = '.length, close + '\n})'.length)
  // 表达式里除 z 与 SCHEMA_DEFAULTS 外不应再引用其他默认值常量（防止又回到字面量重复维护）。
  for (const token of ['DEFAULT_NAPCAT_API_ALLOW', 'IMAGE_MAX_BYTES', 'VOICE_MAX_BYTES', 'MEDIA_MAX_BYTES', 'INBOUND_IMAGE_MAX_PX', 'OUTBOUND_IMAGE_MAX_BYTES', 'INBOUND_FILE_MAX_BYTES']) {
    assert.equal(new RegExp('\\b' + token + '\\b').test(expression), false, 'Config 不应再直接引用 ' + token)
  }
  const build = new Function('z', 'SCHEMA_DEFAULTS', 'return (' + expression + ')')
  return build(createZodStub(), SCHEMA_DEFAULTS)._node
}

test('onebot-config-schema.js 是无宿主依赖的纯常量模块，settings-remote 仅重新导出同一来源', () => {
  assert.equal(/^\s*import\s/m.test(schemaSrc), false, '共享配置模块不得导入宿主/其他模块')
  assert.equal(/require\s*\(/.test(schemaSrc), false, '共享配置模块不得使用 require')
  assert.equal(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]node:/.test(schemaSrc), false, '共享配置模块不得依赖 node: 内置模块')

  assert.match(settingsSrc, /import \{[^}]*\} from '\.\/onebot-config-schema\.js';/)
  assert.match(settingsSrc, /export \{ SETTINGS_GROUPS, SCHEMA_DEFAULTS, NOTICE_KEYS, PENDING_SCHEMA_KEYS, SECRET_KEYS, ALL_KEYS \};/)
  assert.doesNotMatch(settingsSrc, /export const SETTINGS_GROUPS = \{/)
  assert.doesNotMatch(settingsSrc, /export const SCHEMA_DEFAULTS = \{/)
  assert.doesNotMatch(settingsSrc, /export const ALL_KEYS = \[/)

  for (const name of ['SETTINGS_GROUPS', 'SCHEMA_DEFAULTS', 'NOTICE_KEYS', 'PENDING_SCHEMA_KEYS', 'SECRET_KEYS', 'ALL_KEYS']) {
    assert.equal(settings[name], { SETTINGS_GROUPS, SCHEMA_DEFAULTS, NOTICE_KEYS, PENDING_SCHEMA_KEYS, SECRET_KEYS, ALL_KEYS }[name], name + ' 应直接引用共享模块同一对象')
  }
  for (const name of ['createRevisionState', 'observeRevision', 'listWorkspaces', 'effectiveConfig', 'validatePatch', 'getSettings', 'updateSettings', 'describeEditFailure', 'createOnebotSettingsMethods', 'EDIT_FAILED_CODE', 'ENTRY_ID', 'NAMESPACE', 'REMOTE_EFFECT']) {
    assert.ok(settings[name] !== undefined, 'settings-remote 原有导出缺失: ' + name)
  }
})

test('共享键清单/类型分类/默认值自洽且保留现有键集', () => {
  assert.equal(new Set(ALL_KEYS).size, ALL_KEYS.length, 'ALL_KEYS 不应重复')
  assert.deepEqual(ALL_KEYS, [
    ...Object.keys(ENUM_KEYS), ...NUMBER_KEYS, ...BOOLEAN_KEYS, ...STRING_KEYS, ...STRING_ARRAY_KEYS, 'notices',
  ])
  for (const [label, list] of [['NUMBER_KEYS', NUMBER_KEYS], ['BOOLEAN_KEYS', BOOLEAN_KEYS], ['STRING_KEYS', STRING_KEYS], ['STRING_ARRAY_KEYS', STRING_ARRAY_KEYS]]) {
    assert.equal(new Set(list).size, list.length, label + ' 不应重复')
  }
  // 现有 88 键（拒绝未知键语义不被放宽）；asyncTaskAgentPreset 是已知历史缺口：有默认值但未进 ALL_KEYS。
  assert.equal(ALL_KEYS.length, 88)
  assert.deepEqual(Object.keys(SCHEMA_DEFAULTS).filter(key => !ALL_KEYS.includes(key)), ['asyncTaskAgentPreset'])
  assert.equal(SCHEMA_DEFAULTS.asyncTaskAgentPreset, '')
  for (const key of ALL_KEYS) assert.ok(Object.hasOwn(SCHEMA_DEFAULTS, key), '缺少默认值: ' + key)

  for (const [key, options] of Object.entries(ENUM_KEYS)) {
    assert.ok(options.length >= 2, key + ' 枚举至少 2 项')
    assert.ok(options.includes(SCHEMA_DEFAULTS[key]), key + ' 默认值应在枚举内')
  }
  for (const key of NUMBER_KEYS) {
    assert.equal(typeof SCHEMA_DEFAULTS[key], 'number', key + ' 默认值应为数字')
    assert.ok(Number.isFinite(SCHEMA_DEFAULTS[key]), key + ' 默认值应为有限数字')
    const range = NUMBER_RANGE[key]
    assert.ok(Array.isArray(range) && range.length === 2, key + ' 缺少 NUMBER_RANGE')
    const [min, max] = range
    assert.equal(typeof min, 'number', key + ' min 应为数字')
    assert.ok(max === undefined || typeof max === 'number', key + ' max 类型错误')
    assert.ok(SCHEMA_DEFAULTS[key] >= min, key + ' 默认值小于下限')
    assert.ok(max === undefined || SCHEMA_DEFAULTS[key] <= max, key + ' 默认值大于上限')
  }
  for (const key of BOOLEAN_KEYS) assert.equal(typeof SCHEMA_DEFAULTS[key], 'boolean', key + ' 默认值应为布尔')
  for (const key of STRING_KEYS) assert.equal(typeof SCHEMA_DEFAULTS[key], 'string', key + ' 默认值应为字符串')
  for (const key of STRING_ARRAY_KEYS) {
    assert.ok(Array.isArray(SCHEMA_DEFAULTS[key]) && SCHEMA_DEFAULTS[key].every(item => typeof item === 'string'), key + ' 默认值应为字符串数组')
  }

  assert.deepEqual(NOTICE_KEYS, Object.keys(SCHEMA_DEFAULTS.notices))
  assert.deepEqual(NOTICE_KEYS, ['steerAccepted', 'queue', 'answerAccepted', 'deferredTimeout', 'rateLimited'])
  for (const key of NOTICE_KEYS) assert.equal(SCHEMA_DEFAULTS.notices[key], true)
})

test('SETTINGS_GROUPS 与 ALL_KEYS 对齐且只保留已知非面板键', () => {
  const grouped = Object.values(SETTINGS_GROUPS).flat()
  assert.equal(new Set(grouped).size, grouped.length, 'SETTINGS_GROUPS 不应重复')
  // 分组包含 asyncTaskAgentPreset（历史缺口：缺 STRING_KEYS 登记），其余分组键均在 ALL_KEYS。
  assert.deepEqual(grouped.filter(key => !ALL_KEYS.includes(key)), ['asyncTaskAgentPreset'])
  assert.deepEqual(ALL_KEYS.filter(key => !grouped.includes(key)), ['chatIdleEvictDays', 'notices'])
  assert.deepEqual(Object.keys(SETTINGS_GROUPS), ['connection', 'permissions', 'behavior', 'bystander', 'session', 'media', 'diagnostics'])
})

test('index.js Config 默认值/枚举/类型由共享元数据派生（单一来源）', () => {
  assert.match(indexSrc, /import \{ SCHEMA_DEFAULTS \} from '\.\/onebot-config-schema\.js';/)
  // 延迟默认常量同样从共享默认值派生（旧名迁移判定与 schema 默认值一致）。
  assert.match(indexSrc, /const INBOUND_IMAGE_MAX_PX = SCHEMA_DEFAULTS\.inboundImageMaxPx;/)
  assert.match(indexSrc, /const OUTBOUND_IMAGE_MAX_BYTES = SCHEMA_DEFAULTS\.outboundImageMaxBytes;/)
  assert.match(indexSrc, /const INBOUND_FILE_MAX_BYTES = SCHEMA_DEFAULTS\.inboundFileMaxBytes;/)

  for (const key of ALL_KEYS) {
    if (PENDING_SCHEMA_KEYS.includes(key)) continue
    if (key === 'memberTools') {
      assert.ok(indexSrc.includes('.default(SCHEMA_DEFAULTS.memberTools)'))
    } else if (key === 'notices') {
      for (const noticeKey of NOTICE_KEYS) assert.ok(indexSrc.includes('.default(SCHEMA_DEFAULTS.notices.' + noticeKey + ')'), 'notices 默认值未引用共享来源: ' + noticeKey)
    } else if (Array.isArray(SCHEMA_DEFAULTS[key])) {
      assert.ok(indexSrc.includes('.default([...SCHEMA_DEFAULTS.' + key + '])'), key + ' 数组默认值未引用共享来源')
    } else {
      assert.ok(indexSrc.includes('.default(SCHEMA_DEFAULTS.' + key + ')'), key + ' 默认值未引用共享来源')
    }
  }

  const config = loadIndexConfig()
  for (const pending of PENDING_SCHEMA_KEYS) {
    assert.equal(pending in config.shape, false, 'PENDING 键仍不应进入 index schema: ' + pending)
  }
  assert.equal('asyncTaskAgentPreset' in config.shape, true)
  assert.equal(config.shape.asyncTaskAgentPreset._node.default, SCHEMA_DEFAULTS.asyncTaskAgentPreset)

  for (const key of ALL_KEYS) {
    if (PENDING_SCHEMA_KEYS.includes(key)) continue
    if (key === 'memberTools') {
      const node = config.shape.permissions._node.shape.memberTools._node
      assert.equal(node.type, 'union')
      assert.deepEqual(node.options.map(option => option.value), ENUM_KEYS.memberTools)
      assert.equal(node.default, SCHEMA_DEFAULTS.memberTools)
      continue
    }
    const wrapped = config.shape[key]
    assert.ok(wrapped, 'index schema 缺少设置键: ' + key)
    const node = wrapped._node
    if (key === 'notices') {
      assert.equal(node.type, 'object')
      assert.deepEqual(Object.keys(node.shape), NOTICE_KEYS)
      for (const noticeKey of NOTICE_KEYS) {
        const child = node.shape[noticeKey]._node
        assert.equal(child.type, 'union')
        assert.deepEqual(child.options.map(option => option.type), ['boolean', 'string'])
        assert.equal(child.default, SCHEMA_DEFAULTS.notices[noticeKey])
      }
      continue
    }
    assert.deepEqual(node.default, SCHEMA_DEFAULTS[key], key + ' 默认值与共享来源不一致')
    if (Object.hasOwn(ENUM_KEYS, key)) {
      assert.equal(node.type, 'union', key + ' 应为枚举 union')
      assert.deepEqual(node.options.map(option => option.value), ENUM_KEYS[key], key + ' 枚举项与共享来源不一致')
    } else if (NUMBER_KEYS.includes(key)) {
      assert.equal(node.type, 'number', key + ' 类型应为 number')
    } else if (BOOLEAN_KEYS.includes(key)) {
      assert.equal(node.type, 'boolean', key + ' 类型应为 boolean')
    } else if (STRING_KEYS.includes(key)) {
      assert.equal(node.type, 'string', key + ' 类型应为 string')
    } else if (STRING_ARRAY_KEYS.includes(key)) {
      assert.equal(node.type, 'array', key + ' 类型应为 array')
      assert.equal(node.item.type, 'string', key + ' 数组元素应为 string')
    } else {
      assert.fail('未归类的 KEY: ' + key)
    }
  }
})

test('settings-remote effectiveConfig/validatePatch 行为保持（默认值、类型、范围、notices、拒绝未知键）', () => {
  const defaults = settings.effectiveConfig({})
  assert.deepEqual(Object.keys(defaults), ALL_KEYS)
  for (const key of ALL_KEYS) assert.deepEqual(defaults[key], SCHEMA_DEFAULTS[key], 'effectiveConfig 默认值不一致: ' + key)
  const overridden = settings.effectiveConfig({
    adminUsers: ['10001'], port: 1234, permissions: { memberTools: 'send' }, notices: { queue: false },
  })
  assert.deepEqual(overridden.adminUsers, ['10001'])
  assert.equal(overridden.port, 1234)
  assert.equal(overridden.memberTools, 'send')
  assert.deepEqual(overridden.notices, { queue: false })
  assert.deepEqual(overridden.allowFrom, [])

  const sample = {}
  for (const key of Object.keys(ENUM_KEYS)) sample[key] = ENUM_KEYS[key][0]
  for (const key of NUMBER_KEYS) sample[key] = SCHEMA_DEFAULTS[key]
  for (const key of BOOLEAN_KEYS) sample[key] = !SCHEMA_DEFAULTS[key]
  for (const key of STRING_KEYS) sample[key] = 'sample-value'
  for (const key of STRING_ARRAY_KEYS) sample[key] = ['sample-a', 'sample-b']
  sample.notices = { steerAccepted: false, queue: '自定义文案' }
  const clean = settings.validatePatch(sample)
  assert.deepEqual(clean, sample)
  assert.deepEqual(settings.validatePatch({ notices: { queue: '' } }), { notices: { queue: '' } })

  const invalid = [
    [null, /patch must be a flat JSON object/],
    [[], /patch must be a flat JSON object/],
    [{ unknownKey: 1 }, /未知设置键 "unknownKey"/],
    [{ port: 1234, anotherUnknown: true }, /未知设置键 "anotherUnknown"/],
    [{ mode: 'sideways' }, /mode 必须是 reverse \| forward 之一/],
    [{ memberTools: 'admin' }, /memberTools 必须是 none \| send \| all 之一/],
    [{ port: 0 }, /port 必须是 1–65535 的有限数字/],
    [{ port: 65536 }, /port 必须是 1–65535 的有限数字/],
    [{ port: '123' }, /port 必须是 1–65535 的有限数字/],
    [{ port: Number.NaN }, /port 必须是 1–65535 的有限数字/],
    [{ port: Number.POSITIVE_INFINITY }, /port 必须是 1–65535 的有限数字/],
    [{ bystanderCapacity: 4 }, /bystanderCapacity 必须是 5–500 的有限数字/],
    [{ rateLimitPerMinute: -1 }, /rateLimitPerMinute 必须是 ≥0 的有限数字/],
    [{ requireMention: 'true' }, /requireMention 必须是布尔值/],
    [{ host: 123 }, /host 必须是字符串/],
    [{ adminUsers: '10001' }, /adminUsers 必须是字符串数组/],
    [{ adminUsers: ['10001', 2] }, /adminUsers 必须是字符串数组/],
    [{ notices: [] }, /notices 必须是对象/],
    [{ notices: { newSession: true } }, /未知 notice 键 "newSession"/],
    [{ notices: { queue: 1 } }, /notices\.queue 必须是布尔值或字符串/],
  ]
  for (const [patch, pattern] of invalid) assert.throws(() => settings.validatePatch(patch), pattern, JSON.stringify(patch))

  // 多问题同批：整单拒绝并保留所有 issue（notices 部分不能漏进 clean 后被当作有效写入）。
  assert.throws(() => settings.validatePatch({ port: 70000, notices: { queue: 1 } }), error => {
    assert.match(String(error.message), /port 必须是/)
    assert.match(String(error.message), /notices\.queue 必须是/)
    return error.code === 'onebot-settings/bad-request'
  })
})
