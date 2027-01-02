// R4-D06-R8 regression copy of PR #62 pr58-consistency.mjs (original kept byte-identical
// as historical evidence; only the bundle-template seed is made healthy because the
// export entry now refuses an ambiguous empty canonical). All assertions unchanged.
// R4-D06-R4 isolated adversarial supplement. Pass a disposable release stage,
// never a user profile. All memory data below is generated under os.tmpdir().
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

if(!process.argv[2])throw Error('usage: verify-identity-recovery-consistency.mjs <verified-stage>')
const lib=path.resolve(process.argv[2],'profiles/acceptance/node_modules/dsh-dafeiyu-life/lib')
const {createLongTermMemory,readIdentityMemoryRecoveryState}=await import(pathToFileURL(path.join(lib,'long-term-memory.mjs')))
const backup=await import(pathToFileURL(path.join(lib,'data-backup.mjs')))
const {DEFAULT_MEMORY_POLICY}=await import(pathToFileURL(path.join(lib,'identity-memory-store.mjs')))
const {createMainSessionRecovery}=await import(pathToFileURL(path.join(lib,'main-session-recovery.mjs')))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'r4-d06-r4-'))
const name='long-term-memory/dafeiyu.json'
const dir=d=>path.join(d,'long-term-memory')
const file=d=>path.join(d,name)
const row=(id,text='synthetic memory')=>({id,text,category:'event',tags:[]})
const state=(memories=[],deleted=[])=>({version:3,scope:'dafeiyu-identity',policy:{},memories,deleted,traces:[]})
const text=v=>JSON.stringify(v,null,2)+'\n'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const snapshot=d=>{
  const out={}
  const walk=p=>{for(const e of fs.readdirSync(p,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const f=path.join(p,e.name),rel=path.relative(d,f);out[rel]=e.isDirectory()?'dir':createHash('sha256').update(fs.readFileSync(f)).digest('hex');if(e.isDirectory())walk(f)
  }}
  walk(d);return out
}
const make=n=>{const d=path.join(root,n);fs.mkdirSync(d);return d}
const write=(d,v,filename='dafeiyu.json')=>{fs.mkdirSync(dir(d),{recursive:true});fs.writeFileSync(path.join(dir(d),filename),text(v))}
const read=d=>JSON.parse(fs.readFileSync(file(d),'utf8'))
const facade=d=>createLongTermMemory({dataDir:d,getConfig:()=>({}),defineTool:x=>x,logger:{warn(){}}})
// Bundle template seeds from an authoritative store-written empty ledger: the
// export entry now shares the restore classification and refuses an ambiguous
// empty canonical (policy:{} with no legacy sources) instead of emitting it.
const seed=make('backup');write(seed,{version:3,scope:'dafeiyu-identity',policy:{...DEFAULT_MEMORY_POLICY},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]})
const template=backup.createLifeMemoryBackup(seed)
const bundle=files=>({...template,files,hashes:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(v)]))})
const input=v=>bundle({...template.files,[name]:text(v)})
const modes=['ordinary','cold','facade']
function restore(mode,d,incoming){
  if(mode==='ordinary'){backup.restoreLifeMemoryBackup(d,input(incoming));return read(d)}
  if(mode==='cold')return JSON.parse(backup.protectMemoryRollbackFiles(d,input(incoming).files)[name])
  facade(d).restoreBackup(incoming);return read(d)
}
function ids(v){return v.memories.map(r=>r.id).sort()}
const tests=[]
function test(label,fn){try{fn();tests.push(true);console.log('PASS '+label)}catch(e){tests.push(false);console.error('FAIL '+label,e)}}
try{
  test('legacy deletion replay precedes dedupe; canonical takes precedence thereafter',()=>{
    const deleted=row('gone','same synthetic text'),keep=row('other','same synthetic text'),legacy={text:'no-id synthetic'}
    const setup=d=>{
      write(d,{memories:[deleted,keep,legacy]},'session-a.json')
      write(d,{memories:[],deleted:[deleted,legacy]},'session-z.json')
    }
    const d=make('normal-migrate');setup(d)
    const before=snapshot(d)
    const plan=readIdentityMemoryRecoveryState(dir(d))
    assert.deepEqual(snapshot(d),before)
    assert.deepEqual(ids(plan.data),['other'])
    assert.equal(plan.data.deleted[1].id,undefined)
    assert.deepEqual(facade(d).list().map(x=>x.id),['other'])
    assert.equal(read(d).deleted.length,2)
    write(d,{memories:[],deleted:[row('other','same synthetic text')]},'session-z.json')
    assert.deepEqual(facade(d).list().map(x=>x.id),['other'])
    for(const mode of modes){
      const dest=make('migration-'+mode);setup(dest)
      const old=snapshot(dest)
      const result=restore(mode,dest,state([deleted,keep,row('old','no-id synthetic')]))
      assert.deepEqual(ids(result),['other'])
      assert.equal(result.deleted.length,2)
      if(mode==='cold')assert.deepEqual(snapshot(dest),old)
    }
  })
  test('aggregate legacy capacity checked before mutation; normal read also fails closed',()=>{
    const rows=Array.from({length:1501},(_,i)=>row('t'+i,'synthetic tomb '+i))
    for(const mode of [...modes,'read']){
      const d=make('aggregate-'+mode)
      write(d,{memories:[],deleted:rows.slice(0,800)},'session-a.json')
      write(d,{memories:[],deleted:rows.slice(800)},'session-z.json')
      const before=snapshot(d)
      assert.throws(()=>mode==='read'?facade(d).list():restore(mode,d,state([rows[0]])),/数量|限制/)
      assert.deepEqual(snapshot(d),before)
    }
  })
  test('exact deletion capacity accepted, overflow remove and normal repair fail without dropping tombstones',()=>{
    const rows=Array.from({length:1500},(_,i)=>row('t'+i,'synthetic tomb '+i))
    const alive=row('new','another row')
    for(const mode of modes){
      const d=make('boundary-'+mode);write(d,state([alive],rows))
      const result=restore(mode,d,state([rows[0],alive]))
      assert.deepEqual(ids(result),['new']);assert.equal(result.deleted.length,1500)
    }
    const d=make('remove-full');write(d,state([alive],rows))
    const before=snapshot(d)
    assert.throws(()=>facade(d).remove('new'));assert.deepEqual(snapshot(d),before)
    const bad={...row('bad','主人喜欢「什么」'),source:'owner-deterministic',事实键:'主人.偏好.饮料'}
    write(d,state([bad],rows));const beforeRepair=snapshot(d)
    assert.throws(()=>facade(d).list());assert.deepEqual(snapshot(d),beforeRepair)
  })
  test('successful recovery repairs deterministic fact only in candidate image, same deletion across entries',()=>{
    const bad={...row('bad','主人喜欢「什么」'),source:'owner-deterministic',事实键:'主人.偏好.饮料'}
    const keep=row('keep','independent')
    for(const mode of modes){
      const d=make('repair-'+mode);write(d,state([bad,keep]))
      const before=snapshot(d)
      const result=restore(mode,d,state([bad,keep]))
      assert.deepEqual(ids(result),['keep']);assert.equal(result.deleted[0].id,'bad')
      if(mode==='cold')assert.deepEqual(snapshot(d),before)
    }
    const d=make('repair-normal');write(d,state([bad,keep]))
    assert.deepEqual(facade(d).list().map(r=>r.id),['keep'])
    assert.equal(read(d).deleted[0].id,'bad')
  })
  test('legacy-only backup adapted before recovery, archived sources unchanged in detached target',()=>{
    const gone=row('gone'),keep=row('keep','independent')
    const legacy={'long-term-memory/session-old.json':text({memories:[gone,keep],deleted:[gone]})}
    const files={...template.files,...legacy};delete files[name]
    const original=structuredClone(files)
    const d=make('legacy-incoming-o');backup.restoreLifeMemoryBackup(d,bundle(files));assert.deepEqual(ids(read(d)),['keep'])
    const c=make('legacy-incoming-c');const detached=backup.protectMemoryRollbackFiles(c,files)
    assert.deepEqual(ids(JSON.parse(detached[name])),['keep']);assert.deepEqual(files,original)
    const src=make('legacy-export');write(src,{memories:[gone,keep],deleted:[gone]},'session-old.json')
    const before=snapshot(src);const exported=backup.createLifeMemoryBackup(src)
    assert.deepEqual(ids(JSON.parse(exported.files[name])),['keep']);assert.deepEqual(snapshot(src),before)
  })
  test('injected facade rename and ordinary stage/commit failures preserve bytes and directory shape',()=>{
    for(const mode of ['facade','ordinary-stage','ordinary-commit']){
      const d=make('io-'+mode)
      if(mode==='ordinary-commit'){
        write(d,state([row('current')]))
        fs.mkdirSync(path.join(d,'life-memory'))
        fs.writeFileSync(path.join(d,'life-memory','episodic.json'),text({version:1,episodes:[],archiveKeys:[],updatedAt:1}))
        createMainSessionRecovery({dataDir:d}).bind({scope:'a'.repeat(64),policy:'b'.repeat(64)},1)
      }
      const before=snapshot(d),originalRename=fs.renameSync,originalWrite=fs.writeFileSync
      let injected=false
      try{
        fs.renameSync=(from,to)=>{if(!injected&&String(to)===file(d)&&mode!=='ordinary-stage'){injected=true;throw Object.assign(Error('injected rename'),{code:'EIO'})}return originalRename(from,to)}
        fs.writeFileSync=(target,value,options)=>{if(!injected&&mode==='ordinary-stage'&&String(target).includes('dafeiyu.json.restore-')){injected=true;originalWrite(target,'partial',options);throw Object.assign(Error('injected stage write'),{code:'EIO'})}return originalWrite(target,value,options)}
        syncBuiltinESMExports()
        assert.throws(()=>restore(mode==='facade'?'facade':'ordinary',d,state([row('incoming')])),/injected/)
      }finally{fs.renameSync=originalRename;fs.writeFileSync=originalWrite;syncBuiltinESMExports()}
      assert.equal(injected,true);assert.deepEqual(snapshot(d),before)
    }
  })
}finally{fs.rmSync(root,{recursive:true,force:true})}
console.log(JSON.stringify({total:tests.length,passed:tests.filter(Boolean).length,failed:tests.filter(x=>!x).length}))
if(tests.some(x=>!x))process.exitCode=1
