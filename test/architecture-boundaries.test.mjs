import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boundaryViolations, addedCyclePairs, classified, layerNames,
  architectureRegressions, legacyCycles, classificationCoverage, enforceReleaseGraph, boundLegacyCycles,
} from '../scripts/architecture-boundaries.mjs'
import {
  loadArchitectureManifests, validateArchitectureManifests, assertArchitectureManifests, openLegacyCycles,
  enforceReleaseArchitecture,
} from '../scripts/architecture-gates.mjs'

test('classified kernel cannot import channel; application can import kernel',()=>{
 const layers={memory:'memory-kernel',qq:'channel',app:'behavior-application'}
 const bad={from:'memory',to:'qq'}
 assert.deepEqual(boundaryViolations({edges:[bad,{from:'app',to:'memory'}]},layers),[bad])
})
test('cycle expansion detects newly mutually reachable modules',()=>{
 assert.deepEqual(addedCyclePairs([['a','b']],[['a','b','c']]),[['a','c'],['b','c'],['c','c']])
 assert.deepEqual(addedCyclePairs([['a','b']],[['a','b']]),[])
})

// T01: exercise both kernel boundaries and the actual regression gate.
test('behavior kernel cannot depend on channel, memory kernel or behavior application',()=>{
 const layers={kernel:'behavior-kernel',qq:'channel',memory:'memory-kernel',app:'behavior-application',other:'behavior-kernel'}
 const edges=['qq','memory','app','other'].map(to=>({from:'kernel',to}))
 assert.deepEqual(boundaryViolations({edges},layers),edges.slice(0,3))
})
test('regression gate accepts unchanged legacy cycles but rejects a new cycle',()=>{
 assert.deepEqual(architectureRegressions({edges:[],cycles:legacyCycles}),{forbidden:[],expandedCycles:[]})
 const result=architectureRegressions({edges:[],cycles:[...legacyCycles,['new-a','new-b']]})
 assert.ok(result.expandedCycles.some(pair=>pair[0]==='new-a'&&pair[1]==='new-b'))
})
test('regression gate rejects a classified production kernel to channel edge',()=>{
 const edge={from:'dsh-dafeiyu-life/lib/life-agreement-kernel.mjs',to:'dsh-onebot-qq/lib/bridge.js'}
 assert.deepEqual(architectureRegressions({edges:[edge],cycles:[]}).forbidden,[edge])
})

test('classification coverage exposes unknown and absent modules without approving them',()=>{
 assert.deepEqual(classificationCoverage(['known','unknown','toString'],{known:'channel',absent:'memory-kernel'}),{
  classified:[{node:'known',layer:'channel'}],unclassified:['unknown','toString'],missingClassified:['absent'],
 })
})

test('T01 reviewed use-case and channel tool adapter have explicit layer records',()=>{
 assert.equal(classified['dsh-dafeiyu-life/lib/owner-dm-agent.mjs'],'behavior-application')
 assert.equal(classified['dsh-onebot-qq/lib/tools.js'],'channel')
})


test('T01 passive evidence use case and QQ owner gate have explicit layer records',()=>{
 assert.equal(classified['dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs'],'behavior-application')
 assert.equal(classified['dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs'],'channel')
})

test('AST release gate fails on missing contracts, unknown loads, cycles and bridge bypass',()=>{
 const nodes=Object.keys(classified)
 const site={from:'dsh-onebot-qq/lib/client.js',kind:'require',line:88,operand:'HOST_PRIMITIVES_ID'}
 const base={nodes,edges:[],dynamic:[site],unresolved:[],cycles:legacyCycles}
 enforceReleaseGraph(base)
 for(const change of [
  {nodes:nodes.slice(1)}, {dynamic:[site,site]}, {dynamic:[{...site,operand:'newUserInput'}]}, {dynamic:[{...site,kind:'import'}]},
  {unresolved:[{from:'a',spec:'./missing'}]}, {cycles:[['x','y']]},
  {edges:[{from:'dsh-dafeiyu-life/lib/life-agreement-kernel.mjs',to:'shared/qq-bridge-channel.mjs',line:9}]}
 ]) assert.throws(()=>enforceReleaseGraph({...base,...change}),/AST release dependency regression/)
})

test('AST release gate rejects any unclassified graph node',()=>{
 const nodes=[...Object.keys(classified),'dsh-dafeiyu-life/lib/unreviewed-probe.mjs']
 assert.throws(()=>enforceReleaseGraph({nodes,edges:[],dynamic:[],unresolved:[],cycles:legacyCycles}),/AST release dependency regression/)
})

test('channel must not bypass memory application; shared stays independent',()=>{
 const edges=[{from:'dsh-onebot-qq/lib/bridge.js',to:'dsh-dafeiyu-life/lib/identity-memory-store.mjs'},
 {from:'shared/runtime-context.mjs',to:'dsh-onebot-qq/lib/bridge.js'}]
 assert.deepEqual(boundaryViolations({edges}),edges)
})


