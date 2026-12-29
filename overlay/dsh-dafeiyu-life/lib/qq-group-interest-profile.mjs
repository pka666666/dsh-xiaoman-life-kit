import { listLifeInterests, normalizeCoreInterestTopics } from './life-interests.mjs'

/**
 * Life 的当前兴趣 → 群聊触发词表。只读 Life 自己的兴趣档案，不保存另一份固定词表。
 * 主人设定的核心兴趣与 Life 已形成的稳定兴趣按“非常感兴趣”档；
 * 仍在形成中的兴趣按“一般感兴趣”档。淡出与来源未核验的旧证据不参与触发。
 */
export function buildLifeGroupInterestProfile({ coreTopics = [], learned = [] } = {}) {
  const high = normalizeCoreInterestTopics(coreTopics).slice(0, 24)
  const highKeys = new Set(high.map(x => x.toLowerCase()))
  const normal = []
  const normalKeys = new Set()
  for (const row of Array.isArray(learned) ? learned : []) {
    const stage = String(row?.stage || '')
    if (stage !== 'stable' && stage !== 'growing' && stage !== 'emerging') continue
    const topic = normalizeCoreInterestTopics([row?.topic])[0]
    if (!topic) continue
    const key = topic.toLowerCase()
    if (highKeys.has(key)) continue
    if (stage === 'stable') {
      highKeys.add(key)
      if (high.length < 24) high.push(topic)
      continue
    }
    if (normalKeys.has(key) || normal.length >= 24) continue
    normalKeys.add(key)
    normal.push(topic)
  }
  return {
    source: 'life',
    high,
    normal: normal.filter(x => !highKeys.has(x.toLowerCase())),
  }
}

export function readLifeGroupInterestProfile({ dataDir, getConfig = () => ({}), refreshConfig, now = Date.now } = {}) {
  const empty = { source: 'life', high: [], normal: [] }
  try { refreshConfig?.() } catch { /* 配置读取失败时按无兴趣词处理，仍可被名字触发 */ }
  let cfg = {}
  try { cfg = getConfig?.() || {} } catch { return empty }
  if (cfg.masterEnabled === false) return empty
  const at = Number(typeof now === 'function' ? now() : now) || Date.now()
  let learned = []
  try { learned = listLifeInterests(dataDir, at) } catch { /* 兴趣档案暂不可用时只保留名字触发 */ }
  return buildLifeGroupInterestProfile({ coreTopics: cfg.coreInterestTopics, learned })
}
