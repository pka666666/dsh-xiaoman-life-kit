// 离线 InboundPipeline 集成测试沙箱：复制真实入站实现，仅替换 OneBot/DSH 周边服务。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = path.resolve(here, '..', '..', 'overlay', 'dsh-onebot-qq', 'lib')

export async function loadInboundPipelineSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-kit-inbound-'))
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
  fs.copyFileSync(path.join(lib, 'inbound.js'), path.join(dir, 'inbound.js'))
  fs.copyFileSync(path.join(lib, 'group-followup.js'), path.join(dir, 'group-followup.js'))
  fs.copyFileSync(path.join(lib, 'xiaoman-qq-authority.js'), path.join(dir, 'xiaoman-qq-authority.js'))
  // inbound.js imports this real provenance helper; retain that dependency in the sandbox.
  fs.copyFileSync(path.join(lib, 'qq-agreement-owner-turn.js'), path.join(dir, 'qq-agreement-owner-turn.js'))

  const modules = {
    'media.js': 'export const extForInboundName = () => ".bin"\n',
    'stt.js': 'export const transcriptLabel = x => String(x ?? "")\n',
    'cq.js': `
      export const cqUnescape = x => String(x ?? "")
      export const detectExplicitMention = () => false
      export const detectMention = () => false
      export const detectWakeName = () => false
      export const parseMessage = (_segments, raw) => ({ text: String(raw ?? ""), media: [], replyId: undefined, forwardId: undefined })
      export const segmentText = (_segments, raw) => String(raw ?? "")
      export const stripLeadingBotMention = x => String(x ?? "")
    `,
    'gif-sheet.js': 'export const gifFramesNote = async () => ""\n',
    'chat.js': `
      export const RESTRICTED_PREFIX = "[restricted]"
      export const buildChatId = (kind, id) => kind + ":" + id
      export const buildDirectMessagePrefix = () => "[direct]"
      export const buildGroupMessagePrefix = () => "[group]"
      export const buildPlainDirectHeader = () => "[direct]"
      export const buildPlainGroupHeader = () => "[group]"
      export const classifyUserRole = (id, admins = []) => admins.map(String).includes(String(id)) ? "admin" : "member"
      export const dmAllowed = () => true
      export const groupAllowed = () => true
      export const sanitizeNickname = x => String(x ?? "")
      export const splitChatId = x => { const i = String(x).indexOf(":"); return { kind: String(x).slice(0, i), target: String(x).slice(i + 1) } }
      export const wrapPlainMessage = (_header, body) => String(body ?? "")
      export const wrapUserMessage = (body, id, nick, mid) => "<user_message>" + String(body ?? "") + "</user_message>"
    `,
    'notices.js': 'export const resolveNoticeText = (value, fallback) => typeof value === "string" ? value : fallback\n',
    'errors.js': 'export const describeError = e => String(e?.message ?? e)\n',
    'trace.js': 'export const currentTrace = () => undefined\nexport const TRACE_REASONS = new Proxy({}, { get: (_t, k) => String(k) })\n',
    'group-topic.js': 'export const formatImageObservations = () => ""\nexport const escapeEnvelopeText = raw => String(raw ?? "").replace(/</g, "‹").replace(/>/g, "›")\n',
  }
  for (const [name, source] of Object.entries(modules)) fs.writeFileSync(path.join(dir, name), source)
  return import(pathToFileURL(path.join(dir, 'inbound.js')).href)
}