test('T01 resolved prompt cycle cannot re-enter the legacy allowance',()=>{
 const pair=['dsh-onebot-qq/lib/prompt-setup.js','dsh-onebot-qq/lib/prompt.js']
 assert.ok(architectureRegressions({edges:[],cycles:[pair]}).expandedCycles.some(([a,b])=>a===pair[0]&&b===pair[1]))
 assert.throws(()=>enforceReleaseGraph({nodes:Object.keys(classified),edges:[],cycles:[pair],dynamic:[],unresolved:[]}),/AST release dependency regression/)
})

test('T01 2026-12-30 batch uses only existing layer names and records reviewed modules',()=>{
 const allowed=new Set(layerNames)
 for(const [node,layer] of Object.entries(classified)) assert.ok(allowed.has(layer),`${node}: unknown layer ${layer}`)
 for(const [node,layer] of Object.entries({
  'dsh-onebot-qq/lib/async-task-runner.js':'behavior-application',
  'dsh-onebot-qq/lib/task-workspace.js':'infra',
  'dsh-onebot-qq/lib/trace.js':'observability',
  'dsh-onebot-qq/lib/napcat-api.js':'runtime-config',
  'dsh-onebot-qq/lib/t2i/index.js':'channel',
  'dsh-dafeiyu-life/lib/durable-file-lock.mjs':'infra',
  'dsh-dafeiyu-life/lib/life-action-protocol.mjs':'behavior-kernel',
  'dsh-dafeiyu-life/lib/interaction-privacy.mjs':'privacy-policy',
  'dsh-dafeiyu-life/lib/recall-request.mjs':'runtime-contract',
  'dsh-dafeiyu-life/lib/life-willingness-scope.mjs':'runtime-identity',
  'dsh-dafeiyu-life/lib/state.mjs':'runtime-config',
  'dsh-dafeiyu-life/lib/dm-delta.mjs':'channel',
 })) assert.equal(classified[node],layer,node)
})

test('T01 2026-12-30 batch3 records representative Life owners',()=>{
 const allowed=new Set(layerNames)
 for(const [node,layer] of Object.entries(classified)) assert.ok(allowed.has(layer),`${node}: unknown layer ${layer}`)
 for(const [node,layer] of Object.entries({
  'dsh-dafeiyu-life/lib/account-binding.mjs':'runtime-identity',
  'dsh-dafeiyu-life/lib/management-host-auth.mjs':'runtime-identity',
  'dsh-dafeiyu-life/lib/owner-identity.mjs':'runtime-identity',
  'dsh-dafeiyu-life/lib/episodic-authority.mjs':'memory-kernel',
  'dsh-dafeiyu-life/lib/episodic-cutover.mjs':'memory-kernel',
  'dsh-dafeiyu-life/lib/life-memory-details.mjs':'memory-kernel',
  'dsh-dafeiyu-life/lib/video-memory-observation-groups.mjs':'memory-kernel',
  'dsh-dafeiyu-life/lib/conservative-memory-guard.mjs':'memory-kernel',
  'dsh-dafeiyu-life/lib/life-plan-store.mjs':'behavior-kernel',
  'dsh-dafeiyu-life/lib/owner-todos.mjs':'behavior-kernel',
  'dsh-dafeiyu-life/lib/life-willingness-admission.mjs':'behavior-kernel',
  'dsh-dafeiyu-life/lib/social-handoff-fence.mjs':'behavior-kernel',
  'dsh-dafeiyu-life/lib/friend-directory.mjs':'runtime-config',
  'dsh-dafeiyu-life/lib/session-integration-policy.mjs':'runtime-config',
  'dsh-dafeiyu-life/lib/legacy-video-report-retirement.mjs':'runtime-config',
  'dsh-dafeiyu-life/lib/life-action-memory.mjs':'runtime-contract',
  'dsh-dafeiyu-life/lib/video-evidence-bundle.mjs':'runtime-contract',
  'dsh-dafeiyu-life/lib/social-decision-ownership.mjs':'runtime-contract',
  'dsh-dafeiyu-life/lib/social-policy-gate.mjs':'privacy-policy',
  'dsh-dafeiyu-life/lib/video-scene-cues.mjs':'privacy-policy',
  'dsh-dafeiyu-life/lib/dm.mjs':'channel',
  'dsh-dafeiyu-life/lib/incoming-image-vision.mjs':'channel',
  'dsh-dafeiyu-life/lib/qq-owner-bridge.mjs':'channel',
  'dsh-dafeiyu-life/lib/main-session-bridge.mjs':'channel',
  'dsh-dafeiyu-life/lib/dm-autoreply.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/comment-interact.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/memory-retriever.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/interaction-scheduler.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/life-decision-trace.mjs':'observability',
  'dsh-dafeiyu-life/lib/runtime-log-retention.mjs':'observability',
  'dsh-dafeiyu-life/lib/storage-cleanup-queue.mjs':'infra',
  'dsh-dafeiyu-life/lib/life-planner-atomic.mjs':'infra',
  'dsh-dafeiyu-life/lib/qq-durable-store.mjs':'infra',
 })) assert.equal(classified[node],layer,node)
})

