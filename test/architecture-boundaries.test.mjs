import test from 'node:test'
import assert from 'node:assert/strict'
import { boundaryViolations, addedCyclePairs } from '../scripts/architecture-boundaries.mjs'
test('classified kernel cannot import channel; application can import kernel',()=>{
 const layers={memory:'memory-kernel',qq:'channel',app:'behavior-application'}
 const bad={from:'memory',to:'qq'}
 assert.deepEqual(boundaryViolations({edges:[bad,{from:'app',to:'memory'}]},layers),[bad])
})
test('cycle expansion detects newly mutually reachable modules',()=>{
 assert.deepEqual(addedCyclePairs([['a','b']],[['a','b','c']]),[['a','c'],['b','c'],['c','c']])
 assert.deepEqual(addedCyclePairs([['a','b']],[['a','b']]),[])
})
