import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {commitOnlineSettingsRestore,recoverOnlineSettingsRestore,onlineSettingsRestoreMarkerPath} from '../overlay/dsh-dafeiyu-life/lib/online-settings-restore.mjs'

const hash=value=>createHash('sha256').update(value).digest('hex')
function fixture(){
  const parent=mkdtempSync(join(tmpdir(),'online-settings-restore-'))
  const root=join(parent,'state')
  mkdirSync(root)
  return {parent,root,cleanup:()=>rmSync(parent,{recursive:true,force:true})}
}
function journalFixture(root,{state='prepared',target='duty.md',old='before',next='after',current=next}={}){
  const id=randomUUID(),directory=resolve(root)+'.online-settings-restore-'+id
  mkdirSync(directory)
  writeFileSync(join(directory,target+'.previous'),old)
  writeFileSync(join(root,target),current)
  const journal={version:1,id,state,directory,entries:[{name:target,nextHash:hash(next),previousHash:hash(old),snapshot:target+'.previous',staged:target+'.next'}]}
  writeFileSync(onlineSettingsRestoreMarkerPath(root),JSON.stringify(journal))
  return {journal,directory}
}

test('settings restore preparation validates the preview and stages without touching live files',async()=>{
  const {preparePortableSettingsRestore}=await import('../overlay/dsh-dafeiyu-life/lib/data-backup.mjs')
  const f=fixture()
  const makeBackup=files=>{
    const config={},sqlite={}
    return {format:'dsh-dafeiyu-life-backup',schema:2,config,files,sqlite,
      manifest:{algorithm:'sha256',files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(JSON.stringify(v))])),
        config:hash(JSON.stringify(config)),sqlite:hash(JSON.stringify(sqlite))}}
  }
  try{
    writeFileSync(join(f.root,'duty.md'),'old')
    const writes=preparePortableSettingsRestore(f.root,makeBackup({'duty.md':'new'}),{expected:makeBackup({'duty.md':'old'})})
    assert.equal(writes.length,1)
    assert.equal(writes[0].previous,'old')
    assert.equal(readFileSync(writes[0].tmp,'utf8'),'new')
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'old')
    for(const row of writes)rmSync(row.tmp,{force:true})
    assert.throws(()=>preparePortableSettingsRestore(f.root,makeBackup({'duty.md':'new'}),{expected:makeBackup({'duty.md':'stale'})}),/规则文件已变化/)
  }finally{f.cleanup()}
})

test('online restore commits only allowed settings files and removes its journal',()=>{
  const f=fixture()
  try{
    writeFileSync(join(f.root,'duty.md'),'old duty')
    writeFileSync(join(f.root,'comment-meme-rules.json'),'old rules')
    const writes=[]
    for(const [name,previous,next] of [['duty.md','old duty','new duty'],['comment-meme-rules.json','old rules','new rules']]){
      const tmp=join(f.root,name+'.stage')
      writeFileSync(tmp,next)
      writes.push({path:join(f.root,name),tmp,previous})
    }
    assert.equal(commitOnlineSettingsRestore(f.root,writes),2)
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'new duty')
    assert.equal(readFileSync(join(f.root,'comment-meme-rules.json'),'utf8'),'new rules')
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
    assert.deepEqual(recoverOnlineSettingsRestore(f.root),{recovered:false})
  }finally{f.cleanup()}
})

test('startup rolls back a partially committed multi-file transaction',()=>{
  const f=fixture()
  try{
    writeFileSync(join(f.root,'duty.md'),'after')
    writeFileSync(join(f.root,'comment-meme-rules.json'),'before rules')
    const id=randomUUID(),directory=resolve(f.root)+'.online-settings-restore-'+id
    mkdirSync(directory)
    writeFileSync(join(directory,'duty.md.previous'),'before duty')
    writeFileSync(join(directory,'comment-meme-rules.json.previous'),'before rules')
    const entries=[
      {name:'duty.md',nextHash:hash('after'),previousHash:hash('before duty'),snapshot:'duty.md.previous',staged:'duty.md.next'},
      {name:'comment-meme-rules.json',nextHash:hash('after rules'),previousHash:hash('before rules'),snapshot:'comment-meme-rules.json.previous',staged:'comment-meme-rules.json.next'},
    ]
    writeFileSync(onlineSettingsRestoreMarkerPath(f.root),JSON.stringify({version:1,id,state:'prepared',directory,entries}))
    assert.deepEqual(recoverOnlineSettingsRestore(f.root),{recovered:true,action:'rolled_back'})
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'before duty')
    assert.equal(readFileSync(join(f.root,'comment-meme-rules.json'),'utf8'),'before rules')
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
  }finally{f.cleanup()}
})

