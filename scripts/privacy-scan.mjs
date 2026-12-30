#!/usr/bin/env node
// 发布前隐私/凭据扫描：只读仓库文件，不发网络请求。借鉴成熟项目的"发布前隐私扫描"实践，独立实现。
//
// 用法：
//   node scripts/privacy-scan.mjs            # 扫描仓库工作树（跳过 .git / node_modules / reference / 备份）
//   node scripts/privacy-scan.mjs --json     # 机读输出
//   node scripts/privacy-scan.mjs --list     # 同时列出本次扫描的文件数
// 退出码：0 无命中；1 有命中；2 执行错误。
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const SKIP_DIRS = new Set(['.git', 'node_modules', 'reference', 'dist', 'coverage', 'life-kit-backup'])
const TEXT_EXT = new Set(['.md', '.mjs', '.js', '.cjs', '.json', '.jsonc', '.yml', '.yaml', '.txt', '.ps1', '.bat', '.cmd', '.sh', '.html', '.css', '.toml', '.example', ''])

export const RULES = [
  { id: 'windows-user-path', description: '本机用户目录绝对路径', re: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`<>]+/g, scope: 'all' },
  { id: 'private-key', description: '私钥头', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g, scope: 'all' },
  { id: 'api-token', description: '高置信 API 令牌形态', re: /\b(?:sk-[A-Za-z0-9_-]{24,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{20,})\b/g, scope: 'all' },
  { id: 'credential-assignment', description: '凭据字段被赋了非占位长值', re: /\b(?:accessToken|consoleToken|api[_-]?key|api[_-]?secret|client[_-]?secret|password|passwd|secret[_-]?key)\b\s*[:=]\s*["'`]([A-Za-z0-9_\-./+=]{16,})["'`]/gi, scope: 'all',
    allow: value => /^(?:your|example|placeholder|changeme|xxxx|<|\$\{|process\.env|test|fake|dummy)/i.test(value) || /^[xX*.-]+$/.test(value) },
  { id: 'credential-in-url', description: '带账号密码的 URL', re: /\bhttps?:\/\/[^/\s:@"'`]+:[^/\s@"'`]+@[^\s"'`]+/g, scope: 'all' },
  { id: 'numeric-qq-in-docs', description: '文档/示例里的疑似真实 QQ 号或群号（应为占位符）', re: /(?<![A-Za-z0-9_.])([1-9]\d{6,11})(?![A-Za-z0-9_.])/g, scope: 'docs-only' },
]
const DOC_EXT = new Set(['.md', '.txt', '.json', '.example', '.yml', '.yaml'])

// 文档归档后，原本未扫描的锁定设计日期/批次、历史分支日期及两项毫秒配置进入 docs 检查。
// 仅允许人工核实的 13 个非账号数字位置：路径 + 整行 SHA-256 + 原数值 + UTF-16 列。
// 不豁免文件、整行或其他规则；修改任意字符、出现新数字、移动到其他文件时重新报出。
// 不对日期/时长形态作通用豁免，也不修改锁定原件或历史报告。
const VERIFIED_DOC_NUMBERS = [
  ["docs/archive/2026-12-29/audits/T01_BASELINE_AUDIT_20261229.md", "f06dacf4fe3c0bb4387bbd8c669175442d365d11cc956a914b962bce641e816f", "20261229", 10],
  ["docs/archive/2026-12-29/audits/T01_BASELINE_AUDIT_20261229.md", "5f647facd08456bb863f54cb36d143cd35fee0522e48a5c23a0433d90c98a7f1", "20261229", 34],
  ["docs/archive/2026-12-29/handoffs/小满-03-项目进度与执行交接.md", "6527db1a434d57f4b6ae4c5351cf9bb565ebe2d744a0d2934d8ab022074ca27b", "20261229", 38],
  ["docs/archive/2026-12-29/handoffs/小满-03-项目进度与执行交接.md", "8e0bb720b3d0f0864694f98a4c50c3abb9ad3cbc428e1f952b29b3d3cc9b783f", "20261229", 63],
  ["docs/archive/releases/CHANGELOG.md", "c1904d54d3d741ca9185435e30a1440f6b9eeedba52615eda40c2e41a0aae5a1", "1800000", 779],
  ["docs/archive/releases/CHANGELOG.md", "4408ef5b5277fdc7a69e7c570c1f777f3e598855324376fe43b7888fcb387f17", "86400000", 701],
  ["docs/archive/releases/CHANGELOG.md", "7b793c108e50a45d294ceb6d83c73e182d70375d20b8007bc3d8799001663002", "20261227", 269],
  ["docs/current/design/小满-01-总体架构设计.md", "5fc4a39c3c04300420e6b9b9eed5c3b24cbef4ad4f7a533fd7a896d5e6f0dd70", "20261229", 19],
  ["docs/current/design/小满-02-整体任务与验收.md", "dc8690cf08fc69033f282b9125e68da0dc18f3e783848a042bf633e431dc9ccb", "20261229", 19],
  ["docs/current/design/小满-02-整体任务与验收.md", "baf3dc25bd86dd3b09be70c1f54113ab76da58176420e4a63774b9ef7b631291", "20261229", 14],
  ["docs/current/design/小满-04-分层架构与模块化改造实施规范.md", "6ff044bc03ea5bcb5ffea42dfe52148623ed89c4ca327cf4573973e1713d224e", "20261229", 12],
  ["docs/current/design/设计基线锁定记录.md", "f5ef1dca13e89babb9506fd83bc22bd162b7779a7902bc9224b2b5b3f7aaadb0", "20261229", 10],
  ["docs/current/design/设计基线锁定记录.md", "de70cdfc7bf76f50cc6e2d83860ed2a662d7ff86143dbcb6c20d2beb3a81e3a7", "20261229", 33],
]

function isVerifiedDocNumber(rel, line, match) {
  const file = rel.replaceAll('\\', '/')
  const candidates = VERIFIED_DOC_NUMBERS.filter(([p, , number, index]) =>
    p === file && number === match[0] && index === match.index)
  if (!candidates.length) return false
  const digest = createHash('sha256').update(line, 'utf8').digest('hex')
  return candidates.some(([, hash]) => hash === digest)
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(full, out)
    } else if (entry.isFile()) out.push(full)
  }
  return out
}

function isDocsPath(rel) {
  // 统一成 POSIX 分隔符：Windows 上 path.relative 产出反斜杠，否则 docs/示例的 QQ 号规则永远不会生效。
  const lower = rel.replaceAll('\\', '/').toLowerCase()
  if (lower.startsWith('examples/') || lower === 'readme.md' || lower.startsWith('docs/')) return true
  return false
}

export function scanText(rel, text) {
  const findings = []
  const docsOnly = isDocsPath(rel)
  const lines = text.split(/\r?\n/)
  for (const rule of RULES) {
    if (rule.scope === 'docs-only' && !docsOnly) continue
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line.length > 20000) continue // 压缩后的单行资源不扫，避免误报和卡顿
      rule.re.lastIndex = 0
      let m
      while ((m = rule.re.exec(line)) !== null) {
        if (rule.allow && rule.allow(m[1] ?? m[0])) continue
        // 文档里明确写成占位/示例的片段不报
        if (rule.id === 'numeric-qq-in-docs' && /(?:示例|占位|placeholder|example|fake|虚构|测试)/i.test(line)) continue
        if (rule.id === 'numeric-qq-in-docs' && isVerifiedDocNumber(rel, line, m)) continue
        findings.push({ rule: rule.id, description: rule.description, file: rel.replaceAll('\\', '/'), line: i + 1, match: String(m[0]).slice(0, 24) + (String(m[0]).length > 24 ? '…' : '') , length: String(m[0]).length })
      }
    }
  }
  return findings
}

function main() {
  try {
    // 扫描器自己的离线自测文件只含故意构造的假命中串，属于已核实的精确豁免。
    const SELF_TEST = path.join(repoRoot, 'test', 'privacy-scan.test.mjs')
    const files = walk(repoRoot).filter(f => TEXT_EXT.has(path.extname(f).toLowerCase()) && path.resolve(f) !== SELF_TEST)
    const findings = []
    for (const file of files) {
      const rel = path.relative(repoRoot, file)
      let text
      try { text = fs.readFileSync(file, 'utf8') } catch { continue }
      if (text.includes('\u0000')) continue
      findings.push(...scanText(rel, text))
    }
    const summary = { ok: findings.length === 0, scannedFiles: files.length, findings }
    if (args.has('--json')) { console.log(JSON.stringify(summary, null, 2)) }
    else {
      if (args.has('--list')) console.log(`扫描了 ${files.length} 个文本文件（跳过 .git / node_modules / reference / 备份）`)
      if (!findings.length) console.log('privacy-scan: 未发现本机路径、私钥、高置信令牌或疑似真实账号。')
      else {
        console.log(`privacy-scan: 发现 ${findings.length} 处命中（请人工确认；真实凭据请先轮换）：`)
        for (const f of findings) console.log(`  [${f.rule}] ${f.file}:${f.line}  ${f.description}  -> ${f.match}`)
      }
    }
    process.exit(findings.length ? 1 : 0)
  } catch (error) {
    console.error('privacy-scan 执行失败: ' + (error?.stack || error))
    process.exit(2)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