test('T01 final batch classifies assembly, UI, tooling and remaining mixed modules explicitly',()=>{
 for(const [node,layer] of Object.entries({
  'dsh-dafeiyu-life/index.js':'assembly',
  'dsh-onebot-qq/lib/index.js':'assembly',
  'dsh-dafeiyu-life/lib/long-term-memory.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/life-memory-gateway.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/life-willingness.mjs':'behavior-application',
  'dsh-dafeiyu-life/lib/data-backup.mjs':'infra',
  'dsh-dafeiyu-life/lib/cold-state-snapshot.mjs':'infra',
  'dsh-dafeiyu-life/lib/portable-disaster-queue.mjs':'infra',
  'dsh-dafeiyu-life/lib/storage-migration-queue.mjs':'infra',
  'dsh-dafeiyu-life/lib/storage-location.mjs':'infra',
  'dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs':'infra',
  'dsh-dafeiyu-life/lib/outbound-test-journal.mjs':'infra',
  'dsh-dafeiyu-life/lib/social-send-transaction.mjs':'channel',
  'dsh-onebot-qq/lib/registry.js':'channel',
  'dsh-dafeiyu-life/client.js':'ui',
  'dsh-dafeiyu-life/lib/management-console.js':'ui',
  'dsh-dafeiyu-life/lib/migration-wait.js':'ui',
  'dsh-onebot-qq/lib/client.js':'ui',
  'dsh-dafeiyu-life/lib/development-social-workbench.mjs':'tooling',
  'dsh-dafeiyu-life/lib/life-experience-demo.mjs':'tooling',
  'dsh-onebot-qq/lib/replay.js':'tooling',
  'dsh-dafeiyu-life/selfcheck.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/check-context-budget.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/check-life-architecture.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/check-video-tool-contract.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/check-vision-cache-access.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/migrate-bili-duty-after-exit.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/prepare-embedding-runtime.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/resolve-bili-duty-storage.mjs':'tooling',
  'dsh-dafeiyu-life/scripts/test-python.mjs':'tooling',
  'dsh-dafeiyu-life/tools/cold-maintenance.mjs':'tooling',
  'dsh-dafeiyu-life/tools/dev13-social-simulator.mjs':'tooling',
  'dsh-dafeiyu-life/tools/dev4-life-events-offline-review.mjs':'tooling',
  'dsh-dafeiyu-life/tools/dev4-life-planner-offline-recovery.mjs':'tooling',
  'dsh-dafeiyu-life/tools/life-willingness-offline-recovery.mjs':'tooling',
  'dsh-dafeiyu-life/tools/migrate-memory.mjs':'tooling',
  'dsh-dafeiyu-life/tools/portable-backup-rescue.mjs':'tooling',
  'dsh-dafeiyu-life/tools/probe-memory-migration.mjs':'tooling',
 })) assert.equal(classified[node],layer,node)
})

test('T01 assembly, UI and tooling layers reject production inbound edges but allow assembly/tooling pairs',()=>{
 const layers={app:'behavior-application',infra:'infra',tool:'tooling',ui:'ui',asm:'assembly'}
 const bad=[
  {from:'app',to:'tool'},{from:'app',to:'ui'},{from:'app',to:'asm'},
  {from:'infra',to:'asm'},
 ]
 const good=[
  {from:'tool',to:'tool'},{from:'asm',to:'tool'},{from:'tool',to:'asm'},{from:'ui',to:'ui'},
 ]
 assert.deepEqual(boundaryViolations({edges:[...bad,...good]},layers),bad)
})

test('T01 remaining Life storage cycles stay registered as unapproved legacy cycles',()=>{
 const a=['dsh-dafeiyu-life/lib/cold-state-snapshot.mjs','dsh-dafeiyu-life/lib/portable-disaster-queue.mjs','dsh-dafeiyu-life/lib/storage-migration-queue.mjs']
 const b=['dsh-dafeiyu-life/lib/storage-location.mjs','dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs']
 assert.ok(legacyCycles.some(g=>JSON.stringify(g)===JSON.stringify(a)))
 assert.ok(legacyCycles.some(g=>JSON.stringify(g)===JSON.stringify(b)))
 assert.deepEqual(architectureRegressions({edges:[],cycles:legacyCycles}),{forbidden:[],expandedCycles:[]})
})

