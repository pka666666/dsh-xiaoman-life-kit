// L0: real guarded identity memory, SQLite queue, production QQ bridge and
// isolated OneBot adapter/outbound with only host/channel I/O replaced.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createQQOwnerBridgeSandbox } from './helpers/qq-owner-bridge-runtime-sandbox.mjs'
import { loadFacadeFactory, createFacade, cleanupDir, importOverlayLib } from './fixtures/prep-t08-t11/load-facade.mjs'
import { loadOutboundSandbox } from './helpers/onebot-outbound-sandbox.mjs'
import { createQQChannel } from '../shared/qq-bridge-channel.mjs'

const minute = 60_000
const baseText = '雨后的散步让我想起小巷里的暖色灯光，这次联想值得留给主人。'
const immediate = () => new Promise(resolve => setImmediate(resolve))

async function harness(t, {transport, configureFacade} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-basis-'))
  const sandbox = await createQQOwnerBridgeSandbox()
  const {createLongTermMemory} = await loadFacadeFactory()
  const facade = createFacade(createLongTermMemory, path.join(root,'mem'))
  configureFacade?.(facade)
  const {createConservativeMemoryGuard} = await importOverlayLib('conservative-memory-guard.mjs')
  let clock = Date.parse('2026-12-30T02:00:00Z'), sender
  const guard = createConservativeMemoryGuard({dataDir:path.join(root,'guard'),now:()=>clock})
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  let bridge
  const open = () => sandbox.module.createQQOwnerBridge({
    dataDir:path.join(root,'qq'), getConfig:()=>({masterEnabled:true,qqOwnerProactiveEnabled:true,qqOwnerProactiveCooldownMinutes:5,qqOwnerProactiveDailyLimit:2}),
    getLongTermMemory:()=>memory,getMemoryGuard:()=>guard,getOwnerId:()=> '123456',
    sendOwnerPrivate: args=>sender ? sender(args) : (sent.push(args.text),{ok:true}),
    now:()=>clock,logger:{warn(){}},
  })
  bridge = open()
  t.after(()=>{bridge.close();facade.stop();sandbox.close();cleanupDir(root)})
  const db = fn => {const d=new DatabaseSync(bridge.status().storeFile);try{return fn(d)}finally{d.close()}}
  const file = path.join(facade.storeDir, 'dafeiyu.json')
  const add = (text=baseText, n=1) => {
    const result=memory.addReflectedMemories([{text,candidateIds:['c-'+String(n).padStart(18,'a')],sourceKey:'reflection:'+n}])
    assert.equal(result.added,1)
    return memory.activeMemories().find(m=>m.id===result.rows[0].id)
  }
  const prime = async () => {
    assert.equal(bridge.queueProactive('主人，这是先前的一条普通分享。').queued,true)
    assert.equal((await bridge.flushProactive()).sent,1)
    clock+=minute
  }
  await prime()
  if(transport)sender=transport
  return {get bridge(){return bridge},memory,facade,file,db,sent,add,advance:ms=>{clock+=ms},setSender:fn=>{sender=fn},
    restart(){bridge.close();bridge=open()},async enqueue(row){bridge.notifyLifeReflection([row]);await immediate();assert.ok(bridge.status().pendingProactive>0)}}
}

test('G3 长反思带截断标注：真实身份有效且重启仍发送', async t=>{
  const h=await harness(t)
  const row=h.add('雨后走过的小路很安静，树叶还挂着水滴。'.repeat(15))
  assert.ok(row.text.length>240)
  await h.enqueue(row);h.restart();h.advance(5*minute)
  assert.equal((await h.bridge.flushProactive()).sent,1)
  assert.equal(h.sent.length,2)
})

test('G3 存储瞬时缺失/损坏：不退役、不写 seen，恢复后同一项发出', async t=>{
  const h=await harness(t),row=h.add()
  await h.enqueue(row);h.advance(5*minute)
  const original=fs.readFileSync(h.file)
  fs.renameSync(h.file,h.file+'.offline')
  try {
    assert.equal((await h.bridge.flushProactive()).reason,'basis-unavailable')
    assert.equal(h.bridge.status().pendingProactive,1)
  } finally {fs.renameSync(h.file+'.offline',h.file)}
  h.advance(61_000);fs.writeFileSync(h.file,'{broken')
  try {assert.equal((await h.bridge.flushProactive()).reason,'basis-unavailable')}
  finally {fs.writeFileSync(h.file,original)}
  assert.equal(h.db(d=>d.prepare('SELECT count(*) AS n FROM outbox_seen').get().n),1)
  h.restart();h.advance(5*minute)
  assert.equal((await h.bridge.flushProactive()).sent,1)
  assert.equal(h.sent.length,2)
})

