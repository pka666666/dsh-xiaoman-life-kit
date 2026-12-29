import test from 'node:test'
import assert from 'node:assert/strict'
import { boundaryViolations, addedCyclePairs, classified } from '../scripts/architecture-boundaries.mjs'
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
import { architectureRegressions, legacyCycles, classificationCoverage } from '../scripts/architecture-boundaries.mjs'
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

import { enforceReleaseGraph } from '../scripts/architecture-boundaries.mjs'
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
 const allowed=new Set(['infra','channel','bridge-protocol','runtime-contract','runtime-identity','runtime-config','privacy-policy','memory-kernel','behavior-kernel','behavior-application','observability'])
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

test('T01 2026-12-30 batch3 records representative Life owners and keeps mixed large modules pending',()=>{
 const allowed=new Set(['infra','channel','bridge-protocol','runtime-contract','runtime-identity','runtime-config','privacy-policy','memory-kernel','behavior-kernel','behavior-application','observability'])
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
 for(const pending of [
  'dsh-dafeiyu-life/index.js','dsh-dafeiyu-life/lib/long-term-memory.mjs','dsh-dafeiyu-life/lib/life-memory-gateway.mjs',
  'dsh-dafeiyu-life/lib/data-backup.mjs','dsh-dafeiyu-life/lib/cold-state-snapshot.mjs','dsh-dafeiyu-life/lib/life-willingness.mjs',
  'dsh-dafeiyu-life/lib/portable-disaster-queue.mjs','dsh-dafeiyu-life/lib/storage-migration-queue.mjs',
  'dsh-dafeiyu-life/lib/storage-location.mjs','dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs',
  'dsh-onebot-qq/lib/index.js','dsh-onebot-qq/lib/registry.js','dsh-onebot-qq/lib/client.js','dsh-onebot-qq/lib/replay.js',
 ]) assert.equal(Object.hasOwn(classified,pending),false,`${pending} must stay pending review`)
})

test('T01 remaining Life storage cycles stay registered as unapproved legacy cycles',()=>{
 const a=['dsh-dafeiyu-life/lib/cold-state-snapshot.mjs','dsh-dafeiyu-life/lib/portable-disaster-queue.mjs','dsh-dafeiyu-life/lib/storage-migration-queue.mjs']
 const b=['dsh-dafeiyu-life/lib/storage-location.mjs','dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs']
 assert.ok(legacyCycles.some(g=>JSON.stringify(g)===JSON.stringify(a)))
 assert.ok(legacyCycles.some(g=>JSON.stringify(g)===JSON.stringify(b)))
 assert.deepEqual(architectureRegressions({edges:[],cycles:legacyCycles}),{forbidden:[],expandedCycles:[]})
})