test('T01 manifest inventories pass structural validation and report coverage statistics',()=>{
 const manifests=loadArchitectureManifests()
 assert.deepEqual(Object.keys(manifests).sort(),['config','cycles','legacy','mixed','resources','state'])
 const result=validateArchitectureManifests({classified,legacyCycles,manifests})
 assert.deepEqual(result.errors,[])
 assert.equal(result.ok,true)
 assert.deepEqual(result.stats,{
  classified:Object.keys(classified).length,
  mixed:18,states:53,multiWriterStates:33,configSources:15,duplicateConfigSources:12,
  resources:46,unresolvedResources:5,legacyPaths:14,dynamicLoads:4,cycleBoundaries:2,
 })
 const dynamic=manifests.legacy.dynamicLoads.map(({from,kind,operand})=>({from,kind,operand}))
 assert.deepEqual(validateArchitectureManifests({classified,legacyCycles,manifests,dynamic}).errors,[])
 assert.equal(assertArchitectureManifests({classified,legacyCycles,manifests}).ok,true)
})

test('T01 manifest validation rejects ownership, config, resource, legacy and cycle drift',()=>{
 const base=loadArchitectureManifests()
 const errorsAfter=mutate=>{
  const copy=structuredClone(base)
  mutate(copy)
  return validateArchitectureManifests({classified,legacyCycles,manifests:copy})
 }
 const has=(result,pattern,message)=>{
  assert.equal(result.ok,false,message)
  assert.ok(result.errors.some(error=>pattern.test(error)),`${message}: ${JSON.stringify(result.errors)}`)
 }
 has(errorsAfter(m=>{m.state.states[0].paths=[]}),/paths missing/,'state paths cleared')
 has(errorsAfter(m=>{m.state.states[0].readerModules=[]}),/readerModules: missing module list/,'state readers cleared')
 has(errorsAfter(m=>{m.state.states[0].writerModules=[]}),/writerModules: missing module list/,'state writers cleared')
 has(errorsAfter(m=>{m.state.states.find(s=>s.status==='single-owner').writerModules.push('dsh-dafeiyu-life/index.js')}),/single-owner requires exactly one writer/,'single owner extra writer')
 has(errorsAfter(m=>{const s=m.state.states.find(x=>x.status==='locked-multi-module');s.mechanism='shared queue serializes writers; each module duplicates validation'}),/locked-multi-module must document lock/,'locked state loses lock docs')
 has(errorsAfter(m=>{m.config.sources[0].consumers=[]}),/consumers: missing module list/,'config consumers cleared')
 has(errorsAfter(m=>{m.config.sources[0].duplicateSources=false}),/knownDuplicateIds does not match duplicateSources entries/,'duplicate flag drift')
 has(errorsAfter(m=>{m.config.knownDuplicateIds.push('unknown-config-domain')}),/knownDuplicateIds does not match duplicateSources entries/,'duplicate id drift')
 has(errorsAfter(m=>{delete m.config.requiredDomains['life-decision-quota']}),/required domain life-decision-quota missing/,'required domain removed')
 has(errorsAfter(m=>{m.config.requiredDomains['memory-limits']=['unknown-config-domain']}),/required domain memory-limits references unknown/,'required domain unknown id')
 has(errorsAfter(m=>{m.resources.unresolvedResourceIds.push('life.shared-instance')}),/unresolvedResourceIds does not match non-paired entries/,'resource unresolved drift')
 has(errorsAfter(m=>{m.resources.resources[0].registration=''}),/registration missing/,'resource registration cleared')
 has(errorsAfter(m=>{m.mixed.modules[0].splitCandidates=[]}),/splitCandidates required/,'mixed split candidates cleared')
 has(errorsAfter(m=>{m.legacy.legacyPaths[0].exitCondition=''}),/exitCondition missing/,'legacy exit condition cleared')
 has(errorsAfter(m=>{m.cycles.cycles[0].removedEdges.push({from:'dsh-dafeiyu-life/lib/cold-state-snapshot.mjs',to:'dsh-dafeiyu-life/lib/storage-location.mjs',symbols:['x']})}),/removed edge not in currentEdges/,'removed edge outside current edges')
 has(errorsAfter(m=>{m.cycles.cycles[0].newModules[0].name='dsh-dafeiyu-life/lib/durable-file-lock.mjs'}),/planned module already present/,'planned module already exists')
 has(errorsAfter(m=>{m.cycles.cycles[0].members.pop()}),/manifest cycles differ from current legacy cycles/,'cycle membership drift')
 const dynamicError=(()=>{
  const copy=structuredClone(base)
  copy.legacy.dynamicLoads[0].operand='newExpression'
  return validateArchitectureManifests({classified,legacyCycles,manifests:copy,dynamic:base.legacy.dynamicLoads})
 })()
 has(dynamicError,/dynamicLoads differ from AST dynamic sites/,'dynamic load drift')
 assert.throws(()=>{
  const copy=structuredClone(base)
  copy.state.states[0].paths=[]
  assertArchitectureManifests({classified,legacyCycles,manifests:copy})
 },/architecture manifest regression/)
})

