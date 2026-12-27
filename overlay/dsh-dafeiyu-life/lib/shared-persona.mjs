// 小满 · 统一人设文件读取器（life 与全局 persona 插件共用同一个 Markdown 文件）。
// 文件格式：
//   # 人设：小满
//   ...核心人设正文...
//   ## 世界观与角色背景
//   ...角色背景...
// life 用 core 作为 personaPrompt、lore 作为 characterLore；全局 persona 插件直接读整份文件。
import fs from 'node:fs'
import path from 'node:path'

const LORE_MARKER = /^##\s*世界观与角色背景\s*$/m
const TITLE_MARKER = /^#\s*人设[：:]\s*小满\s*$/m

export function parseSharedPersona(raw) {
  const full = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  if (!full) return null
  const marker = LORE_MARKER.exec(full)
  let core = marker ? full.slice(0, marker.index).trim() : full
  const lore = marker ? full.slice(marker.index + marker[0].length).trim() : ''
  // 去掉全文标题；life 自己会加【核心人设（主人设置）】标题。
  const title = TITLE_MARKER.exec(core)
  if (title && title.index === 0) core = core.slice(title[0].length).trim()
  if (!core) return null
  return Object.freeze({ full, core, lore })
}

export function readSharedPersona(file) {
  try {
    const resolved = path.resolve(String(file || ''))
    const parsed = parseSharedPersona(fs.readFileSync(resolved, 'utf8'))
    return parsed ? { ok: true, file: resolved, ...parsed } : { ok: false, file: resolved, reason: 'empty-persona-file' }
  } catch (error) {
    return { ok: false, file: String(file || ''), reason: String(error?.code || error?.message || error).slice(0, 100) }
  }
}

export const __test = { parseSharedPersona, readSharedPersona }
