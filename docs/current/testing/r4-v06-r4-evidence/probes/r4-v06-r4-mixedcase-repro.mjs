import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {pathToFileURL} from 'node:url'
const stage=process.argv[2]; if(!stage)throw Error('stage required')
const lib=path.join(stage,'profiles/acceptance/node_modules/dsh-dafeiyu-life/lib')
const {createLongTermMemory}=await import(pathToFileURL(path.join(lib,'long-term-memory.mjs')))
const backup=await import(pathToFileURL(path.join(lib,'data-backup.mjs')))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'r4v06r4-mixed-'))
const d=path.join(root,'live'), store=path.join(d,'long-term-memory')
fs.mkdirSync(store,{recursive:true})
const row=(id,text)=>({id,text,category:'event',tags:[],at:'2026-12-28T00:00:00.000Z',createdAt:'2026-12-28T00:00:00.000Z'})
const T='Synthetic duplicate across two legacy session stores'
fs.writeFileSync(path.join(store,'session-a.json'),JSON.stringify({version:2,memories:[row('from-a',T)],deleted:[],traces:[]}))
fs.writeFileSync(path.join(store,'session-B.json'),JSON.stringify({version:2,memories:[row('from-B',T)],deleted:[],traces:[]}))
const m=createLongTermMemory({dataDir:d,agents:new Map(),getConfig:()=>({mainSessionId:'s'}),defineTool:x=>x,logger:{warn(){}}})
const pre=backup.createLifeMemoryBackup(d)
const preIds=JSON.parse(pre.files['long-term-memory/dafeiyu.json']).memories.map(x=>x.id)
const liveIds=m.list().map(x=>x.id)
const canonPath=path.join(store,'dafeiyu.json')
const canon=JSON.parse(fs.readFileSync(canonPath,'utf8'))
console.log(JSON.stringify({phase:'after-migration',preIds,liveIds,canonicalIds:canon.memories.map(x=>x.id),legacyFiles:canon.migration?.legacySessionFiles}))
const victim=liveIds[0]
const removed=m.remove(victim)
const afterRemove=JSON.parse(fs.readFileSync(canonPath,'utf8'))
console.log(JSON.stringify({phase:'after-delete',victim,removed,memories:afterRemove.memories.map(x=>x.id),tombstones:afterRemove.deleted.map(x=>x.id)}))
const r=backup.restoreLifeMemoryBackup(d,pre)
const after=JSON.parse(fs.readFileSync(canonPath,'utf8'))
console.log(JSON.stringify({phase:'after-restore-legacy-backup',memories:after.memories.map(x=>x.id),tombstones:after.deleted.map(x=>x.id),textResurrected:after.memories.some(x=>x.text===T)}))
fs.rmSync(root,{recursive:true,force:true})