test('A01 empty cycle manifest is accepted only for a proven zero-SCC state',()=>{
 const base=loadArchitectureManifests()
 const zero=structuredClone(base)
 zero.cycles.cycles=[]
 const result=validateArchitectureManifests({classified,cycles:[],manifests:zero})
 assert.deepEqual(result.errors,[])
 assert.equal(result.ok,true)
 assert.equal(result.stats.cycleBoundaries,0)
 assert.equal(assertArchitectureManifests({classified,cycles:[],manifests:zero}).ok,true)
 const hidden=validateArchitectureManifests({classified,cycles:legacyCycles,manifests:zero})
 assert.equal(hidden.ok,false)
 assert.ok(hidden.errors.some(error=>/manifest cycles differ from current legacy cycles/.test(error)))
 const extra=['dsh-dafeiyu-life/lib/storage-location.mjs','dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs','new-module']
 const expanded=validateArchitectureManifests({classified,cycles:[...legacyCycles,extra],manifests:zero})
 assert.equal(expanded.ok,false)
 const unproven=validateArchitectureManifests({classified,manifests:zero})
 assert.equal(unproven.ok,false)
 assert.ok(unproven.errors.some(error=>/current SCC list required to confirm zero-cycle state/.test(error)))
 const missing=structuredClone(base)
 delete missing.cycles.cycles
 const missingResult=validateArchitectureManifests({classified,cycles:[],manifests:missing})
 assert.equal(missingResult.ok,false)
 assert.ok(missingResult.errors.some(error=>/cycles: cycles missing/.test(error)))
 const nodes=Object.keys(classified)
 assert.doesNotThrow(()=>enforceReleaseGraph({nodes,edges:[],cycles:[],dynamic:[],unresolved:[]}))
 assert.throws(()=>enforceReleaseGraph({nodes,edges:[],cycles:[['new-a','new-b']],dynamic:[],unresolved:[]}),/AST release dependency regression/)
 const forbiddenEdge={from:'dsh-dafeiyu-life/lib/life-agreement-kernel.mjs',to:'dsh-onebot-qq/lib/bridge.js'}
 assert.throws(()=>enforceReleaseGraph({nodes,edges:[forbiddenEdge],cycles:[],dynamic:[],unresolved:[]},[]),/AST release dependency regression/)
 assert.throws(()=>enforceReleaseGraph({nodes,edges:[],cycles:[],dynamic:[{from:'dsh-onebot-qq/lib/client.js',kind:'require',operand:'dynamicNew'}],unresolved:[]}),/AST release dependency regression/)
})

