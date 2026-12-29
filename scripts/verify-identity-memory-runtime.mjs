#!/usr/bin/env node
// Native ESM integration check against the exact patched npm package unpacked by
// verify-patch-apply.mjs. Unlike the offline characterization test, this loads
// the real facade, kernel, adapter and every relative upstream dependency.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const packageRoot = path.resolve(process.argv[2] || '')
const facadePath = path.join(packageRoot, 'lib', 'long-term-memory.mjs')
if (!fs.existsSync(facadePath)) throw new Error('patched Life package is missing lib/long-term-memory.mjs')

const { createLongTermMemory, validateIdentityMemoryBackup } =
  await import(pathToFileURL(facadePath).href)
const { createIdentityMemoryStoreKernel } =
  await import(pathToFileURL(path.join(packageRoot, 'lib', 'identity-memory-store.mjs')).href)
assert.equal(typeof createLongTermMemory, 'function', 'facade must load through native ESM')
assert.equal(typeof validateIdentityMemoryBackup, 'function', 'public backup validator export must remain available')
const { executeMainSessionPrivateRead } = await import(pathToFileURL(path.join(packageRoot, 'lib', 'life-agent-read-runtime.mjs')).href)
assert.equal(typeof executeMainSessionPrivateRead, 'function', 'real private-read lifecycle helper must load')
const pluginEntry = await import(pathToFileURL(path.join(packageRoot, 'index.js')).href)
assert.equal(pluginEntry.name, 'dafeiyu-life', 'the real Life plugin entry module must load')
assert.equal(typeof pluginEntry.apply, 'function', 'the real Life plugin apply entry must remain exported')
assert.ok(Array.isArray(pluginEntry.inject) && pluginEntry.inject.includes('agents') && pluginEntry.inject.includes('systemPrompt'))

const makeAgent = id => {
  const eventHandlers = new Map()
  const tools = new Map()
  const prompts = new Map()
  const on = (map, key, value) => {
    const rows = map.get(key) || []
    rows.push(value)
    map.set(key, rows)
    return () => {
      const current = map.get(key) || []
      const next = current.filter(item => item !== value)
      if (next.length) map.set(key, next)
      else map.delete(key)
    }
  }
  const mountPrompt = spec => {
    prompts.set(spec.name, spec)
    return () => { if (prompts.get(spec.name) === spec) prompts.delete(spec.name) }
  }
  const ctx = {
    on: (event, handler) => on(eventHandlers, event, handler),
    tools: {
      register(spec) {
        tools.set(spec.name, spec)
        return () => { if (tools.get(spec.name) === spec) tools.delete(spec.name) }
      },
    },
    systemPrompt: { section: mountPrompt, context: mountPrompt },
  }
  return { id, ctx, eventHandlers, tools, prompts, session: { messages: [] } }
}

const createRuntime = ({ dataDir, agents, getSessionId, getRevision, authorizePrivateRead, captureRecallObservation, getRetriever, ownerAgreement }) => {
  fs.mkdirSync(dataDir, { recursive: true })
  return createLongTermMemory({
    dataDir,
    agents,
    getConfig: () => ({ mainSessionId: getSessionId(), dmOwnerUid: '123456' }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision: getRevision() }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    authorizePrivateRead,
    captureRecallObservation,
    getRetriever, ownerAgreement,
    defineTool: spec => spec,
    logger: { warn() {}, info() {} },
  })
}

const dispatch = (agent, event, payload) => {
  for (const handler of agent.eventHandlers.get(event) || []) handler(payload)
}
const requiredTools = ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-identity-memory-esm-'))

