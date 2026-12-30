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

test('已核实的历史数字误报仅豁免原文精确位置，不豁免同形账号、文件或其他规则', async () => {
  const { readFileSync } = await import('node:fs')
  const cases = [
    ['docs/current/design/小满-01-总体架构设计.md', 3, '20261229'],
    ['docs/current/design/小满-02-整体任务与验收.md', 3, '20261229'],
    ['docs/current/design/小满-02-整体任务与验收.md', 248, '20261229'],
    ['docs/current/design/小满-04-分层架构与模块化改造实施规范.md', 4, '20261229'],
    ['docs/current/design/设计基线锁定记录.md', 3, '20261229'],
    ['docs/current/design/设计基线锁定记录.md', 5, '20261229'],
    ['docs/archive/2026-12-29/audits/T01_BASELINE_AUDIT_20261229.md', 4, '20261229'],
    ['docs/archive/2026-12-29/audits/T01_BASELINE_AUDIT_20261229.md', 11, '20261229'],
    ['docs/archive/2026-12-29/handoffs/小满-03-项目进度与执行交接.md', 3, '20261229'],
    ['docs/archive/2026-12-29/handoffs/小满-03-项目进度与执行交接.md', 36, '20261229'],
    ['docs/archive/releases/CHANGELOG.md', 14, '1800000'],
    ['docs/archive/releases/CHANGELOG.md', 16, '86400000'],
    ['docs/archive/releases/CHANGELOG.md', 68, '20261227'],
  ]
  const numeric = (file, content) => scanText(file, content).filter(f => f.rule === 'numeric-qq-in-docs')
  for (const [file, lineNo, number] of cases) {
    const line = readFileSync(path.join(repoRoot, file), 'utf8').split(/\r?\n/)[lineNo - 1]
    assert.ok(line.includes(number), file + ':' + lineNo)
    assert.deepEqual(numeric(file, line), [], file + ':' + lineNo)
    assert.deepEqual(numeric(file.replaceAll('/', '\\'), line), [])
    assert.ok(numeric('docs/unrelated.md', line).some(f => f.match === number))
    assert.ok(numeric(file, line + ' QQ 123456789').some(f => f.match === '123456789'))
    assert.ok(numeric(file, 'QQ ' + number).some(f => f.match === number))
    assert.ok(numeric(file, line + ' ').some(f => f.match === number))
    assert.ok(scanText(file, line + ' sk-' + 'a'.repeat(32)).some(f => f.rule === 'api-token'))
  }
})
