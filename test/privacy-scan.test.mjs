// 离线测试：发布前隐私扫描的命中与放行规则。
import test from 'node:test'
import assert from 'node:assert/strict'
import path, { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { scanText, scanFile, assertNoSymlink, walk } = await import(pathToFileURL(path.join(repoRoot, 'scripts', 'privacy-scan.mjs')).href)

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
  assert.deepEqual(scanText('docs/x.md', '报告日期 20261229，文件名 T03_AUDIT_20261229.md'), [])
  assert.ok(scanText('docs/x.md', '疑似 QQ 号 20261340').some(f => f.rule === 'numeric-qq-in-docs'))
  // Windows 的 path.relative 用反斜杠：docs 判定必须先归一，否则 docs 规则整条失效。
  assert.ok(scanText('docs\\x.md', '真实群号 123456789 在文档里未脱敏').some(f => f.rule === 'numeric-qq-in-docs'))
  assert.deepEqual(scanText('examples/x.json', '{"owner": 123456789, "note": "示例占位"}'), [])
})


test('隐私扫描：仅精确 GitHub Actions run/job URL 数字段不误报',()=>{
  const url='https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648/job/162434797703'
  assert.deepEqual(scanText('docs/a.md','[CI]( '+url+' )'),[])
  assert.deepEqual(scanText('docs/a.md',url+' QQ 123456789').map(x=>x.match),['123456789'])
  assert.equal(scanText('docs/a.md',url.replace('github.com','github.com.bad')).length,2)
  assert.deepEqual(scanText('docs/a.md',url+'?qq=123456789').map(x=>x.match),['123456789'])
  const artifact='https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52540707365/artifacts/18153585673'
  assert.deepEqual(scanText('docs/a.md','[双图归档]('+artifact+')'),[])
  assert.deepEqual(scanText('docs/a.md',artifact+'?qq=123456789').map(x=>x.match),['123456789'])
  assert.equal(scanText('docs/a.md',artifact.replace('github.com','github.com.bad')).length,2)
})
test('隐私扫描：文件读取失败必须作为不完整扫描返回，不能静默视为通过', () => {
  const result = scanFile('docs/unreadable.md', 'ignored', () => { throw new Error('access denied') })
  assert.deepEqual(result.findings, [])
  assert.equal(result.skipped, false)
  assert.equal(result.error.file, 'docs/unreadable.md')
  assert.match(result.error.message, /access denied/)
})


test('隐私扫描：符号链接必须失败关闭，不能静默跳过或跟随仓库外目标', () => {
  assert.throws(() => assertNoSymlink({ isSymbolicLink: () => true }, 'docs/external-link'), /符号链接/)
  assert.doesNotThrow(() => assertNoSymlink({ isSymbolicLink: () => false }, 'docs/ordinary-file.md'))
})

test('隐私扫描：链接工作区的 .git 指针文件属于仓库元数据，不进入扫描范围', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-privacy-walk-'))
  try {
    writeFileSync(join(dir, '.git'), 'gitdir: C:/Users/someone/repo/.git/worktrees/ab\n')
    writeFileSync(join(dir, 'README.md'), '# ok\n')
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs', 'note.md'), 'hello\n')
    const files = walk(dir).map(file => path.relative(dir, file).replaceAll('\\', '/')).sort()
    assert.deepEqual(files, ['README.md', 'docs/note.md'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('隐私扫描：链接 worktree 的 .git 指针文件按仓库元数据跳过', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-privacy-walk-'))
  try {
    mkdirSync(path.join(dir, 'src'))
    writeFileSync(path.join(dir, '.git'), 'gitdir: ../../repo/.git/worktrees/example\n')
    writeFileSync(path.join(dir, 'src', 'a.js'), 'export const ok = 1\n')
    const found = walk(dir).map(file => path.relative(dir, file).replaceAll('\\', '/'))
    assert.deepEqual(found, ['src/a.js'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
