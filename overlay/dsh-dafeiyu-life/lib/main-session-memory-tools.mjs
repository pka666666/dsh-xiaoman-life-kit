// DSH main-session memory tool adapter.
// Owns host tool presentation and registration only; authorization and memory
// operations are supplied by the compatibility/application layer.
export function createMainSessionMemoryToolAdapter({ boundedJson }) {
  if (typeof boundedJson !== 'function') throw new TypeError('main-session memory tools require boundedJson')

  const TOOL_KEY = /^[a-zA-Z0-9_-]{1,64}$/
  const TOOL_NAMES = new Set([
    'dafeiyu_remember',
    'dafeiyu_memory_recall',
    'dafeiyu_life_recall',
  ])

  const MAIN_SESSION_OUTPUT = {
    schema: { type: 'object', properties: {}, additionalProperties: true },
    render: (_args, value) => [{
      type: 'text',
      text: (() => {
        try { return boundedJson(value ?? {ok: false, error: '工具没有返回结果'}, 16000) }
        catch { return '{"ok":false,"error":"工具结果无法序列化"}' }
      })(),
    }],
  }

  const LIFE_RECALL_OUTPUT = {...MAIN_SESSION_OUTPUT, render: (args, value) => {
    if (value?.recallPage === true || value?.associationCandidate) {
      const raw = JSON.stringify(value)
      return [{
        type: 'text',
        text: raw.length <= 16000
          ? raw
          : JSON.stringify({ok: false, reason: value?.associationCandidate ? 'association-render-budget-exceeded' : 'detail-render-budget-exceeded', note: '本次未交付证据，请降低回忆预算后重试。'}),
      }]
    }
    return MAIN_SESSION_OUTPUT.render(args, value)
  }}

  const registerMainSessionMemoryTool = ({agent, spec, disposers}) => {
    if (!spec || !TOOL_NAMES.has(spec.name)) throw new TypeError('unsupported main-session memory tool')
    if (!Array.isArray(disposers)) throw new TypeError('main-session memory tool disposers are required')
    for (const key of Object.keys(spec.parameters || {})) {
      if (!TOOL_KEY.test(key)) throw new Error('长期记忆工具 schema 参数名不兼容：' + key)
    }
    const off = agent?.ctx?.tools?.register?.(spec)
    if (typeof off === 'function') disposers.push(off)
    return spec
  }

  return {MAIN_SESSION_OUTPUT, LIFE_RECALL_OUTPUT, TOOL_KEY, registerMainSessionMemoryTool}
}