test('A01 implemented cycle history requires removed edges absent, new edges present and compatibility retained',()=>{
 const base=loadArchitectureManifests()
 const implemented=structuredClone(base)
 for(const entry of implemented.cycles.cycles) entry.status='implemented'
 const newLayers={
  'dsh-dafeiyu-life/lib/storage-maintenance-jobs.mjs':'infra',
  'dsh-dafeiyu-life/lib/storage-startup-fence.mjs':'infra',
  'dsh-dafeiyu-life/lib/storage-path-policy.mjs':'infra',
 }
 const nextClassified={...classified,...newLayers}
 const nodes=[...new Set([...Object.keys(classified),...Object.keys(newLayers)])]
 const edges=implemented.cycles.cycles.flatMap(entry=>[...entry.newEdges,...entry.retainedEdges].map(edge=>({from:edge.from,to:edge.to})))
 const okResult=validateArchitectureManifests({classified:nextClassified,nodes,edges,cycles:[],manifests:implemented})
 assert.deepEqual(okResult.errors,[])
 assert.equal(okResult.ok,true)
 assert.equal(okResult.stats.cycleBoundaries,2)
 const withoutEdgeEvidence=validateArchitectureManifests({classified:nextClassified,nodes,cycles:[],manifests:implemented})
 assert.equal(withoutEdgeEvidence.ok,false)
 assert.ok(withoutEdgeEvidence.errors.some(error=>/implemented history requires AST edge list/.test(error)))
 const removed=implemented.cycles.cycles[0].removedEdges[0]
 const withRemoved=validateArchitectureManifests({classified:nextClassified,nodes,edges:[...edges,{from:removed.from,to:removed.to}],cycles:[],manifests:implemented})
 assert.equal(withRemoved.ok,false)
 assert.ok(withRemoved.errors.some(error=>/removed edge still present in AST graph/.test(error)))
 const firstNew=implemented.cycles.cycles[0].newEdges[0]
 const withoutNew=validateArchitectureManifests({
  classified:nextClassified,nodes,
  edges:edges.filter(edge=>!(edge.from===firstNew.from&&edge.to===firstNew.to)),
  cycles:[],manifests:implemented,
 })
 assert.equal(withoutNew.ok,false)
 assert.ok(withoutNew.errors.some(error=>/new edge missing from AST graph/.test(error)))
 const retained=implemented.cycles.cycles[0].retainedEdges[0]
 const withoutRetained=validateArchitectureManifests({
  classified:nextClassified,nodes,
  edges:edges.filter(edge=>!(edge.from===retained.from&&edge.to===retained.to)),
  cycles:[],manifests:implemented,
 })
 assert.equal(withoutRetained.ok,false)
 assert.ok(withoutRetained.errors.some(error=>/retained edge missing from AST graph/.test(error)))
 const withoutModule=validateArchitectureManifests({
  classified:nextClassified,
  nodes:nodes.filter(node=>node!=='dsh-dafeiyu-life/lib/storage-path-policy.mjs'),
  edges,cycles:[],manifests:implemented,
 })
 assert.equal(withoutModule.ok,false)
 assert.ok(withoutModule.errors.some(error=>/implemented module missing|missing node|unclassified/.test(error)))
 const withoutCompat=structuredClone(implemented)
 withoutCompat.cycles.cycles[0].compatibility=[]
 const compatResult=validateArchitectureManifests({classified:nextClassified,nodes,edges,cycles:[],manifests:withoutCompat})
 assert.equal(compatResult.ok,false)
 assert.ok(compatResult.errors.some(error=>/compatibility required/.test(error)))
 const stillPlanned=validateArchitectureManifests({classified:nextClassified,nodes,edges,cycles:[],manifests:base})
 assert.equal(stillPlanned.ok,false)
 assert.ok(stillPlanned.errors.some(error=>/manifest cycles differ from current legacy cycles/.test(error)))
})

test('A01 completed split history loses legacy cycle allowance while open history stays strict',()=>{
 const nodes=Object.keys(classified)
 const oldCycle=legacyCycles[0]
 assert.doesNotThrow(()=>enforceReleaseGraph({nodes,edges:[],cycles:[oldCycle],dynamic:[],unresolved:[]},legacyCycles))
 assert.throws(()=>enforceReleaseGraph({nodes,edges:[],cycles:[oldCycle],dynamic:[],unresolved:[]},[]),/AST release dependency regression/)
 const zero=structuredClone(loadArchitectureManifests())
 for(const entry of zero.cycles.cycles) entry.status='implemented'
 assert.deepEqual(openLegacyCycles(zero),[])
 const current=openLegacyCycles(loadArchitectureManifests())
 assert.deepEqual(current.map(group=>JSON.stringify([...group].sort())).sort(),legacyCycles.map(group=>JSON.stringify([...group].sort())).sort())
 assert.equal(openLegacyCycles({cycles:null}),null)
 const base=loadArchitectureManifests()
 const plannedEdges=base.cycles.cycles.flatMap(entry=>entry.currentEdges.map(edge=>({from:edge.from,to:edge.to})))
 const missingCurrent=validateArchitectureManifests({classified,edges:[],cycles:legacyCycles,manifests:base})
 assert.equal(missingCurrent.ok,false)
 assert.ok(missingCurrent.errors.some(error=>/current edge not in AST graph/.test(error)))
 const currentOk=validateArchitectureManifests({classified,edges:plannedEdges,cycles:legacyCycles,manifests:base})
 assert.deepEqual(currentOk.errors,[])
})

// Build a graph that is structurally consistent with the given cycle manifest, so cycle regressions
// are tested through the real release combination gate rather than incidental manifest typos.
const releaseCase=(mutate)=>{
 const manifests=structuredClone(loadArchitectureManifests())
 mutate?.(manifests)
 const entries=Array.isArray(manifests.cycles?.cycles)?manifests.cycles.cycles:[]
 const planned=entries.filter(e=>e&&e.status!=='implemented')
 const done=entries.filter(e=>e&&e.status==='implemented')
 const edges=[
  ...planned.flatMap(e=>(e.currentEdges??[]).map(({from,to})=>({from,to}))),
  ...done.flatMap(e=>[...(e.newEdges??[]),...(e.retainedEdges??[])].map(({from,to})=>({from,to}))),
 ]
 const graph={nodes:Object.keys(classified),edges,cycles:planned.map(e=>[...(e.members??[])]),dynamic:manifests.legacy.dynamicLoads.map(({from,kind,operand})=>({from,kind,operand})),unresolved:[]}
 return {manifests,classifiedMap:classified,graph}
}

