// DSH main-session memory tool adapter.
// It validates model-facing schema keys and owns host registration/disposal only.
// Execution, current-turn checks and private-read authorization stay with callers.
const TOOL_KEY = /^[a-zA-Z0-9_-]{1,64}$/
const TOOL_NAMES = new Set([
  'dafeiyu_remember',
  'dafeiyu_memory_recall',
  'dafeiyu_life_recall',
])

export function registerMainSessionMemoryTool({agent, spec, disposers}) {
  if (!spec || !TOOL_NAMES.has(spec.name)) throw new TypeError('unsupported main-session memory tool')
  if (!Array.isArray(disposers)) throw new TypeError('main-session memory tool disposers are required')
  for (const key of Object.keys(spec.parameters || {})) {
    if (!TOOL_KEY.test(key)) throw new Error('长期记忆工具 schema 参数名不兼容：' + key)
  }
  const off = agent?.ctx?.tools?.register?.(spec)
  if (typeof off === 'function') disposers.push(off)
  return spec
}
