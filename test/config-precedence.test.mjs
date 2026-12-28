import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveConfigPrecedence,normalizeHostConfig,findPluginSettingsRow} from '../overlay/dsh-dafeiyu-life/lib/config-precedence.mjs'

const keys=['masterEnabled','autoComment','perDay']
const defaults={masterEnabled:true,autoComment:true,perDay:50}

test('first launch bootstrap defaults never override host safety-off values',()=>{
  const resolved=resolveConfigPrecedence({
    keys,
    host:{...defaults,masterEnabled:false,autoComment:false},
    saved:{...defaults},
    touchedKeys:new Set(),
    user:{},
  })
  assert.equal(resolved.masterEnabled,false)
  assert.equal(resolved.autoComment,false)
  assert.equal(resolved.perDay,50)
})

test('explicit plugin-local preferences remain authoritative over host values',()=>{
  const resolved=resolveConfigPrecedence({
    keys,
    host:{...defaults,masterEnabled:false,autoComment:false,perDay:10},
    saved:{...defaults,masterEnabled:true,perDay:25},
    touchedKeys:new Set(['masterEnabled','perDay']),
    user:{masterEnabled:false,autoComment:false},
  })
  assert.equal(resolved.masterEnabled,true)
  assert.equal(resolved.autoComment,false)
  assert.equal(resolved.perDay,25)
})

test('explicit DSH user-layer values win when the plugin has no local preference',()=>{
  const resolved=resolveConfigPrecedence({
    keys,
    host:{...defaults,masterEnabled:false,autoComment:true},
    saved:{...defaults},
    touchedKeys:new Set(),
    user:{masterEnabled:false},
  })
  assert.equal(resolved.masterEnabled,false)
  assert.equal(resolved.autoComment,true)
})

test('missing settings descriptor still honors apply config and overlays only explicit local values',()=>{
  const resolved=resolveConfigPrecedence({
    keys,
    host:{...defaults,masterEnabled:false,autoComment:false,perDay:12},
    saved:{...defaults,perDay:30},
    touchedKeys:new Set(['perDay','pythonPath']),
    user:{},
  })
  assert.equal(resolved.masterEnabled,false)
  assert.equal(resolved.autoComment,false)
  assert.equal(resolved.perDay,30)
})

test('bootstrap defaults with an empty _set marker are not inferred as touched',()=>{
  const raw={...defaults,_set:[]}
  const touched=Array.isArray(raw._set)?new Set(raw._set):new Set(keys.filter(k=>JSON.stringify(raw[k])!==JSON.stringify(defaults[k])))
  const resolved=resolveConfigPrecedence({keys,host:{...defaults,masterEnabled:false},saved:raw,touchedKeys:touched,user:{}})
  assert.equal(resolved.masterEnabled,false)
})

test('real DSH accessor objects preserve host safety-off booleans and main Session id',()=>{
  const host={
    masterEnabled:{get:()=>false},
    autoComment:{get:()=>false},
    dmWatch:{get:()=>false},
    mainSessionId:{get:()=>'p0r2-main-0001'},
    dailyLimit:{get:()=>12},
  }
  const base={masterEnabled:true,autoComment:true,dmWatch:true,mainSessionId:'',dailyLimit:50}
  const normalized=normalizeHostConfig(host,base)
  assert.equal(normalized.masterEnabled,false)
  assert.equal(normalized.autoComment,false)
  assert.equal(normalized.dmWatch,false)
  assert.equal(normalized.mainSessionId,'p0r2-main-0001')
  assert.equal(normalized.dailyLimit,12)
})

test('throwing host accessors fail closed to the supplied base instead of crashing config load',()=>{
  const normalized=normalizeHostConfig({masterEnabled:{get(){throw Error('unavailable')}}},{masterEnabled:false})
  assert.equal(normalized.masterEnabled,false)
})

test('settings descriptor is found by its stable DSH loader namespace, not retired perDay schema',()=>{
  const rows=[
    {ns:'other-plugin',value:{mentionName:'x',overlayMcp:true}},
    {ns:'dafeiyu-life',value:{masterEnabled:false,mentionName:'x',overlayMcp:true},user:{masterEnabled:false}},
  ]
  const row=findPluginSettingsRow(rows,'dafeiyu-life')
  assert.equal(row.ns,'dafeiyu-life')
  assert.equal(row.value.masterEnabled,false)
  assert.equal(row.user.masterEnabled,false)
  assert.equal(findPluginSettingsRow([{ns:'dafeiyu-life',value:null}],'dafeiyu-life'),null)
})
