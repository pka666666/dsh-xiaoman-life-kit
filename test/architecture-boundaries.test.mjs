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
