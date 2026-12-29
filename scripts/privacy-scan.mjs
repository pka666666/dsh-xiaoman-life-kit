#!/usr/bin/env node
// 发布前隐私/凭据扫描：只读仓库文件，不发网络请求。借鉴成熟项目的"发布前隐私扫描"实践，独立实现。
//
// 用法：
//   node scripts/privacy-scan.mjs            # 扫描仓库工作树（跳过 .git / node_modules / reference / 备份）
//   node scripts/privacy-scan.mjs --json     # 机读输出
//   node scripts/privacy-scan.mjs --list     # 同时列出本次扫描的文件数
// 退出码：0 无命中；1 有命中；2 执行错误。
import fs from 'node:fs'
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

export function assertNoSymlink(entry, full) {
  if (entry.isSymbolicLink()) throw new Error('发现符号链接，无法保证扫描范围完整: ' + full)
}

export function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    // Never follow links outside the repository, and never silently omit them.
    assertNoSymlink(entry, full)
    // A linked worktree's `.git` is a pointer file, not a directory. Like a
    // normal `.git` directory it is repository metadata, not source, so skip
    // it (and the other metadata/dependency directories) only after the
    // symlink check above has failed closed.
    if (SKIP_DIRS.has(entry.name)) continue
    if (entry.isDirectory()) {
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

function isCompactCalendarDate(value) {
  if (!/^20\d{6}$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(4, 6))
  const day = Number(value.slice(6, 8))
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

// Verified public Actions URLs identify run/job records, not QQ accounts.
// Exempt only digit spans inside the exact repository route, never other
// numbers on the same line, query params, or lookalike hosts.
function isGitHubActionsId(line,index,value){
  const pattern=/https:\/\/github\\.com\/pka666666\/dsh-xiaoman-life-kit\/actions\/runs\/([1-9]\\d{6,11})(?:\/job\/([1-9]\\d{6,11})|\/artifacts\/([1-9]\\d{6,11}))?(?=$|[\\s)>"'])/g
  for(const m of line.matchAll(pattern)){
    const runStart=m.index+m[0].indexOf('/runs/')+6
    const jobStart=m[2]?m.index+m[0].lastIndexOf('/job/')+5:-1
    const artifactStart=m[3]?m.index+m[0].lastIndexOf('/artifacts/')+11:-1
    if(index===runStart&&value===m[1]||index===jobStart&&value===m[2]||index===artifactStart&&value===m[3])return true
  }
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
        // Compact YYYYMMDD date tokens in dated document/branch references are not QQ IDs.
        if (rule.id === 'numeric-qq-in-docs' && isCompactCalendarDate(m[1] ?? m[0])) continue
        if (rule.id === 'numeric-qq-in-docs' && isGitHubActionsId(line,m.index,m[1] ?? m[0])) continue
        // 文档里明确写成占位/示例的片段不报
        if (rule.id === 'numeric-qq-in-docs' && /(?:示例|占位|placeholder|example|fake|虚构|测试)/i.test(line)) continue
        findings.push({ rule: rule.id, description: rule.description, file: rel.replaceAll('\\', '/'), line: i + 1, match: String(m[0]).slice(0, 24) + (String(m[0]).length > 24 ? '…' : '') , length: String(m[0]).length })
      }
    }
  }
  return findings
}

// Read failures are not clean scan results: callers must fail closed.
export function scanFile(rel, file, readFile = fs.readFileSync) {
  try {
    const text = readFile(file, 'utf8')
    if (text.includes('\u0000')) return { findings: [], error: null, skipped: true }
    return { findings: scanText(rel, text), error: null, skipped: false }
  } catch (error) {
    return { findings: [], error: { file: rel.replaceAll('\\', '/'), message: String(error?.message || error) }, skipped: false }
  }
}

function main() {
  try {
    // 扫描器自己的离线自测文件只含故意构造的假命中串，属于已核实的精确豁免。
    const SELF_TEST = path.join(repoRoot, 'test', 'privacy-scan.test.mjs')
    const files = walk(repoRoot).filter(f => TEXT_EXT.has(path.extname(f).toLowerCase()) && path.resolve(f) !== SELF_TEST)
    const findings = [], errors = []
    for (const file of files) {
      const rel = path.relative(repoRoot, file)
      const result = scanFile(rel, file)
      findings.push(...result.findings)
      if (result.error) errors.push(result.error)
    }
    const summary = { ok: findings.length === 0 && errors.length === 0, scannedFiles: files.length, findings, errors }
    if (args.has('--json')) { console.log(JSON.stringify(summary, null, 2)) }
    else {
      if (args.has('--list')) console.log(`扫描了 ${files.length} 个文本文件（跳过 .git / node_modules / reference / 备份）`)
      if (findings.length) {
        console.log(`privacy-scan: 发现 ${findings.length} 处命中（请人工确认；真实凭据请先轮换）：`)
        for (const f of findings) console.log(`  [${f.rule}] ${f.file}:${f.line}  ${f.description}  -> ${f.match}`)
      }
      if (errors.length) {
        console.error(`privacy-scan: 有 ${errors.length} 个文件未能读取，扫描不完整：`)
        for (const e of errors) console.error(`  [read-error] ${e.file}: ${e.message}`)
      }
      if (!findings.length && !errors.length) console.log('privacy-scan: 未发现本机路径、私钥、高置信令牌或疑似真实账号。')
    }
    process.exit(errors.length ? 2 : findings.length ? 1 : 0)
  } catch (error) {
    console.error('privacy-scan 执行失败: ' + (error?.stack || error))
    process.exit(2)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
