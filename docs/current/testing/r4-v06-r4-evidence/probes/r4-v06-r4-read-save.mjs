import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {pathToFileURL} from 'node:url'
const stage=process.argv[2];if(!stage)throw Error('stage required')
const lib=path.join(stage,'profiles/acceptance/node_modules/dsh-dafeiyu-life/lib')
const {createLongTermMemory}=await import(pathToFileURL(path.join(lib,'long-term-memory.mjs')))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'r4v06r4-read-'))
const row=(id)=>({id,text:'synthetic memory '+id,category:'event',tags:[]})
const tomb=(id)=>({id,text:'synthetic tomb '+id,deletedAt:'2026-12-29T00:00:00.000Z'})
const snap=d=>{const o={};const w=p=>{for(const e of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,e.name);o[path.relative(d,f)]=e.isDirectory()?'DIR':crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');if(e.isDirectory())w(f)}};w(d);return JSON.stringify(o)}
const mk=async(name,setup)=>{const d=path.join(root,name);fs.mkdirSync(path.join(d,'long-term-memory'),{recursive:true});setup(d);const before=snap(d);const m=createLongTermMemory({dataDir:d,agents:new Map(),getConfig:()=>({mainSessionId:'s'}),defineTool:x=>x,logger:{warn(){}}});let threw=false,err='';try{m.list()}catch(e){threw=true;err=String(e.message||e)}const after=snap(d);console.log(JSON.stringify({name,threw,err,unchanged:before===after}));if(!threw||before!==after)process.exitCode=1}
const text=v=>JSON.stringify(v,null,2)+'\n'
await mk('canon-deleted-1501',d=>fs.writeFileSync(path.join(d,'long-term-memory/dafeiyu.json'),text({version:3,scope:'dafeiyu-identity',policy:{},memories:[row('k')],traces:[],deleted:Array.from({length:1501},(_,i)=>tomb('t'+i))})))
await mk('canon-memories-5001',d=>fs.writeFileSync(path.join(d,'long-term-memory/dafeiyu.json'),text({version:3,scope:'dafeiyu-identity',policy:{},memories:Array.from({length:5001},(_,i)=>row('m'+i)),traces:[],deleted:[]})))
await mk('canon-traces-101',d=>fs.writeFileSync(path.join(d,'long-term-memory/dafeiyu.json'),text({version:3,scope:'dafeiyu-identity',policy:{},memories:[row('k')],traces:Array.from({length:101},(_,i)=>({id:'tr'+i})),deleted:[]})))
await mk('legacy-deleted-1501',d=>{fs.writeFileSync(path.join(d,'long-term-memory/session-a.json'),text({version:2,memories:[row('k')],traces:[],deleted:Array.from({length:800},(_,i)=>tomb('a'+i))}));fs.writeFileSync(path.join(d,'long-term-memory/session-b.json'),text({version:2,memories:[],traces:[],deleted:Array.from({length:701},(_,i)=>tomb('b'+i))}))})
fs.rmSync(root,{recursive:true,force:true})
