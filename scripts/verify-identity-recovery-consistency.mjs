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
  // R4-D06-R5: one locale-independent source order and deterministic legacy
  // identities for the live reader and the backup adapter (B-R4-1 regression).
  // names[1] carries from-0 and names[0] carries from-1, so the surviving id reveals the source order rather than the write order.
  const pairs=[['session-a.json','session-B.json'],['Z.json','a.json'],['session-1.json','session_1.json'],['session-x_1.json','session-x-1.json'],['A_1-B.json','A-1_B.json']]
  const legacyDirs=names=>Object.fromEntries(names.map((file,i)=>['long-term-memory/'+file,text({memories:[{...row('from-'+(1-i)),text:'synthetic duplicate legacy text'}],deleted:[]})]))
  const legacyBundle=names=>{const files={...template.files,...legacyDirs(names)};delete files[name];return bundle(files)}
  test('R5 mixed-case, hyphen and underscore legacy names: live migration, cold adaptation, ordinary restore and export pick one identical surviving id',()=>{
    for(const names of pairs){
      const d=make('r5-order-'+names[0]);write(d,{memories:[{...row('from-0'),text:'synthetic duplicate legacy text'}],deleted:[]},names[1]);write(d,{memories:[{...row('from-1'),text:'synthetic duplicate legacy text'}],deleted:[]},names[0])
      const live=ids({memories:facade(d).list().map(x=>({id:x.id}))});assert.equal(live.length,1)
      // The property under test is agreement between every path; when the kernel exposes its order rule, live must also follow it.
      const expected=live[0]
      if(typeof listLegacyIdentityMemoryFiles==='function')assert.deepEqual(live,[names[0]===listLegacyIdentityMemoryFiles(names)[0]?'from-1':'from-0'],names.join())
      const c=make('r5-cold-'+names[0]);write(c,state())
      assert.deepEqual(ids(JSON.parse(backup.protectMemoryRollbackFiles(c,legacyDirs(names))[name])),[expected])
      const o=make('r5-ord-'+names[0]);backup.restoreLifeMemoryBackup(o,legacyBundle(names));assert.deepEqual(ids(read(o)),[expected])
      const src=make('r5-export-'+names[0]);fs.mkdirSync(dir(src));for(const [k,v] of Object.entries(legacyDirs(names)))fs.writeFileSync(path.join(src,k),v)
      assert.deepEqual(ids(JSON.parse(backup.createLifeMemoryBackup(src).files[name])),[expected])
    }
  })
  test('R5 delete after live migration, then restore the pre-migration legacy-only export through O/C/F: text stays deleted',()=>{
    for(const names of pairs){
      const textValue='synthetic duplicate legacy text',d=make('r5-resurrect-'+names[0]);fs.mkdirSync(dir(d))
      for(const [k,v] of Object.entries(legacyDirs(names)))fs.writeFileSync(path.join(d,k),v)
      const exported=backup.createLifeMemoryBackup(d),memory=facade(d),live=ids({memories:memory.list().map(x=>({id:x.id}))})
      assert.equal(live.length,1);assert.equal(memory.remove(live[0]),true)
      const cold=JSON.parse(backup.protectMemoryRollbackFiles(d,exported.files)[name])
      assert.deepEqual(cold.memories,[]);assert.deepEqual(cold.deleted.map(x=>x.id),live)
      backup.restoreLifeMemoryBackup(d,exported);assert.deepEqual(ids(read(d)),[]);assert.deepEqual(read(d).deleted.map(x=>x.id),live)
      memory.restoreBackup(JSON.parse(exported.files[name]));assert.deepEqual(ids(read(d)),[]);assert.ok(!read(d).memories.some(x=>x.text===textValue))
    }
  })
  test('R5 legal same-text different-id memories stay independent: deleting one id never removes the other on restore',()=>{
    const d=make('r5-same-text');write(d,state([{...row('dup-a'),text:'synthetic same text'},{...row('dup-b'),text:'synthetic same text'},{...row('other'),text:'synthetic other text'}]))
    const memory=facade(d);assert.equal(memory.remove('dup-a'),true)
    for(const mode of modes){
      const restored=restore(mode,d,state([{...row('dup-a'),text:'synthetic same text'},{...row('dup-b'),text:'synthetic same text'},{...row('other'),text:'synthetic other text'}]))
      assert.deepEqual(ids(restored),['dup-b','other']);assert.deepEqual(restored.deleted.map(x=>x.id),['dup-a'])
    }
  })
  test('R5 legacy rows without ids and repeated ids across files get deterministic identities on both paths',()=>{
    const noId=[{text:'synthetic id-less legacy row',category:'event'},{text:'synthetic id-less legacy row',category:'event'}]
    const files={'long-term-memory/session-a.json':text({memories:[noId[0],{...row('dup'),text:'synthetic dup first'}],deleted:[]}),
      'long-term-memory/session-B.json':text({memories:[noId[1],{...row('dup'),text:'synthetic dup second'}],deleted:[]})}
    const live=make('r5-identity-live');fs.mkdirSync(dir(live));for(const [k,v] of Object.entries(files))fs.writeFileSync(path.join(live,k),v)
    const liveIds=ids({memories:facade(live).list().map(x=>({id:x.id}))}),coldIds=ids(JSON.parse(backup.protectMemoryRollbackFiles(make('r5-identity-cold'),files)[name]))
    const adapted={...template.files,...files};delete adapted[name]
    const o=make('r5-identity-ord');backup.restoreLifeMemoryBackup(o,bundle(adapted))
    assert.deepEqual(liveIds,coldIds);assert.deepEqual(liveIds,ids(read(o)));assert.equal(liveIds.length,3)
    assert.ok(liveIds.includes('dup')&&liveIds.includes('dup-migrated-2'))
    assert.deepEqual(facade(live).list().filter(x=>x.text==='synthetic id-less legacy row').map(x=>x.id),liveIds.filter(x=>x.startsWith('migrated-')))
  })
  test('R5 id-less legacy row deleted after migration is not resurrected by the pre-migration legacy-only export',()=>{
    const d=make('r5-identity-resurrect');fs.mkdirSync(dir(d))
    fs.writeFileSync(path.join(dir(d),'session-old.json'),text({memories:[{text:'synthetic id-less legacy row',category:'event'},{...row('keep'),text:'synthetic keep'}],deleted:[]}))
    const exported=backup.createLifeMemoryBackup(d),memory=facade(d),target=memory.list().find(x=>x.text==='synthetic id-less legacy row').id
    assert.ok(target.startsWith('migrated-'));assert.equal(memory.remove(target),true)
    backup.restoreLifeMemoryBackup(d,exported)
    assert.deepEqual(ids(read(d)),['keep']);assert.deepEqual(read(d).deleted.map(x=>x.id),[target])
  })
  test('R5/R6 historical legal backup (export placeholder canonical plus raw session sources) restores legitimate memories without resurrecting deleted text',()=>{
    const gone={...row('legacy-gone'),text:'synthetic historical deleted text'},keep={...row('legacy-keep'),text:'synthetic historical keep'}
    const legacySource=text({memories:[gone,keep],deleted:[gone]})
    const files={...template.files,'long-term-memory/session-old.json':legacySource,[name]:backup.emptyIdentityMemorySnapshot()}
    const incoming=bundle(files)
    const fresh=make('r5-historical-fresh');backup.restoreLifeMemoryBackup(fresh,incoming)
    assert.deepEqual(ids(read(fresh)),['legacy-keep']);assert.ok(fs.existsSync(path.join(dir(fresh),'session-old.json')))
    assert.deepEqual(ids({memories:facade(fresh).list()}),['legacy-keep'])
    const coldDir=make('r5-historical-cold');write(coldDir,state())
    const cold=JSON.parse(backup.protectMemoryRollbackFiles(coldDir,incoming.files)[name])
    assert.deepEqual(ids(cold),['legacy-keep'])
    const deletedAt='2026-12-29T00:00:00.000Z'
    const live=make('r5-historical-live');write(live,state([], [{...gone,deletedAt}]))
    const rawPlaceholder=JSON.parse(backup.emptyIdentityMemorySnapshot()),beforeLive=snapshot(live)
    assert.throws(()=>facade(live).restoreBackup(rawPlaceholder),/占位/)
    assert.deepEqual(snapshot(live),beforeLive)
    backup.restoreLifeMemoryBackup(live,incoming)
    assert.deepEqual(ids(read(live)),['legacy-keep']);assert.deepEqual(read(live).deleted.map(x=>x.id),['legacy-gone'])
    assert.ok(!read(live).memories.some(x=>x.text===gone.text))
    const coldLive=make('r5-historical-cold-live');write(coldLive,state([], [{...gone,deletedAt}]))
    const coldProtected=JSON.parse(backup.protectMemoryRollbackFiles(coldLive,incoming.files)[name])
    assert.deepEqual(ids(coldProtected),['legacy-keep']);assert.deepEqual(coldProtected.deleted.map(x=>x.id),['legacy-gone'])
    // The facade receives the identity snapshot adapted by the same kernel adapter.
    const legacyDir=make('r5-historical-adapted');fs.mkdirSync(dir(legacyDir));fs.writeFileSync(path.join(dir(legacyDir),'session-old.json'),legacySource)
    const adapted=backup.createLifeMemoryBackup(legacyDir)
    const facadeLive=make('r5-historical-facade');write(facadeLive,state([], [{...gone,deletedAt}]))
    facade(facadeLive).restoreBackup(JSON.parse(adapted.files[name]))
    assert.deepEqual(ids(read(facadeLive)),['legacy-keep']);assert.deepEqual(read(facadeLive).deleted.map(x=>x.id),['legacy-gone'])
  })
  test('R6 ambiguous empty canonical with legacy sources fails closed; store-written empty ledger remains authoritative',()=>{
    const legacy={'long-term-memory/session-old.json':text({memories:[row('legacy-keep','synthetic legacy keep')],deleted:[]})}
    const policy={baseHalfLifeDays:30,emotionHalfLifeDays:7,baselineWeight:0.55,activationWeight:0.25,importanceWeight:0.15,emotionWeight:0.05,threshold:0.35,maxItems:6,maxChars:800,rarityK:1,queryGate:0.8,factsMax:2,unknownActivation:0.5}
    const ambiguous={
      'policy-empty-with-migration-source':{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:['session-old.json']}},
      'empty-policy-with-pending':{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]},
      'partial-policy':{version:3,scope:'dafeiyu-identity',policy:{maxItems:6},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]},
      'extra-field':{version:3,scope:'dafeiyu-identity',policy,memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[],unknown:true},
      'missing-migration':{version:3,scope:'dafeiyu-identity',policy,memories:[],traces:[],deleted:[],pendingCandidates:[]},
      'version-2-policy-empty':{version:2,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]},
    }
    for(const [label,canon] of Object.entries(ambiguous)){
      const files={...template.files,...legacy,[name]:text(canon)}
      const dO=make('r6-ambiguous-o-'+label),beforeO=snapshot(dO)
      assert.throws(()=>backup.restoreLifeMemoryBackup(dO,bundle(files)),/无法判定/,label)
      assert.deepEqual(snapshot(dO),beforeO,label)
      const dC=make('r6-ambiguous-c-'+label);write(dC,state());const beforeC=snapshot(dC)
      assert.throws(()=>backup.protectMemoryRollbackFiles(dC,{...files}),/无法判定/,label)
      assert.deepEqual(snapshot(dC),beforeC,label)
    }
    // Raw ambiguous empty snapshots and the historical export placeholder are rejected by the facade too.
    for(const [i,raw] of [{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]},JSON.parse(backup.emptyIdentityMemorySnapshot())].entries()){
      const d=make('r6-facade-ambiguous-'+i);write(d,state([row('live','synthetic live')]));const before=snapshot(d)
      assert.throws(()=>facade(d).restoreBackup(raw),/占位|无法判定/)
      assert.deepEqual(snapshot(d),before)
    }
    const storeEmpty={version:3,scope:'dafeiyu-identity',policy,memories:[],traces:[],deleted:[],migration:{legacySessionFiles:['session-old.json']},pendingCandidates:[]}
    for(const mode of modes){
      const d=make('r6-authoritative-'+mode);write(d,state())
      const incoming=bundle({...template.files,...legacy,[name]:text(storeEmpty)})
      if(mode==='ordinary')backup.restoreLifeMemoryBackup(d,incoming)
      else if(mode==='cold'){const out=JSON.parse(backup.protectMemoryRollbackFiles(d,incoming.files)[name]);assert.deepEqual(ids(out),[])}
      else facade(d).restoreBackup(JSON.parse(incoming.files[name]))
      if(mode!=='cold')assert.deepEqual(ids(read(d)),[])
    }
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