test('G3 同文异源：原行删除后不借另一个反思身份发送；退役不占额度', async t=>{
  const h=await harness(t),row=h.add()
  await h.enqueue(row)
  // A legacy/preexisting store can contain duplicate text even though current
  // memory admission deduplicates it. Inject only synthetic fixture data.
  const raw=JSON.parse(fs.readFileSync(h.file,'utf8'))
  const orig=raw.memories.find(m=>m.id===row.id)
  raw.memories.push({...orig,id:'mOtherReflection',sourceKey:'reflection:other',evidenceKeys:['c-bbbbbbbbbbbbbbbbbb']})
  fs.writeFileSync(h.file,JSON.stringify(raw))
  assert.equal(h.memory.remove(row.id),true)
  assert.ok(h.memory.activeMemories().some(m=>m.id==='mOtherReflection'))
  const other=h.memory.activeMemories().find(m=>m.id==='mOtherReflection')
  await h.enqueue(other)
  assert.equal(h.bridge.status().pendingProactive,2,'same display but different identities')
  h.advance(5*minute)
  assert.equal((await h.bridge.flushProactive()).skipped,'basis-no-longer-valid')
  assert.equal(h.db(d=>d.prepare("SELECT value FROM meta WHERE key='outbox.dayCount'").get().value),'1')
  assert.equal(h.db(d=>d.prepare("SELECT count(*) AS n FROM outbox_seen WHERE outcome='basis-invalid'").get().n),1)
  h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent,1)
  assert.equal(h.sent.length,2)
})

test('G3 无原始身份的历史队列项不按文本猜测，普通分享保持可用', async t=>{
  const h=await harness(t),row=h.add()
  h.db(d=>d.prepare("INSERT INTO outbox(id,text,reason,created_at) VALUES(?,?,?,?)").run('legacy',row.text,'life-reflection',Date.parse('2026-12-30T02:01:00Z')))
  h.advance(5*minute)
  assert.equal((await h.bridge.flushProactive()).skipped,'basis-no-longer-valid')
  assert.equal(h.bridge.status().pendingProactive,0)
  assert.equal(h.sent.length,1)
  assert.equal(h.bridge.queueProactive('另一条没有反思依据的日常分享。').queued,true)
  h.advance(61_000);assert.equal((await h.bridge.flushProactive()).sent,1)
})

test('G3 v1 SQLite 增量迁移保留历史记录，不猜旧反思身份', async t=>{
  const h=await harness(t),row=h.add()
  h.db(d=>{
    d.exec('ALTER TABLE outbox DROP COLUMN basis; ALTER TABLE outbox_seen DROP COLUMN outcome; PRAGMA user_version=1')
    d.prepare("INSERT INTO outbox(id,text,reason,created_at) VALUES(?,?,?,?)").run('v1',row.text,'life-reflection',Date.parse('2026-12-30T02:01:00Z'))
  })
  h.restart()
  assert.equal(h.db(d=>d.prepare('PRAGMA user_version').get().user_version),2)
  assert.equal(h.db(d=>d.prepare("SELECT outcome FROM outbox_seen").get().outcome),'legacy')
  h.advance(5*minute)
  assert.equal((await h.bridge.flushProactive()).skipped,'basis-no-longer-valid')
  assert.equal(h.sent.length,1)
})

test('G3 提交成功的准确反思行不依赖后续列表读取，重复不通知', async t=>{
  const h=await harness(t,{configureFacade: f=>{f.list=()=>{throw Error('temporary list failure')}}})
  const items=[{text:baseText,candidateIds:['c-aaaaaaaaaaaaaaaaaa'],sourceKey:'reflection:callback'}]
  let calls=0
  const onCommitted=rows=>{calls++;assert.equal(rows.length,1);h.bridge.notifyLifeReflection(rows)}
  assert.equal(h.memory.addReflectedMemories(items,{onCommitted}).added,1)
  await immediate()
  assert.equal(h.bridge.status().pendingProactive,1)
  assert.equal(h.memory.addReflectedMemories(items,{onCommitted}).added,0)
  assert.equal(calls,1)
  h.advance(5*minute);assert.equal((await h.bridge.flushProactive()).sent,1)
})

