// Boundary characterization for the identity-memory facade and extracted DSH registration adapter.
// The adapter owns host registration only; application actions and authorization remain outside it.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')
const includes = (source, fragment, message = fragment) => assert.ok(source.includes(fragment), '缺少边界契约: ' + message)

test('identity memory facade and main-session tool adapter are currently one explicit composition boundary', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  includes(source, 'export function createLongTermMemory(')
  includes(source, 'const mountFor=(agent,sid,memoryEnabled,mode,revision,persona,automaticMemory)=>')
  for (const dependency of [
    './life-willingness.mjs',
    './life-agent-read-runtime.mjs',
    './life-action-protocol.mjs',
    './owner-todos.mjs',
  ]) includes(source, dependency, dependency)

  // The repository-facing API and the mounted Session tools share one factory today.
  for (const method of ['list', 'activeMemories', 'remove', 'addManual', 'addReflectedMemories', 'exportBackup', 'restoreBackup', 'consolidate']) {
    includes(source, method, 'facade method ' + method)
  }
  includes(source, 'return {start,stop,refreshSessionMount,status,')
  includes(source, 'rememberOwnerDmFact,rememberCompletedExperience}')
})

test('model-facing memory schemas and registration remain stable through the extracted adapter', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  includes(source, 'const chosenTool=spec=>defineTool({...spec,async execute(...args){')
  includes(source, "import { createMainSessionMemoryToolAdapter } from './main-session-memory-tools.mjs'")
  includes(source, 'registerMainSessionMemoryTool({agent,spec,disposers})')
  const adapter = read('overlay/dsh-dafeiyu-life/lib/main-session-memory-tools.mjs')
  includes(adapter, 'agent?.ctx?.tools?.register?.(spec)')
  includes(adapter, 'createMainSessionMemoryToolSchemas')
  includes(adapter, 'createMainSessionMemoryToolAdapter')
  includes(adapter, 'export function normalizeLifeRecallArgs(value)')
  assert.doesNotMatch(source, /const normalizeLifeRecallArgs=value/)
  includes(adapter, 'const LIFE_RECALL_OUTPUT = {...MAIN_SESSION_OUTPUT')
  includes(adapter, 'boundedJson(value ??')
  includes(source, 'createMainSessionMemoryToolAdapter({boundedJson})')
  includes(source, 'schemas:mainSessionMemoryToolSchemas')
  for (const name of ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']) includes(adapter, "name:'" + name + "'", name)
  assert.doesNotMatch(adapter, /readStore|writeStore|authorizePrivateRead|capturePrivateRead|executeMainSessionPrivateRead|storageDataPath/)
  includes(source, 'const off=()=>{live=false;')
  includes(source, 'for(const d of disposers.reverse())try{d()}')
  includes(source, 'const tick=()=>{try{const c=cfg()')
})

test('private memory recall still passes through current-turn, scope and willingness authorization', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  includes(source, 'const current=()=>{try{return isCurrentSelfSession()&&turn===recallTurn&&!exec?.signal?.aborted&&sameCapturedScope(scope,captureRecallObservation())')
  includes(source, "isPrivateSessionRead(spec.name)||spec.name==='dafeiyu_share_observation'")
  includes(source, 'claimedOwner?.privateReadClosed||claimedOwner?.privateReadInFlight')
  includes(source, "if(roleEnabled&&isPrivateSessionRead(spec.name)&&typeof authorizePrivateRead==='function')")
  includes(entry, 'authorizePrivateRead:({tool,args,ownerTurn,isCurrent,scope,read})=>')
  includes(entry, 'executeMainSessionPrivateRead({willingness:lifeWillingness,isCurrent')
  includes(entry, 'const turn=rolePrivate?longTermMemory?.captureBoundPrivateRead?.():null')
  includes(entry, 'projectBoundPrivateReadForRole(result,turn,options.name)')
})

