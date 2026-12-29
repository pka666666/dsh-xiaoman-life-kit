import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import * as agreement from '../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'
import {createQQChannel, installQQChannel, readQQChannel} from '../shared/qq-bridge-channel.mjs'

// Exercise the actual startup block with only its declared agreement imports.
// The full host package is not installed in this offline test.
const source=readFileSync(new URL('../overlay/dsh-dafeiyu-life/index.js',import.meta.url),'utf8').replaceAll('\r\n','\n')
const imports=source.match(/^import\s*\{([^}]+)\}\s*from '\.\/lib\/life-agreement-application\.mjs'/m)[1]
const declared=Object.fromEntries(imports.split(',').map(name=>[name.trim(),agreement[name.trim()]]))
const start=source.indexOf('  try {\n    const qqChannel=createQQChannel()')
const end=source.indexOf('\n',source.indexOf('QQ 主人私聊共享通道未挂上',start))
assert.ok(start>=0 && end>start)
function boot(host={},fail=false){
  const timers=new Set(), errors=[]
  let channel, closed=0, dispose, options
  const ownerAgreement=()=>({ok:true})
  const context={...declared,ownerAgreement,qqOwnerBridge:null,stateDir:'isolated',refreshCfg(){},
    createQQChannel:()=>channel=createQQChannel(),
    createQQOwnerBridge:args=>{
      options=args
      return {getOwnerAgreementTool:()=>args.ownerAgreementTool,close(){closed++}}
    },
    installQQChannel:value=>installQQChannel(value,host),
    ctx:{effect(register){dispose=register();if(fail)throw Error('activation rejected')}},
    setInterval:fn=>{timers.add(fn);return fn},clearInterval:fn=>timers.delete(fn),
    log:message=>errors.push(message)}
  runInNewContext(source.slice(start,end),context)
  return {channel,timers,errors,options,ownerAgreement,dispose,closed:()=>closed,context}
}

test('Life registers its existing agreement schema and releases stale QQ channel references on reload',()=>{
  const host={}
  const first=boot(host)
  assert.deepEqual(first.errors,[])
  assert.equal(first.options.ownerAgreement,first.ownerAgreement)
  assert.equal(first.channel.getOwnerAgreementTool(),agreement.ownerAgreementTool)
  assert.equal(readQQChannel(host),first.channel)
  assert.equal(first.timers.size,1)
  const next=boot(host)
  first.dispose()
  first.dispose()
  assert.equal(first.channel.getOwnerAgreementTool(),null)
  assert.equal(first.timers.size,0)
  assert.equal(first.closed(),1)
  assert.equal(first.context.qqOwnerBridge,null)
  assert.equal(readQQChannel(host),next.channel)
  next.dispose()
  assert.equal(readQQChannel(host),null)
})

test('failed Life effect registration releases bridge and timer without replacing a live channel',()=>{
  const host={}
  const live=boot(host)
  const rejected=boot(host,true)
  assert.match(rejected.errors[0],/activation rejected/)
  assert.equal(rejected.timers.size,0)
  assert.equal(rejected.closed(),1)
  assert.equal(rejected.channel.getOwnerAgreementTool(),null)
  assert.equal(readQQChannel(host),live.channel)
  rejected.dispose()
  assert.equal(rejected.closed(),1)
  live.dispose()
})