test('A01-R2 release gate rejects new SCC registered synchronously in manifest (A01-R)',()=>{
 const a='dsh-dafeiyu-life/lib/durable-file-lock.mjs', b='dsh-dafeiyu-life/lib/context-budget.mjs'
 const e1={from:a,to:b,symbols:['synthetic-flow']}, e2={from:b,to:a,symbols:['synthetic-return']}
 // Control: without touching the manifest, a new SCC is already rejected by the combined gate.
 const control=releaseCase()
 control.graph.cycles=[...legacyCycles,[a,b]]
 assert.throws(()=>enforceReleaseArchitecture(control.graph,{classifiedMap:control.classifiedMap,manifests:control.manifests}),/AST release dependency regression/)
 // Attack: add SCC to AST cycles AND synchronously register it as planned-not-implemented in the editable manifest.
 const attack=releaseCase(m=>{
  m.cycles.cycles.push({id:'synthetic-new-scc',status:'planned-not-implemented',members:[a,b],currentEdges:[e1,e2],removedEdges:[e2],newEdges:[e1],retainedEdges:[e1],newModules:[],compatibility:['preserve behavior'],invariants:['no new cycles'],acceptance:['remove cycle']})
 })
 assert.throws(()=>enforceReleaseArchitecture(attack.graph,{classifiedMap:attack.classifiedMap,manifests:attack.manifests}),/AST release dependency regression/)
 // Reviewer reproduction path: validateArchitectureManifests + enforceReleaseGraph(graph, openLegacyCycles(m)) must both reject.
 const result=validateArchitectureManifests({classified,...attack.graph,legacyCycles,manifests:attack.manifests})
 assert.equal(result.ok,false)
 assert.ok(result.errors.some(error=>/open cycle exceeds approved legacy upper bound/.test(error)),JSON.stringify(result.errors))
 assert.throws(()=>enforceReleaseGraph(attack.graph,openLegacyCycles(attack.manifests)),/AST release dependency regression/)
 assert.equal(architectureRegressions(attack.graph,openLegacyCycles(attack.manifests)).expandedCycles.length>0,true)
 // verify-patch-apply.mjs must call the shared combined gate rather than wiring manifest-derived allowance by hand.
 const releaseSource=fs.readFileSync(new URL('../scripts/verify-patch-apply.mjs',import.meta.url),'utf8')
 assert.match(releaseSource,/enforceReleaseArchitecture\(ast, \{ classifiedMap: classified, manifests: manifestDoc \}\)/)
})

test('A01-R2 release gate rejects enlarged historical SCC even when manifest is updated together',()=>{
 const extraMember='dsh-dafeiyu-life/lib/durable-file-lock.mjs'
 const attack=releaseCase(m=>{
  const target=m.cycles.cycles[1]
  target.members=[...target.members,extraMember]
  target.currentEdges.push(
   {from:extraMember,to:'dsh-dafeiyu-life/lib/storage-location.mjs',symbols:['synthetic-expand']},
   {from:'dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs',to:extraMember,symbols:['synthetic-expand']},
  )
 })
 assert.deepEqual(attack.graph.cycles[1].slice().sort(),[...legacyCycles[1],extraMember].sort())
 assert.throws(()=>enforceReleaseArchitecture(attack.graph,{classifiedMap:attack.classifiedMap,manifests:attack.manifests}),/AST release dependency regression/)
 assert.equal(architectureRegressions(attack.graph,openLegacyCycles(attack.manifests)).expandedCycles.length>0,true)
 const manifestResult=validateArchitectureManifests({classified,...attack.graph,legacyCycles,manifests:attack.manifests})
 assert.equal(manifestResult.ok,false)
 assert.ok(manifestResult.errors.some(error=>/open cycle exceeds approved legacy upper bound/.test(error)),JSON.stringify(manifestResult.errors))
 // Module-set swap that keeps member count identical is still outside the approved group and rejected.
 const swapped=releaseCase(m=>{
  const target=m.cycles.cycles[1]
  target.members=[target.members[0],extraMember]
  target.currentEdges=[{from:target.members[0],to:extraMember,symbols:['x']},{from:extraMember,to:target.members[0],symbols:['y']}]
 })
 assert.throws(()=>enforceReleaseArchitecture(swapped.graph,{classifiedMap:swapped.classifiedMap,manifests:swapped.manifests}),/AST release dependency regression/)
})