test('production Life composition root injects the real identity-memory runtime and private-read boundary', () => {
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  for (const dependency of [
    'longTermMemory = createLongTermMemory({',
    'createUserMessage,',
    'getRecentObservations:currentRecentObservations,',
    'getObservationFrame:currentObservationFrame,',
    'getAttachmentService:name=>ctx.get(name),',
    'getTodoTaskAllowed:task=>accountBinding.taskAllowed(task),',
    'getSessionIntegration,',
    'getSessionCapabilities:sessionIntegration.getCapabilities,',
    'authorizePrivateRead:({tool,args,ownerTurn,isCurrent,scope,read})=>{',
    'dataDir: stateDir,',
    'dshHome: dirname(stateDir),',
    'agents: ctx.agents,',
    'getConfig: () => cfg,',
    'defineTool:(options)=>defineTool(',
    'getIdentityPrompt: () => {',
    'getRetriever: () => memoryRetriever,',
    'getExperienceRecall:',
    'bindEpisodeRecall:',
    'writeSelfExperience:',
    'getSelfExperienceRecall:',
    'captureRecallObservation:',
    'observeEpisodeRecall:',
    'onOwnerRecallQuote:',
    'getVideoAssociationRecall:',
    'getVideoDetailRecall:',
    'getTodoEngine: () => ownerTodos,',
    'runTodo: async (id) =>',
    'logger:',
  ]) includes(entry, dependency, 'production memory dependency ' + dependency)
  includes(entry, "if(!scope?.accountTag&&!trustedLifeAccountTag()&&['dafeiyu_memory_recall','dafeiyu_life_recall'].includes(tool))")
  const localRead = entry.slice(entry.indexOf("if(!scope?.accountTag&&!trustedLifeAccountTag()"), entry.indexOf("const current=()=>{refreshCfg();return Boolean(isCurrent()&&ownerTurn?.()&&scope?.accountTag"))
  assert.doesNotMatch(localRead, /cfg\.masterEnabled===true/, 'local owner memory must remain readable while external Life actions are paused')
  includes(localRead, 'ownerTurn?.()===true')
  includes(localRead, 'localSessionWillingnessScope()===localScope')
  includes(entry, 'scope.accountTag===trustedLifeAccountTag()&&scope.epoch===accountBinding.generation()')
  includes(entry, 'cfg.masterEnabled===true&&platformReady()&&integrationAvailable()', 'account-bound reads remain behind the external Life master switch')
  const localScope = entry.slice(entry.indexOf('const localSessionWillingnessScope=()=>{'), entry.indexOf('const lifeWillingnessScope=()=>'))
  assert.doesNotMatch(localScope, /cfg\.masterEnabled!==true/, 'local owner-session memory scope must survive external Life pause')
  const willingness = read('overlay/dsh-dafeiyu-life/lib/life-willingness.mjs')
  includes(willingness, 'const localPrivateRead=localScope&&Boolean(privateRead)')
  includes(willingness, 'const decisionStillEnabled=()=>scope===current()&&(enabled()===true||(localPrivateRead&&localReadOnly(scope)))')
  assert.ok(willingness.includes("if(localScope&&!localPrivateRead)return deny('life-local-session-read-only')"))
  includes(willingness, 'const localPrivateReadProof=Boolean(saved&&kind===')
  includes(willingness, 'enabled()!==true&&!localPrivateReadProof')
  includes(willingness, 'row.sealedPrivateRead?{ok:true}:admission.settle')
  const decision = willingness.slice(willingness.indexOf('async function decideOne'),willingness.indexOf('function sealHostDecision'))
  assert.equal(decision.includes('scope!==current()||enabled()!==true'), false, 'decision-stage enabled checks must preserve only the narrow local-read exception')
  includes(entry, 'executeMainSessionPrivateRead({willingness:lifeWillingness,isCurrent')
})

test('local private-read willingness uses the live local Session scope, not the autonomous owner-contact scope', () => {
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  const start = entry.indexOf('invokeModel:async(prompt,maxChars)=>{')
  const end = entry.indexOf('onVerifiedAction:', start)
  const localInvoke = entry.slice(start, end)
  includes(localInvoke, 'localWillingnessScope:scope')
  includes(localInvoke, 'const current=()=>isLocalLifeWillingnessScope(scope)&&!platformReady()')
  assert.equal(localInvoke.includes('localOwnerContactScope()'), false, 'owner-contact opt-in is not the local private-read consent gate')
  includes(entry, 'async function invokeMemoryPrompt(promptText,maxChars=4200,{consolidation=false,isCurrent=()=>true,localWillingnessScope=\'\'}={})')
  includes(entry, 'const memoryCurrent=localWillingnessScope')
  includes(entry, '? isLocalLifeWillingnessScope(localWillingnessScope)&&!platformReady()')
})

test('local private-read willingness bypasses the durable external-action admission fence', () => {
  const willingness = read('overlay/dsh-dafeiyu-life/lib/life-willingness.mjs')
  includes(willingness, 'const localPrivateReadOnly=items.length===1&&localReadOnly(scope)&&isPrivateOpportunity(items[0].input)&&')
  includes(willingness, "['dafeiyu_memory_recall','dafeiyu_life_recall'].includes(exactPrivateRead(items[0].input?.evidence?.sessionPrivateRead)?.tool)")
  includes(willingness, 'const claim=localPrivateReadOnly?{ok:true,token:null,until:now()+TTL}:admission.acquire(scope,{channel})')
  includes(willingness, 'const approved=localPrivateReadOnly?{ok:true}:admission.approve(scope,claim.token)')
  includes(willingness, "if(!localPrivateReadOnly)admission.settle(scope,claim.token,{verified:false,reason:'model-deferred'})")
})

test('verify rejects a proof whose returned expiry was tampered with', () => {
  const willingness = read('overlay/dsh-dafeiyu-life/lib/life-willingness.mjs')
  includes(willingness, 'saved.expiresAt<=now()||proof.expiresAt!==saved.expiresAt||(enabled()!==true&&!localPrivateReadProof)||')
})

test('clampPatch does not turn explicitly disabled memory auto flags back on', () => {
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  assert.equal(entry.includes('const p = { ...patch, mainSessionMemoryEnabled:true,mainSessionMemoryAutoBili:true,mainSessionReflectionAuto:true,commentPublicProfileReadEnabled:true }'), false)
  includes(entry, "if ('commentPublicProfileReadEnabled' in p) p.commentPublicProfileReadEnabled = p.commentPublicProfileReadEnabled === true")
  includes(entry, "if ('mainSessionMemoryEnabled' in p) p.mainSessionMemoryEnabled = p.mainSessionMemoryEnabled === true")
  includes(entry, "if ('mainSessionMemoryAutoBili' in p) p.mainSessionMemoryAutoBili = p.mainSessionMemoryAutoBili === true")
  includes(entry, "if ('mainSessionReflectionAuto' in p) p.mainSessionReflectionAuto = p.mainSessionReflectionAuto === true")
})

test('the memory facade remains a compatibility surface while callers are migrated incrementally', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  includes(entry, "import { createLongTermMemory } from './lib/long-term-memory.mjs'")
  includes(entry, 'longTermMemory = createLongTermMemory({')
  includes(source, 'const start=()=>{if(timer)return')
  includes(source, 'const stop=()=>{if(timer)clearInterval(timer)')
})
