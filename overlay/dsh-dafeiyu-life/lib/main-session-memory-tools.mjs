// DSH main-session memory tool adapter.
// It validates model-facing schema keys and owns host registration/disposal only.
// Execution, current-turn checks and private-read authorization stay with callers.
export const TOOL_KEY = /^[a-zA-Z0-9_-]{1,64}$/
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


// DSH schemas are presentation contracts. The corresponding execute callbacks
// remain application services supplied by the compatibility facade.
export function createMainSessionMemoryToolSchemas({ LIFE_RECALL_OUTPUT }) {
  return {
    remember: {name:'dafeiyu_remember',description:'保存一条值得长期记住的事实或自主经历。省略 memory_kind 时按 memory_category 自主选择明确事实或经历；浏览网页、学习技能、创作等自主经历须填写 memory_kind，只存简短摘要，不能冒充独立核验的经历。日常相处中值得记住的真实感受可以自主选择 experience；不要机械保存每轮闲聊、问题、模型推测或秘密。',parameters:{memory_kind:{type:'string',description:'可选：browsing=网页浏览、learning=技能学习、creation=创作、tool_use=工具使用、experience=其他自主经历；省略为普通语义记忆写入。自主记录不得带 fact_key 或 supersedes。'},memory_category:{type:'string',description:'可选：stable_profile=明确且相对稳定的事实；event=真实经历或非稳定认识。省略为 event，不以重要度推导；自主记录只能省略或选择 event。'},text:{type:'string',required:true,description:'主人明确表达的事实、真实经历或非稳定认识，或填写 memory_kind 时自己确实经历的简短摘要。新经历浅层摘要最多260字符；稳定事实沿用原协议。用陈述句，不保存疑问、原始网页、密码或推测。'},importance:{type:'number',description:'普通记忆 0~1，只表示重要度；自主记录仅 0~0.85，默认0.55。'},tags:{type:'array',items:{type:'string'},description:'可选自主标签；新经历最多6个、每个最多30字符，随经历遗忘。'},emotion_imprint:{type:'number',description:'可选0~1，仅真实新经历；根据自己对此次经历的真实情绪触动独立判断，不等同于重要度或当前心情。不清楚、无触动时省略或填0；不要为历史回忆补造情绪。'},supersedes:{type:'string',description:'可选：明确稳定事实修订时，填写已回忆的准确旧记忆 id 或完整原文，不使用大意猜测目标。'},fact_key:{type:'string',description:'会变化的稳定事实应填写稳定键，如 主人.称呼、主人.偏好.饮料、约定.旅行；同类更新必须复用同一个 key，不要把具体值写进键。'}},output:{schema:{type:'object',additionalProperties:true,properties:{ok:{type:'boolean'},message:{type:'string'}}},render(_a,v){return [{type:'text',text:v?.ok?'✓':'✗ '+String(v?.message||'没记住')}] }},},
    memoryRecall: {name:'dafeiyu_memory_recall',description:'只读查询跨 Session 长期记忆。要查询新写入的可衰减经历（含主人相处），请选择 memory_kind 对应经历类型或 all_self（全部自主经历）；显式分类回忆复用原预算和隐私范围。省略则在原预算内检索历史记忆、相关旧自主记录与当前可衰减的主人私有经历。',parameters:{memory_kind:{type:'string',description:'可选 browsing / learning / creation / tool_use / experience / all_self；明确指定时只用本地检索自主记录。'},query:{type:'string',required:true,description:'本轮正在讨论的人物、关系、经历或关键词（不带命令）'}},output:{schema:{type:'object',additionalProperties:false,properties:{ok:{type:'boolean'},context:{type:'string'},source:{type:'string'},choice:{type:'string'},fact:{type:'string'},ownerDiagnostic:{type:'object',additionalProperties:true},reason:{type:'string'},lifeAction:{type:'string'},message:{type:'string'},error:{type:'string'},associationCandidate:{type:'object',additionalProperties:true}}},render(_a,v){return v?.ok===false||v?.choice||v?.associationCandidate||v?.reason?.startsWith('life-private-read-')?LIFE_RECALL_OUTPUT.render(_a,v):[{type:'text',text:v?.source==='disabled'?'当前会话或轮次已变化，未交付读取结果':v?.context||'没有检索到相关长期记忆'}]}},},
    lifeRecall: {name:'dafeiyu_life_recall',description:'主人问“你还记得什么、之前经历过什么、我以前说过什么”或当前话题需要回忆时使用。只读查询大肥鱼身份级长期认识与可衰减经历记忆；不会读取其他 DSH 会话历史、私信正文或其他人的私人画像。明确询问某日或某段时间时，填写 recall_relative（today/yesterday/day_before_yesterday）、recall_day 或 recall_from_day 与 recall_to_day，并按语义选 recall_intent；回顾某日各类行动、不限定经历类型时可省略 recall_intent；不要只在 query 中写日期。普通事实先查询浅层；相似动作、动物、物体或场景的自然问法直接传 visual_query 反向召回（不要使用 bili_experience_recall 代替）；仅本主人主 Session 可返回私密历史观察，标为 private-session，不对外转述；确需某个已知 BV 的画面细节时传 detail_bvid，同一BV自动汇集当前有效片段；询问视频时间段时必须填 detail_start_ms 和 detail_end_ms（视频毫秒，含端点），先筛选再读取；第一次观察可传 detail_first_observation，或用真实 detail_memory_id。由模型理解选择条件，程序不从对话推断时间。hasMore 表示仍有未读取证据，可带相同目标、时间及顺序与 detail_cursor 继续；budget-too-small 时可提高本次读取预算。未返回不能说不存在。明确时间窗没有可用证据时，可能返回可选 revisitCandidate，候选 args 原样传入补看工具，仅供当前画面问题自主考虑，不用于补造过去。不联网，不自动补看。普通或视觉回忆返回 associationCandidate 时，只有你自主发现有意义的联系才可用其 token、类型与两段原文引句确认临时联想（不是新增事实或持久关系）；无意义直接继续聊天。',parameters:{association_token:{type:'string',description:'可选：本主人轮次刚返回的联想候选 token，确认时 query 填本轮回忆主题，不混用其他回忆参数'},association_type:{type:'string',description:'确认时选择 similarity/context/concept/contrast/temporal（时间关系须有实际证据）'},association_quote_a:{type:'string',description:'确认时第一段候选原文连续6~160字符'},association_quote_b:{type:'string',description:'确认时第二段候选原文连续6~160字符'},association_reason:{type:'string',description:'你理解的关联意义，8~240字符；只用于本次确认，不保存原文，不推断事实或因果'},query:{type:'string',required:true,description:'人物、话题、BV 号或想回忆的内容'},recall_intent:{type:'string',description:'可选：原回忆意图 topic_recall、activity_recall、conversation_recall、event_recall、fact_recall；按语义选择'},recall_relative:{type:'string',description:'可选：today/yesterday/day_before_yesterday，由宿主本机时区计算'},recall_day:{type:'string',description:'可选：具体日期 YYYY-MM-DD，与相对日期二选一'},recall_from_day:{type:'string',description:'可选：明确日期范围起始 YYYY-MM-DD，与 recall_to_day 同时填写'},recall_to_day:{type:'string',description:'可选：日期范围终点 YYYY-MM-DD，含当天，原协议最长31天'},limit:{type:'number',description:'经历最多返回几条，默认 8，最大 20'},visual_query:{type:'string',description:'可选：仅确需借助旧画面、动作或场景反向想起视频时使用，无需 BV'},detail_bvid:{type:'string',description:'仅在浅层不足且确需已有画面细节时填写真实 BV'},detail_memory_id:{type:'string',description:'可选：仅使用工具回执中的真实记忆 ID，限定某次经历'},detail_start_ms:{type:'number',description:'可选：视频时间范围起点（毫秒，如0），须和终点同时提供'},detail_end_ms:{type:'number',description:'可选：视频时间范围终点（毫秒，如20000）'},detail_first_observation:{type:'boolean',description:'可选：只读取当前仍清晰的最早一次视觉观察，非保证历史首次'},detail_order:{type:'string',description:'可选：earliest 按较早观察优先，recent 按较新观察优先；指定时间范围时按采样时间筛选'},detail_budget_bytes:{type:'number',description:'可选：本次深层证据字节预算，1024–12288，默认4096；按任务需要选择，并非模型剩余Token'},detail_cursor:{type:'string',description:'可选：上次返回的 nextCursor 原样传入，保持同一BV、观察ID、时间范围和顺序；预算可变'}},output:LIFE_RECALL_OUTPUT,},
  }
}