// Extract the actual lifecycle closure unchanged, with explicit host bindings.
// The real shared channel and actual OutboundPipeline serial queue + sendMsg
// execute; only the RPC is a deterministic replacement.
async function wireTransport() {
  const {OutboundPipeline}=await loadOutboundSandbox()
  const code=fs.readFileSync(new URL('../overlay/dsh-onebot-qq/lib/index.js',import.meta.url),'utf8')
  const start=code.indexOf('const qqSendOwnerPrivate = async')
  const end=code.indexOf('// 小满 life 自主分享出口',start)
  assert.ok(start>=0&&end>start)
  const connection={selfId:'987654'}, policy={lifeOwnerQQ:'123456',adminUsers:['123456']}
  let call=async()=>({message_id:'1'})
  const wire=[]
  const pipeline=new OutboundPipeline({config:{sensitivePatterns:[],textImageThreshold:0},connected:()=>true,selfId:()=>connection.selfId,log(){},call:async(...args)=>{wire.push(args);return call(...args)}})
  const bridge={stopping:false,sendToChat:pipeline.sendToChat.bind(pipeline)}
  const fn=new Function('connection','policy','bridge','resolveLifeOwnerId','lifeOwnerQQ','transportGeneration',code.slice(start,end)+'\nreturn qqSendOwnerPrivate;')(connection,policy,bridge,(id,admins)=>admins.includes(id)?id:'','123456',0)
  const channel=createQQChannel();channel.bindOwnerTransport({ownerId:'123456',sendOwnerPrivate:fn})
  return {pipeline,wire,send:channel.sendOwnerPrivate.bind(channel),setCall:fn=>{call=fn}}
}

test('G3 实际 OneBot 串行等待删依据：未提交 RPC，退役不消耗额度', async t=>{
  const h=await harness(t),row=h.add(),w=await wireTransport()
  h.setSender(w.send);await h.enqueue(row);h.advance(5*minute)
  let release;const hold=new Promise(r=>{release=r})
  const barrier=w.pipeline.enqueue('private:123456',()=>hold)
  const pending=h.bridge.flushProactive()
  await immediate();assert.equal(w.wire.length,0)
  assert.equal(h.memory.remove(row.id),true)
  release();await barrier
  assert.equal((await pending).skipped,'basis-no-longer-valid')
  assert.equal(w.wire.length,0)
  assert.equal(h.db(d=>d.prepare("SELECT value FROM meta WHERE key='outbox.dayCount'").get().value),'1')
})

test('G3 OneBot 串行等待中读取失败，不视为已提交或已退役',async t=>{
  const h=await harness(t),row=h.add(),w=await wireTransport()
  h.setSender(w.send);await h.enqueue(row);h.advance(5*minute)
  let release;const hold=new Promise(r=>{release=r})
  const barrier=w.pipeline.enqueue('private:123456',()=>hold)
  const pending=h.bridge.flushProactive()
  await immediate();fs.renameSync(h.file,h.file+'.offline')
  release();await barrier
  try {
    assert.equal((await pending).reason,'basis-unavailable')
    assert.equal(w.wire.length,0)
    assert.equal(h.bridge.status().pendingProactive,1)
  } finally {fs.renameSync(h.file+'.offline',h.file)}
  h.advance(61_000);assert.equal((await h.bridge.flushProactive()).sent,1);assert.equal(w.wire.length,1)
})

test('G3 外部 RPC 已发起才删除：真实确认送达照实结算，审计已送达后依据失效，不重发',async t=>{
  const h=await harness(t),row=h.add(),w=await wireTransport()
  h.setSender(w.send);await h.enqueue(row);h.advance(5*minute)
  let release;w.setCall(()=>new Promise(r=>{release=r}))
  const pending=h.bridge.flushProactive()
  await immediate();assert.equal(w.wire.length,1)
  assert.equal(h.memory.remove(row.id),true)
  release({message_id:'confirmed'})
  const result=await pending
  assert.equal(result.sent,1);assert.equal(result.basisAfterSend,'invalid')
  assert.equal(h.db(d=>d.prepare("SELECT count(*) AS n FROM outbox_seen WHERE outcome='sent-basis-invalidated'").get().n),1)
  assert.equal(h.bridge.status().pendingProactive,0)
  h.advance(10*minute);assert.equal((await h.bridge.flushProactive()).sent,0);assert.equal(w.wire.length,1)
})

test('G3 外部 RPC 已发起但结果未知：保留未知结果、清空正文，不自动重试',async t=>{
  const h=await harness(t),row=h.add(),w=await wireTransport()
  h.setSender(w.send);await h.enqueue(row);h.advance(5*minute)
  let reject;w.setCall(()=>new Promise((_r,j)=>{reject=j}))
  const pending=h.bridge.flushProactive()
  await immediate();assert.equal(w.wire.length,1)
  assert.equal(h.memory.remove(row.id),true)
  reject(Error('ambiguous RPC'))
  assert.equal((await pending).reason,'outcome-unknown')
  const failed=h.db(d=>d.prepare("SELECT state,text,error FROM outbox").get())
  assert.equal(failed.state,'failed');assert.equal(failed.text,'');assert.equal(failed.error,'outcome-unknown')
  h.advance(10*minute);assert.equal((await h.bridge.flushProactive()).sent,0);assert.equal(w.wire.length,1)
})
