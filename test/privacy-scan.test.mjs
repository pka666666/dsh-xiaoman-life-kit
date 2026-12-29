// 离线测试：发布前隐私扫描的命中与放行规则。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { scanText } = await import(pathToFileURL(path.join(repoRoot, 'scripts', 'privacy-scan.mjs')).href)

test('隐私扫描：本机路径、私钥、API 令牌、凭据赋值、带密码 URL 都命中', () => {
  assert.ok(scanText('docs/x.md', 'profile at C:\\Users\\someone\\.dsh\\profiles\\desktop').some(f => f.rule === 'windows-user-path'))
  assert.ok(scanText('scripts/x.mjs', 'const k = "-----BEGIN PRIVATE KEY-----"').some(f => f.rule === 'private-key'))
  assert.ok(scanText('scripts/x.mjs', 'const k = "sk-' + 'a'.repeat(32) + '"').some(f => f.rule === 'api-token'))
  assert.ok(scanText('scripts/x.mjs', 'accessToken: "abcdefghijklmnop1234"').some(f => f.rule === 'credential-assignment'))
  assert.ok(scanText('scripts/x.mjs', 'url = "https://bob:s3cretpass@example.com/x"').some(f => f.rule === 'credential-in-url'))
})

test('隐私扫描：占位符、空值、测试环境变量、文档里的 GitHub 用户名数字不误报', () => {
  const clean = [
    'accessToken: ""',
    'accessToken: "<YOUR_TOKEN>"',
    'apiKey = process.env.API_KEY',
    'password: "changeme"',
    'https://github.com/owner/repo841859784',
    'docs say: use placeholder like <OWNER_QQ> and <GROUP_ID>',
  ].join('\n')
  assert.deepEqual(scanText('docs/x.md', clean), [])
  // 数字 QQ 只在 docs/examples 范围检查；测试夹具和源码里的假号不报
  assert.deepEqual(scanText('test/x.test.mjs', 'const d = "dm:100010001"'), [])
  assert.ok(scanText('docs/x.md', '真实群号 123456789 在文档里未脱敏').some(f => f.rule === 'numeric-qq-in-docs'))
  // Windows 的 path.relative 用反斜杠：docs 判定必须先归一，否则 docs 规则整条失效。
  assert.ok(scanText('docs\\x.md', '真实群号 123456789 在文档里未脱敏').some(f => f.rule === 'numeric-qq-in-docs'))
  assert.deepEqual(scanText('examples/x.json', '{"owner": 123456789, "note": "示例占位"}'), [])
})

test('隐私扫描：文档里的日期批次号、带日期后缀的分支/文件名、毫秒配置值不误报为 QQ 号', () => {
  const calendarDates = [
    '> 设计基线：XM-20261229-A。本记录不修改第 01、02 册及其验收条件。',
    '**适用分支：`codex/xiaoman-r3-unified-20261229`**',
    '安装目录里新增的 `*.bak-before-task-receipt-20261227` 是自动备份。',
    '交付日期 20261230 不涉及账号。',
  ].join('\n')
  assert.deepEqual(scanText('docs/x.md', calendarDates), [])
  const durations = [
    '`asyncTasksTimeoutMs`（1800000）、`groupBackoffMaxMs`（86400000）。',
    '`maxBytes`（1048576）与 `timeoutMs`(120000) 都是默认值。',
  ].join('\n')
  assert.deepEqual(scanText('docs/x.md', durations), [])
  // 真实可疑号码仍要命中：独立数字、中文语境、带前缀符号但非日期形态
  assert.ok(scanText('docs/x.md', '管理员账号 345678901 未脱敏').some(f => f.rule === 'numeric-qq-in-docs'))
  assert.ok(scanText('docs/x.md', 'user=298765432').some(f => f.rule === 'numeric-qq-in-docs'))
  assert.ok(scanText('docs/x.md', '超时配置（3456789）异常').some(f => f.rule === 'numeric-qq-in-docs'))
})
