// 离线测试辅助：在临时目录里用最小桩模块承接 outbound.js 对上游兄弟模块的依赖，
// 以便直接导入 overlay 里真实的 outbound.js（发送后回查集成测试）。不复制任何上游源码、不联网。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const onebotLib = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')

export async function loadOutboundSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-kit-outbound-'))
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } })
  fs.copyFileSync(path.join(onebotLib, 'outbound.js'), path.join(dir, 'outbound.js'))
  fs.copyFileSync(path.join(onebotLib, 'group-send-recovery.js'), path.join(dir, 'group-send-recovery.js'))
  fs.mkdirSync(path.join(dir, 't2i'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'chat.js'), [
    'export const PLAIN_HEADER_RE = /^\\d{2}:\\d{2} .+$/',
    "export const PLAIN_INDENT = '　　'",
    'export function splitChatId(chatId) {',
    "  const s = String(chatId ?? ''); const i = s.indexOf(':');",
    "  if (i <= 0) return { kind: 'invalid', target: '' };",
    "  const kind = s.slice(0, i); const target = s.slice(i + 1);",
    "  return kind === 'group' || kind === 'private' ? { kind, target } : { kind: 'invalid', target: '' };",
    '}',
    'export const formatClock = () => "00:00"',
    'export const indentPlainBody = s => String(s ?? "")',
    'export const sanitizeNickname = s => String(s ?? "")',
    '',
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 'connection.js'), [
    'export class OneBotActionError extends Error {',
    '  constructor(message, retcode, wording) { super(String(message)); this.name = "OneBotActionError"; if (retcode !== undefined) this.retcode = retcode; if (wording !== undefined) this.wording = wording; }',
    '}',
    'export class OneBotNotConnectedError extends Error { constructor(message = "not connected") { super(message); this.name = "OneBotNotConnectedError"; } }',
    '',
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 'split.js'), [
    'export function extractForwardBlocks(text) { return { body: String(text ?? ""), nodes: [] }; }',
    'export function scanSensitive() { return []; }',
    'export function stripMarkdown(s) { return String(s ?? ""); }',
    '',
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 't2i', 'index.js'), 'export function renderTextImage() { throw new Error("t2i stub: not used in recovery test"); }\n')
  fs.writeFileSync(path.join(dir, 'errors.js'), 'export function describeError(e) { return String(e?.message ?? e); }\n')
  fs.writeFileSync(path.join(dir, 'trace.js'), 'export const TRACE_REASONS = new Proxy({}, { get: (_t, key) => String(key) });\n')
  const mod = await import(pathToFileURL(path.join(dir, 'outbound.js')).href)
  const rec = await import(pathToFileURL(path.join(dir, 'group-send-recovery.js')).href)
  return { ...mod, ...rec }
}