test('A01-R2 completed historical cycles stay rejected on recurrence while open history may shrink',()=>{
 // Positive shrink 1: entry0 removed from manifest (resolved), only cycle[1] remains open in manifest and AST.
 const shrunkEntry=releaseCase(m=>{m.cycles.cycles.splice(0,1)})
 assert.doesNotThrow(()=>enforceReleaseArchitecture(shrunkEntry.graph,{classifiedMap:shrunkEntry.classifiedMap,manifests:shrunkEntry.manifests}))
 assert.deepEqual(shrunkEntry.graph.cycles.map(g=>[...g].sort()),[legacyCycles[1]].map(g=>[...g].sort()))
 // Positive shrink 2: approved 3-member SCC shrinks to a 2-member subset in both manifest and current SCC list.
 const shrunkMembers=releaseCase(m=>{
  const target=m.cycles.cycles[0]
  target.members=target.members.slice(1)
  target.currentEdges=target.currentEdges.filter(edge=>target.members.includes(edge.from)&&target.members.includes(edge.to))
  target.removedEdges=target.removedEdges.filter(edge=>target.currentEdges.some(c=>c.from===edge.from&&c.to===edge.to))
  target.newEdges=target.currentEdges.map(edge=>({...edge}))
  target.retainedEdges=[]
 })
 assert.equal(shrunkMembers.manifests.cycles.cycles[0].removedEdges.length>0,true)
 assert.doesNotThrow(()=>enforceReleaseArchitecture(shrunkMembers.graph,{classifiedMap:shrunkMembers.classifiedMap,manifests:shrunkMembers.manifests}))
 // Recurrence of full completed SCC without changing its implemented status -> rejected.
 const recur=releaseCase(m=>{m.cycles.cycles[0].status='implemented'})
 recur.graph.cycles=[...recur.graph.cycles,[...legacyCycles[0]]]
 assert.throws(()=>enforceReleaseArchitecture(recur.graph,{classifiedMap:recur.classifiedMap,manifests:recur.manifests}),/AST release dependency regression/)
 // Recurrence of even a 2-node subset of the completed 3-node SCC -> rejected (not re-admitted by legacyCycles).
 const pairRecur=releaseCase(m=>{m.cycles.cycles[0].status='implemented'})
 pairRecur.graph.cycles=[...pairRecur.graph.cycles,legacyCycles[0].slice(0,2)]
 assert.throws(()=>enforceReleaseArchitecture(pairRecur.graph,{classifiedMap:pairRecur.classifiedMap,manifests:pairRecur.manifests}),/AST release dependency regression/)
 // Deleting a completed entry from the manifest must not re-open allowance either.
 const removedEntry=releaseCase(m=>{m.cycles.cycles.splice(1,1)})
 assert.doesNotThrow(()=>enforceReleaseArchitecture(removedEntry.graph,{classifiedMap:removedEntry.classifiedMap,manifests:removedEntry.manifests}))
 removedEntry.graph.cycles.push([...legacyCycles[1]])
 assert.throws(()=>enforceReleaseArchitecture(removedEntry.graph,{classifiedMap:removedEntry.classifiedMap,manifests:removedEntry.manifests}),/AST release dependency regression/)
 // Flipping an implemented entry back to planned without valid open-cycle edge evidence also fails.
 const flipped=releaseCase(m=>{m.cycles.cycles[0].status='implemented'})
 flipped.manifests.cycles.cycles[0].status='planned-not-implemented'
 flipped.graph.cycles=[...flipped.graph.cycles,legacyCycles[0]]
 assert.throws(()=>enforceReleaseArchitecture(flipped.graph,{classifiedMap:flipped.classifiedMap,manifests:flipped.manifests}))
})

test('A01-R2 zero-SCC release combination passes and missing manifest cycles fails closed',()=>{
 const zero=releaseCase(m=>{m.cycles.cycles=[]})
 assert.doesNotThrow(()=>enforceReleaseArchitecture(zero.graph,{classifiedMap:zero.classifiedMap,manifests:zero.manifests}))
 assert.equal(zero.graph.cycles.length,0)
 zero.graph.cycles=[legacyCycles[1].slice()]
 assert.throws(()=>enforceReleaseArchitecture(zero.graph,{classifiedMap:zero.classifiedMap,manifests:zero.manifests}),/AST release dependency regression/)
 // Missing/invalid open cycle list in manifest must not fall back to full legacyCycles allowance.
 for(const badValue of [null,undefined]) {
  const broken=releaseCase(m=>{if(badValue===null)m.cycles.cycles=null;else delete m.cycles.cycles})
  assert.throws(()=>enforceReleaseArchitecture(broken.graph,{classifiedMap:broken.classifiedMap,manifests:broken.manifests}),/AST release dependency regression/)
 }
 assert.deepEqual(boundLegacyCycles(null),[])
 assert.deepEqual(boundLegacyCycles([['x','y']]),[])
 assert.deepEqual(boundLegacyCycles(legacyCycles).map(g=>[...g].sort()).sort(),legacyCycles.map(g=>[...g].sort()).sort())
})