try {
  const first = makeAgent('session-a')
  const second = makeAgent('session-b')
  const agents = new Map([['session-a', first], ['session-b', second]])
  let sessionId = 'session-a'
  let revision = 1
  let scope = { accountTag: 'aaaaaaaaaaaaaaaa', epoch: 1 }
  let decisionMode = 'allow'
  let releaseDecision = null
  let privateReadCalls = 0
  const willingness = {
    decide: async () => {
      if (decisionMode === 'deny') return { ok: false, voluntary: true, action: 'skip' }
      if (decisionMode === 'pending') return new Promise(resolve => { releaseDecision = resolve })
      return { ok: true, candidateId: 'private-read', proof: { test: true } }
    },
    verify: () => ({ ok: true }),
    receipt: () => ({ ok: true }),
  }
  const authorizePrivateRead = ({ tool, args, ownerTurn, isCurrent, read }) => executeMainSessionPrivateRead({
    willingness,
    isCurrent,
    claim: ownerTurn?.claim,
    settleClaim: ownerTurn?.settle,
    request: ownerTurn?.request,
    ownerTurn,
    tool,
    args,
    read: target => { privateReadCalls++; return read(target) },
  })
  const identityDataDir = path.join(root, 'identity')
  const memory = createRuntime({
    dataDir: identityDataDir,
    agents,
    getSessionId: () => sessionId,
    getRevision: () => revision,
    authorizePrivateRead,
    captureRecallObservation: () => scope,
  })

  try {
    memory.start()
    for (const name of requiredTools) {
      const spec = first.tools.get(name)
      assert.ok(spec, 'real ESM facade must register ' + name)
      assert.equal(typeof spec.output?.schema, 'object', name + ' must retain output.schema')
      assert.equal(typeof spec.output?.render, 'function', name + ' must retain output.render')
    }
    assert.ok(first.eventHandlers.size > 0, 'main Session event hooks must mount')
    assert.ok(first.prompts.size > 0, 'main Session prompt sections must mount')

    const beforeRevision = first.tools.get('dafeiyu_remember')
    revision++
    memory.refreshSessionMount()
    assert.notEqual(first.tools.get('dafeiyu_remember'), beforeRevision, 'revision changes must dispose and remount the same Session')
    assert.ok(first.eventHandlers.size > 0)

    const message = { id: 'esm-owner-message-1', role: 'user', content: '我最喜欢的饮料是乌龙茶' }
    dispatch(first, 'agent/inbox/inserted', { message })
    dispatch(first, 'agent/inbox/claimed', { turn: 1, message })
    const remember = first.tools.get('dafeiyu_remember')
    const args = {
      text: '主人最喜欢的饮料是乌龙茶',
      memory_category: 'stable_profile',
      fact_key: '主人.偏好.饮料',
      importance: 0.8,
      tags: ['饮料'],
    }
    const firstWrite = await remember.execute(args, { signal: new AbortController().signal })
    assert.equal(firstWrite.ok, true, 'tool execution must persist through the real facade and kernel')
    const duplicateWrite = await remember.execute(args, { signal: new AbortController().signal })
    assert.equal(duplicateWrite.ok, true)
    assert.equal(duplicateWrite.duplicate, true, 'replayed exact facts must deduplicate')

    const selfWrite = await remember.execute({
      memory_kind: 'experience', text: '我刚刚学会了新的绘画技巧', importance: 0.6, tags: ['学习'],
    }, { signal: new AbortController().signal })
    assert.equal(selfWrite.ok, true, 'self-reported experience must persist through the real identity kernel')

    const privateMemoryRecall = first.tools.get('dafeiyu_memory_recall')
    const recalled = await privateMemoryRecall.execute({ memory_kind: 'experience', query: '绘画技巧' }, { signal: new AbortController().signal })
    assert.equal(recalled.ok, true, 'private memory recall must pass the real registered-read and willingness lifecycle')
    assert.match(recalled.context, /绘画技巧/)
    assert.equal(privateReadCalls, 1, 'authorized private read must invoke the guarded read exactly once')

    decisionMode = 'deny'
    const lifeRecall = first.tools.get('dafeiyu_life_recall')
    const denied = await lifeRecall.execute({ query: '绘画技巧' }, { signal: new AbortController().signal })
    assert.equal(denied.ok, false)
    assert.equal(denied.reason, 'life-private-read-declined', 'a voluntary refusal must not be converted into a read')
    assert.equal(privateReadCalls, 1, 'a denied private read must not invoke its read callback')

    const staleMessage = { id: 'esm-owner-message-2', role: 'user', content: '你还记得我最近学会了什么吗' }
    dispatch(first, 'agent/inbox/inserted', { message: staleMessage })
    dispatch(first, 'agent/inbox/claimed', { turn: 2, message: staleMessage })
    decisionMode = 'pending'
    releaseDecision = null
    const abortController = new AbortController()
    const stalePending = lifeRecall.execute({ query: '绘画技巧' }, { signal: abortController.signal })
    assert.equal(typeof releaseDecision, 'function', 'private-read willingness must be awaited')
    abortController.abort()
    dispatch(first, 'agent/inbox/inserted', { message: { id: 'esm-owner-message-3', role: 'user', content: '我们换个话题' } })
    releaseDecision({ ok: true, candidateId: 'private-read', proof: { test: true } })
    const staleResult = await stalePending
    assert.equal(staleResult.ok, false)
    assert.equal(staleResult.reason, 'session-not-current', 'aborted or stale owner-turn results must be suppressed')
    assert.equal(privateReadCalls, 1, 'stale private-read authorization must not reach storage')

    const accountMessage = { id: 'esm-owner-message-4', role: 'user', content: '再回忆一次绘画技巧' }
    dispatch(first, 'agent/inbox/inserted', { message: accountMessage })
    dispatch(first, 'agent/inbox/claimed', { turn: 3, message: accountMessage })
    releaseDecision = null
    const accountPending = lifeRecall.execute({ query: '绘画技巧' }, { signal: new AbortController().signal })
    assert.equal(typeof releaseDecision, 'function')
    scope = { accountTag: 'bbbbbbbbbbbbbbbb', epoch: 2 }
    releaseDecision({ ok: true, candidateId: 'private-read', proof: { test: true } })
    const accountResult = await accountPending
    assert.equal(accountResult.ok, false)
    assert.equal(accountResult.reason, 'session-not-current', 'account-generation changes must invalidate an in-flight private read')
    assert.equal(privateReadCalls, 1, 'account-stale private-read authorization must not reach storage')

    const beginTurn = turn => {
      const message = { id: 'esm-isolated-turn-' + turn, role: 'user', content: '再回忆一次绘画技巧' }
      dispatch(first, 'agent/inbox/inserted', { message })
      dispatch(first, 'agent/inbox/claimed', { turn, message })
    }
    for (const [turn, label, invalidate] of [
      [4, 'epoch only', () => { scope = { ...scope, epoch: scope.epoch + 1 } }],
      [5, 'account tag only', () => { scope = { ...scope, accountTag: 'cccccccccccccccc' } }],
      [6, 'turn only', () => beginTurn(7)],
      [8, 'in-place epoch update', () => { scope.epoch++ }],
    ]) {
      beginTurn(turn)
      releaseDecision = null
      const signal = new AbortController().signal
      const pending = lifeRecall.execute({ query: '绘画技巧' }, { signal })
      assert.equal(typeof releaseDecision, 'function', label)
      invalidate()
      releaseDecision({ ok: true, candidateId: 'private-read', proof: { test: true } })
      const result = await pending
      assert.equal(signal.aborted, false, label)
      assert.equal(privateReadCalls, 1, label + ' must not reach storage')
      assert.equal(result.ok, false, label)
      assert.equal(result.reason, 'session-not-current', label)
    }

    const stored = JSON.parse(fs.readFileSync(path.join(memory.storeDir, 'dafeiyu.json'), 'utf8'))
    assert.equal(stored.version, 3)
    assert.equal(stored.scope, 'dafeiyu-identity')
    assert.deepEqual(Object.keys(stored).sort(), ['deleted', 'memories', 'migration', 'pendingCandidates', 'policy', 'scope', 'traces', 'version'].sort())
    assert.equal(stored.memories.length, 2)
    assert.equal(stored.memories.find(row => row.text === '主人最喜欢的饮料是乌龙茶').事实键, args.fact_key)
    assert.ok(stored.memories.some(row => row.text.includes('绘画技巧')))
    assert.equal(stored.memories[0].事实键, args.fact_key)
    assert.ok(fs.readFileSync(path.join(memory.storeDir, 'dafeiyu.json'), 'utf8').endsWith('\n'))

    const backup = memory.exportBackup()
    assert.equal(backup.format, 'dsh-dafeiyu-identity-memory-backup')
    assert.equal(backup.schema, 1)
    assert.equal(validateIdentityMemoryBackup(backup).summary.total, 2)
    memory.clear()
    assert.equal(memory.list().length, 0)
    memory.restoreBackup(backup)
    assert.equal(memory.list().length, 2, 'backup restore must round-trip through the real facade')

    beginTurn(9)
    releaseDecision = null
    const rebindPending = lifeRecall.execute({ query: '绘画技巧' }, { signal: new AbortController().signal })
    assert.equal(typeof releaseDecision, 'function')
    sessionId = 'session-b'
    revision++
    memory.refreshSessionMount()
    releaseDecision({ ok: true, candidateId: 'private-read', proof: { test: true } })
    assert.equal((await rebindPending).reason, 'session-not-current')
    const detached = await lifeRecall.execute({ query: '绘画技巧' }, { signal: new AbortController().signal })
    assert.equal(detached.ok, false, 'detached tool references must remain inactive')
    assert.equal(privateReadCalls, 1, 'neither old request may reach storage after rebind')
    for (const name of requiredTools) {
      assert.equal(first.tools.has(name), false, 'old Session must release ' + name)
      assert.ok(second.tools.has(name), 'new Session must mount ' + name)
    }
    assert.equal(first.eventHandlers.size, 0, 'old Session event hooks must be disposed')
    assert.equal(first.prompts.size, 0, 'old Session prompts must be disposed')
  } finally {
    memory.stop()
  }
  for (const name of requiredTools) assert.equal(second.tools.has(name), false, 'plugin stop must release ' + name)
  assert.equal(second.eventHandlers.size, 0, 'plugin stop must release event hooks')
  assert.equal(second.prompts.size, 0, 'plugin stop must release prompts')

  // Reopen the same identity store in a fresh facade, as after a plugin/Session restart.
  const reopenedAgent = makeAgent('session-a')
  const replacementAgent = makeAgent('session-b')
  let reopenedId = reopenedAgent.id
  let reopenedScope = { accountTag: 'aaaaaaaaaaaaaaaa', epoch: 1 }
  const { createMemoryRetriever } = await import(pathToFileURL(path.join(packageRoot, 'lib', 'memory-retriever.mjs')).href)
  const retriever = createMemoryRetriever({
    getMemories: () => reopenedMemory.activeMemories(),
    getConfig: () => ({ mainSessionMemoryEnabled: true, mainSessionMemorySemanticEnabled: false }),
  })
  const reopenedMemory = createRuntime({
    dataDir: identityDataDir,
    agents: new Map([reopenedAgent, replacementAgent].map(agent => [agent.id, agent])),
    getRetriever: () => retriever,
    authorizePrivateRead,
    getSessionId: () => reopenedId,
    getRevision: () => 1,
    captureRecallObservation: () => reopenedScope,
  })
  try {
    reopenedMemory.start()
    assert.equal(reopenedMemory.list().length, 2, 'fresh facade must reopen both identity and self-reported memories')
    assert.ok(reopenedMemory.list().some(row => row.text === '主人最喜欢的饮料是乌龙茶'))
    const recall = reopenedAgent.tools.get('dafeiyu_memory_recall')
    const before = privateReadCalls
    for (const turn of [1, 2]) {
      decisionMode = turn === 1 ? 'deny' : 'allow'
      const message = { id: 'restart-' + turn, role: 'user', content: '还记得我最喜欢的饮料是什么吗？' }
      dispatch(reopenedAgent, 'agent/inbox/inserted', { message })
      dispatch(reopenedAgent, 'agent/inbox/claimed', { turn, message })
      const result = await recall.execute({ query: '饮料' }, { signal: new AbortController().signal })
      if (turn === 1) {
        assert.doesNotMatch(JSON.stringify(result), /乌龙茶/)
        assert.equal(privateReadCalls, before, 'denied restart read must not reach storage')
      } else {
        assert.equal(result.ok, true, 'authorized restart recall failed: ' + result.reason)
        assert.match(result.context, /乌龙茶/)
        assert.equal(privateReadCalls, before + 1, 'authorized restart read must reach storage once')
      }
    }
    const experienceTurn = (agent, turn) => {
      const message = { id: 'experience-' + turn, role: 'user', content: '你最近学会了什么绘画技巧？' }
      dispatch(agent, 'agent/inbox/inserted', { message })
      dispatch(agent, 'agent/inbox/claimed', { turn, message })
    }
    const readExperience = tool => tool.execute(
      { memory_kind: 'experience', query: '绘画技巧' }, { signal: new AbortController().signal })
    experienceTurn(reopenedAgent, 3)
    decisionMode = 'allow'
    const experience = await readExperience(recall)
    assert.equal(experience.ok, true)
    assert.match(experience.context, /绘画技巧/)
    assert.equal(privateReadCalls, before + 2)

    for (const [turn, change] of [
      [4, () => { reopenedScope = { accountTag: 'bbbbbbbbbbbbbbbb', epoch: 2 } }],
      [6, () => { reopenedId = replacementAgent.id; reopenedMemory.refreshSessionMount() }],
    ]) {
      experienceTurn(reopenedAgent, turn)
      decisionMode = 'pending'
      releaseDecision = null
      const pending = readExperience(recall)
      assert.equal(typeof releaseDecision, 'function')
      change()
      releaseDecision({ ok: true, candidateId: 'private-read', proof: { test: true } })
      const stale = await pending
      assert.equal(stale.ok, false)
      assert.equal(stale.context, '')
      assert.equal(stale.source, 'disabled')
      assert.equal(privateReadCalls, before + 2)

      // A fresh denial on the active binding cannot reuse a previous approval.
      const current = reopenedId === reopenedAgent.id ? reopenedAgent : replacementAgent
      experienceTurn(current, turn + 1)
      decisionMode = 'deny'
      const denied = await readExperience(current.tools.get('dafeiyu_memory_recall'))
      assert.equal(denied.ok, false)
      assert.equal(denied.reason, 'life-private-read-declined', JSON.stringify(denied))
      assert.equal(privateReadCalls, before + 2)
    }
  } finally {
    reopenedMemory.stop()
  }

  // Exercise the legacy per-Session migration through the same native ESM facade.
  const legacyAgent = makeAgent('session-legacy')
  const legacyAgents = new Map([['session-legacy', legacyAgent]])
  const legacyMemory = createRuntime({
    dataDir: path.join(root, 'legacy'),
    agents: legacyAgents,
    getSessionId: () => 'session-legacy',
    getRevision: () => 1,
  })
  try {
    fs.mkdirSync(legacyMemory.storeDir, { recursive: true })
    const row = { id: 'legacy-memory-1', text: '主人喜欢乌龙茶', category: 'stable_profile', importance: 0.8, 事实键: '主人.偏好.饮料' }
    const legacy = { version: 2, memories: [row], traces: [], deleted: [] }
    fs.writeFileSync(path.join(legacyMemory.storeDir, 'session-a.json'), JSON.stringify(legacy), 'utf8')
    fs.writeFileSync(path.join(legacyMemory.storeDir, 'session-b.json'), JSON.stringify({ ...legacy, memories: [{ ...row, id: 'legacy-memory-2' }] }), 'utf8')
    legacyMemory.start()
    assert.equal(legacyMemory.list().length, 1, 'equivalent legacy memories must deduplicate')
    assert.equal(fs.existsSync(path.join(legacyMemory.storeDir, 'session-a.json')), true, 'migration must preserve the first source file')
    assert.equal(fs.existsSync(path.join(legacyMemory.storeDir, 'session-b.json')), true, 'migration must preserve the second source file')
    const migrated = JSON.parse(fs.readFileSync(path.join(legacyMemory.storeDir, 'dafeiyu.json'), 'utf8'))
    assert.deepEqual(migrated.migration.legacySessionFiles.sort(), ['session-a.json', 'session-b.json'])
    assert.equal(migrated.memories[0].source, 'v2478-session-memory-migration')
  } finally {
    legacyMemory.stop()
  }

  // T04: real patched main-session registration, genuine claimed owner turn,
  // upstream transaction lock and path validator, then handover/reopen.
  // The Host event source is controlled here; this is not real DSH/QQ evidence.
  const loadLib = name => import(pathToFileURL(path.join(packageRoot,'lib',name)).href)
  const {createLifeAgreementKernel,AGREEMENT_FILE}=await loadLib('life-agreement-kernel.mjs')
  const {createOwnerAgreementApplication}=await loadLib('life-agreement-application.mjs')
  const {createTodoTransaction}=await loadLib('life-plan-store.mjs')
  const {validateLocalDataPath}=await loadLib('storage-location.mjs')
  const agreementDir=path.join(root,'agreement')
  const a=makeAgent('session-agreement-a'), b=makeAgent('session-agreement-b')
  let agreementSession=a.id, agreementRev=1, accountEpoch=1
  const buildAgreementKernel=()=>createLifeAgreementKernel({dataDir:agreementDir,
    withLock:createTodoTransaction({dataDir:agreementDir}).withLock,validateDataPath:validateLocalDataPath})
  let kernel=buildAgreementKernel()
  const runAgreement=createOwnerAgreementApplication({kernel:{change:(...args)=>kernel.change(...args),current:(...args)=>kernel.current(...args)},
    getBinding:()=>({accountTag:'aaaaaaaaaaaaaaaa',characterId:'test-character',ownerUid:'123456',ownerQQ:'789012',generation:accountEpoch,policyRevision:agreementRev})})
  const agreementMemory=createRuntime({dataDir:agreementDir,agents:new Map([[a.id,a],[b.id,b]]),
    getSessionId:()=>agreementSession,getRevision:()=>agreementRev,ownerAgreement:runAgreement,
    captureRecallObservation:()=>({accountTag:'aaaaaaaaaaaaaaaa',epoch:accountEpoch})})
  const ownerMessage=(agent,id,content,turn,source)=>{
    const message={id,role:'user',content,...(source?{source}:{})}
    dispatch(agent,'agent/inbox/inserted',{message})
    dispatch(agent,'agent/inbox/claimed',{turn,message})
  }
  try{
    agreementMemory.start()
    const spec=a.tools.get('dafeiyu_owner_agreement')
    assert.ok(spec);assert.equal(b.tools.has(spec.name),false)
    const req='碰到合适的空站台只有风声无配乐素材帮我留一个，不用搜索'
    const args={action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',music:'exclude',evidence:req}
    const exec=agent=>({agent,signal:new AbortController().signal})
    assert.equal((await spec.execute(args,exec(a))).ok,false)
    ownerMessage(a,'synthetic',req,1,{kind:'plugin:dsh-onebot'})
    assert.equal((await spec.execute(args,exec(a))).ok,false)
    assert.equal(fs.existsSync(path.join(agreementDir,AGREEMENT_FILE)),false)
    ownerMessage(a,'valid',req,2)
    assert.equal((await spec.execute(args,exec(b))).ok,false)
    const accepted=await spec.execute(args,exec(a))
    assert.equal(accepted.ok,true,JSON.stringify(accepted))
    assert.equal(fs.existsSync(path.join(agreementDir, 'owner-todos.json')),false)
    assert.equal(fs.existsSync(path.join(agreementDir, '.owner-todos-write.lock')),false)
    kernel=buildAgreementKernel()
    agreementSession=b.id;agreementRev++;agreementMemory.refreshSessionMount()
    assert.equal(a.tools.has(spec.name),false)
    assert.equal((await spec.execute({action:'status'},exec(a))).ok,false)
    const current=b.tools.get(spec.name)
    ownerMessage(b,'correct','改成雨声',3)
    const state=await current.execute({action:'status'},exec(b))
    assert.equal(state.agreement.id,accepted.id)
    assert.equal(state.agreement.sound,'风声')
    const changed=await current.execute({action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'},exec(b))
    assert.equal(changed.revision,2)
    accountEpoch++
    assert.equal((await current.execute({action:'status'},exec(b))).ok,false)
    ownerMessage(b,'revoke','撤回这个约定',4)
    assert.equal((await current.execute({action:'revoke',expectedRevision:2,evidence:'撤回这个约定'},exec(b))).revision,3)
    assert.equal((await current.execute({action:'status'},exec(b))).agreement.status,'revoked')
  }finally{agreementMemory.stop()}
  console.log('[agreement-runtime] controlled main-session registration, real plan lock, restart, revision, revocation, identity handover passed')

  // A malformed existing identity store must fail closed without being replaced.
  const damagedAgent = makeAgent('session-damaged')
  const damagedMemory = createRuntime({
    dataDir: path.join(root, 'damaged'),
    agents: new Map([['session-damaged', damagedAgent]]),
    getSessionId: () => 'session-damaged',
    getRevision: () => 1,
  })
  const damagedPath = path.join(damagedMemory.storeDir, 'dafeiyu.json')
  fs.mkdirSync(damagedMemory.storeDir, { recursive: true })
  fs.writeFileSync(damagedPath, 'not-json', 'utf8')
  assert.throws(() => damagedMemory.start(), /JSON|Unexpected|长期记忆|身份记忆/i)
  assert.equal(fs.readFileSync(damagedPath, 'utf8'), 'not-json', 'damaged source bytes must be preserved')
  damagedMemory.stop()

  // A failed atomic rename must preserve the target and remove the temp file.
  const writeFailureKernel = createIdentityMemoryStoreKernel({
    hasSelfMarker: () => false,
    isSelfRecord: () => false,
    validateSelfRecordRows() {},
    validEmotionImprint: () => true,
  })
  const writeFailureDir = path.join(root, 'write-failure')
  const blockedTarget = path.join(writeFailureDir, 'dafeiyu.json')
  fs.mkdirSync(blockedTarget, { recursive: true })
  assert.throws(() => writeFailureKernel.writeStore(writeFailureDir, writeFailureKernel.blank()))
  assert.equal(fs.statSync(blockedTarget).isDirectory(), true, 'failed rename must preserve the pre-existing target')
  assert.deepEqual(fs.readdirSync(writeFailureDir), ['dafeiyu.json'], 'failed write must not leave a temporary file behind')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('[memory-runtime] native ESM facade/kernel/adapter integration passed')
