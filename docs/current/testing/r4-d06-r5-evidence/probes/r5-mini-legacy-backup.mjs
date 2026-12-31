import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url'
const stage=process.argv[2]; const lib=path.join(stage,'profiles/acceptance/node_modules/dsh-dafeiyu-life/lib')
const {createLongTermMemory}=await import(pathToFileURL(path.join(lib,'long-term-memory.mjs')))
const backup=await import(pathToFileURL(path.join(lib,'data-backup.mjs')))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'r5-mini-')); const d=path.join(root,'live'), store=path.join(d,'long-term-memory'); fs.mkdirSync(store,{recursive:true})
const row=(id,text)=>({id,text,category:'event',tags:[],at:'2026-12-28T00:00:00.000Z',createdAt:'2026-12-28T00:00:00.000Z'})
fs.writeFileSync(path.join(store,'session-a.json'),JSON.stringify({version:2,memories:[row('only-one','Synthetic single legacy memory')],deleted:[],traces:[]}))
const m=createLongTermMemory({dataDir:d,agents:new Map(),getConfig:()=>({mainSessionId:'s'}),defineTool:x=>x,logger:{warn(){}}})
const t=(f)=>{try{const b=f(); return {threw:false, ids: JSON.parse(b.files['long-term-memory/dafeiyu.json']).memories.map(x=>x.id)}}catch(e){return {threw:true,error:String(e.message)}}}
console.log(JSON.stringify({stage:path.basename(stage), beforeRead:t(()=>backup.createLifeMemoryBackup(d)), listIds:m.list().map(x=>x.id), afterRead:t(()=>backup.createLifeMemoryBackup(d))}))
fs.rmSync(root,{recursive:true,force:true})
