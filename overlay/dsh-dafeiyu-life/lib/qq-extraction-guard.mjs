// 小满 · QQ 主人私聊语义提炼的保守守门（纯函数，可离线回放测试）。
//
// 规则（借鉴"原文证据 + 结构化输出"的思路，独立实现）：
// 1. 模型只能输出严格 JSON 对象；形状不对直接丢弃；
// 2. 每条 memory 必须带 evidence，且 evidence 必须是主人原话（清洗、压缩空白后）的**连续子串**；
//    出现在小满自己的回复里、或只是字面相似/二 gram 重叠的，都不算依据；
// 3. 记忆正文必须是陈述句（非问句）、长度 8–120；没有 evidence 的一律拒绝；
// 4. mood 只接受固定枚举与 1–3 的整数强度；episodeSummary 必须与对话有足够词面重叠。

export const OWNER_MOODS = new Set(['joyful', 'curious', 'warm', 'calm', 'tired', 'sad', 'irritated', 'neutral'])
export const EXTRACTION_LIMITS = Object.freeze({ maxMemories: 2, memoryChars: 120, evidenceChars: 160, summaryChars: 150 })

export const cleanExtractionText = (v, n = 600) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
/** 子串匹配用的规范化：清洗 + 去首尾引号/标点空白，不改动内部字序。 */
export function normalizeEvidenceSource(raw) {
  return cleanExtractionText(raw, 1600).replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '').trim()
}
export function normalizeEvidence(raw) {
  return normalizeEvidenceSource(raw).replace(/[，。！？、；：,.!?;:\s]+$/g, '').trim()
}
export function stripFence(raw) {
  return String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
}
export function terms(s) {
  const out = new Set(); const v = String(s || '').toLowerCase()
  for (const x of v.match(/[a-z0-9]{3,}/g) || []) out.add(x)
  for (const p of v.match(/[\p{Script=Han}]{2,}/gu) || []) for (let i = 0; i < p.length - 1; i++) out.add(p.slice(i, i + 2))
  return out
}
export function overlapCount(a, b) {
  const A = terms(a), B = terms(b); let n = 0
  for (const x of A) if (B.has(x)) n++
  return n
}

/** 解析模型返回：严格 JSON 对象，多余字段忽略但顶层必须是对象。 */
export function parseExtractionResponse(raw) {
  let parsed
  try { parsed = JSON.parse(stripFence(raw)) } catch { return { ok: false, reason: 'bad-json' } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'bad-shape' }
  return { ok: true, value: parsed }
}

/**
 * 校验一条待写入的稳定记忆。只有 evidence 是主人原话的连续子串才放行。
 * @returns {{ok:true, text:string, evidence:string, importance:number, tags:string[]} | {ok:false, reason:string}}
 */
export function verifyMemoryEvidence(item, ownerText) {
  if (!item || typeof item !== 'object') return { ok: false, reason: 'not-object' }
  const text = cleanExtractionText(item.text, EXTRACTION_LIMITS.memoryChars)
  if (text.length < 8 || /[?？]$/.test(text)) return { ok: false, reason: 'bad-memory-text' }
  const evidence = normalizeEvidence(item.evidence)
  if (evidence.length < 4 || evidence.length > EXTRACTION_LIMITS.evidenceChars) return { ok: false, reason: 'missing-or-bad-evidence' }
  const source = normalizeEvidenceSource(ownerText)
  if (!source || !source.includes(evidence)) return { ok: false, reason: 'evidence-not-in-owner-text' }
  const importance = Math.max(0.35, Math.min(0.8, Number(item.importance) || 0.55))
  const rawTags = Array.isArray(item.tags) ? item.tags : []
  const tags = rawTags.map(t => cleanExtractionText(t, 8)).filter(Boolean).slice(0, 2)
  return { ok: true, text, evidence, importance, tags }
}

/** 校验 mood：未知枚举/非法强度/过长理由一律忽略（fail-closed，返回 null）。 */
export function validateMood(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (!OWNER_MOODS.has(raw.mood)) return null
  const intensity = Math.round(Number(raw.intensity))
  if (!Number.isFinite(intensity) || intensity < 1 || intensity > 3) return null
  return { mood: raw.mood, intensity, reason: cleanExtractionText(raw.reason, 40) }
}

/** 摘要：12–150 字、非问句、与主人原话或回复有 >=3 个词面重叠（只作经历备注，不直接进长期记忆）。 */
export function validateEpisodeSummary(rawSummary, user, reply) {
  const summary = cleanExtractionText(rawSummary, EXTRACTION_LIMITS.summaryChars)
  if (summary.length < 12 || /[?？]$/.test(summary)) return ''
  if (overlapCount(summary, String(user || '') + ' ' + String(reply || '')) < 3) return ''
  return summary
}

export const __test = { normalizeEvidence, normalizeEvidenceSource }