test('startup refuses to overwrite a target changed to an unexpected third value',()=>{
  const f=fixture()
  try{
    const {directory}=journalFixture(f.root,{current:'concurrent edit'})
    assert.throws(()=>recoverOnlineSettingsRestore(f.root),/既非原值也非新值/)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),true)
    assert.equal(existsSync(directory),true)
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'concurrent edit')
  }finally{f.cleanup()}
})

test('startup finalizes an already committed transaction without rolling it back',()=>{
  const f=fixture()
  try{
    const {directory}=journalFixture(f.root,{state:'committed'})
    assert.deepEqual(recoverOnlineSettingsRestore(f.root),{recovered:true,action:'finalized'})
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'after')
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
    assert.equal(existsSync(directory),false)
  }finally{f.cleanup()}
})

test('deferred settlement rolls back config and both rule files as one transaction',()=>{
  const f=fixture()
  try{
    const rows=[]
    for(const [name,old,next] of [['duty.md','old duty','new duty'],['comment-meme-rules.json','old rules','new rules'],['config.json','old config','new config']]){
      writeFileSync(join(f.root,name),old)
      const tmp=join(f.root,name+'.stage')
      writeFileSync(tmp,next)
      rows.push({path:join(f.root,name),tmp,previous:old})
    }
    const tx=commitOnlineSettingsRestore(f.root,rows,{deferFinalize:true})
    assert.equal(tx.count,3)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),true)
    assert.deepEqual(tx.rollback(),{recovered:true,action:'rolled_back'})
    for(const [name,old] of [['duty.md','old duty'],['comment-meme-rules.json','old rules'],['config.json','old config']])
      assert.equal(readFileSync(join(f.root,name),'utf8'),old)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
  }finally{f.cleanup()}
})

test('deferred settlement finalizes config and rule files only after readback approval',()=>{
  const f=fixture()
  try{
    const rows=[]
    for(const [name,old,next] of [['duty.md','old duty','new duty'],['comment-meme-rules.json','old rules','new rules'],['config.json','old config','new config']]){
      writeFileSync(join(f.root,name),old)
      const tmp=join(f.root,name+'.stage')
      writeFileSync(tmp,next)
      rows.push({path:join(f.root,name),tmp,previous:old})
    }
    const tx=commitOnlineSettingsRestore(f.root,rows,{deferFinalize:true})
    for(const [name,next] of [['duty.md','new duty'],['comment-meme-rules.json','new rules'],['config.json','new config']])
      assert.equal(readFileSync(join(f.root,name),'utf8'),next)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),true)
    assert.equal(tx.finalize(),3)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
    assert.deepEqual(recoverOnlineSettingsRestore(f.root),{recovered:false})
  }finally{f.cleanup()}
})

test('committed journal can finalize after snapshot cleanup was interrupted',()=>{
  const f=fixture()
  try{
    const {directory}=journalFixture(f.root,{state:'committed'})
    rmSync(directory,{recursive:true,force:true})
    assert.deepEqual(recoverOnlineSettingsRestore(f.root),{recovered:true,action:'finalized'})
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
    assert.equal(readFileSync(join(f.root,'duty.md'),'utf8'),'after')
  }finally{f.cleanup()}
})

test('account social grant ledgers are never valid restore transaction targets',()=>{
  const f=fixture()
  try{
    const target=join(f.root,'accounts','12345','social-grants.json')
    mkdirSync(join(f.root,'accounts','12345'),{recursive:true})
    const tmp=join(f.root,'grant.stage')
    writeFileSync(tmp,'new grant')
    assert.throws(()=>commitOnlineSettingsRestore(f.root,[{path:target,tmp,previous:null}]),/白名单/)
    assert.equal(existsSync(target),false)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
  }finally{f.cleanup()}
})

test('transaction rejects paths outside the editable settings allowlist',()=>{
  const f=fixture()
  try{
    const tmp=join(f.root,'state.json.stage')
    writeFileSync(tmp,'new')
    assert.throws(()=>commitOnlineSettingsRestore(f.root,[{path:join(f.root,'state.json'),tmp,previous:null}]),/白名单/)
    assert.equal(existsSync(join(f.root,'state.json')),false)
    assert.equal(existsSync(onlineSettingsRestoreMarkerPath(f.root)),false)
  }finally{f.cleanup()}
})