export function createMainSessionMemoryToolAdapter({ boundedJson }) {
  if (typeof boundedJson !== 'function') throw new TypeError('main-session memory tools require boundedJson')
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
  const schemas = createMainSessionMemoryToolSchemas({LIFE_RECALL_OUTPUT})
  return {MAIN_SESSION_OUTPUT, LIFE_RECALL_OUTPUT, TOOL_KEY, registerMainSessionMemoryTool, normalizeLifeRecallArgs, schemas}
}

// Normalize host-materialized optional fields before the private-read claim is
// constructed. This is argument parsing only; it never grants read authority.
export function normalizeLifeRecallArgs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const args = {...value}
  for (const key of ['association_token','association_type','association_quote_a','association_quote_b','association_reason','visual_query','detail_bvid','detail_memory_id','detail_cursor','detail_order','recall_intent','recall_relative','recall_day','recall_from_day','recall_to_day']) {
    if (args[key] === '') delete args[key]
  }
  for (const key of ['recall_intent','recall_relative','recall_day','recall_from_day','recall_to_day']) {
    if (args[key] === null) delete args[key]
  }
  if (args.detail_bvid === undefined && args.detail_memory_id === undefined && args.detail_cursor === undefined && args.detail_order === undefined && args.detail_first_observation !== true) {
    if (args.detail_first_observation === false) delete args.detail_first_observation
    if (args.detail_start_ms === 0 && args.detail_end_ms === 0) {
      delete args.detail_start_ms
      delete args.detail_end_ms
    }
    if (args.detail_start_ms === undefined && args.detail_end_ms === undefined && (args.detail_budget_bytes === 0 || args.detail_budget_bytes === 4096)) {
      delete args.detail_budget_bytes
    }
  }
  if (args.association_token && args.limit === 8) delete args.limit
  return args
}
