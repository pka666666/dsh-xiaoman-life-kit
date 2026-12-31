import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url'
const REPO='D:/WB/Temp/2026-12-31-21-04-06/repo'
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'r11-measure-'))
fs.writeFileSync(path.join(tmp,'package.json'),'{"type":"module"}')
fs.copyFileSync(path.join(REPO,'overlay/dsh-onebot-qq/lib/group-topic.js'),path.join(tmp,'group-topic.js'))
fs.writeFileSync(path.join(tmp,'chat.js'),[
'export function sanitizeNickname(n){const p=String(n??"").replace(/[\\u0000-\\u001f\\u007f-\\u009f<>&"\']/g,"");const c=p.replace(/\\s+/g," ").trim();const ch=[...c];return ch.length<=32?c:ch.slice(0,32).join("");}',
'export function formatClock(s){const d=new Date(Number(s)*1000);return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");}',
'export const indentPlainBody=s=>String(s).split("\\n").map(l=>"　　"+l).join("\\n");'].join('\n'))
const {GroupTopicBuffer,formatTopicBlock}=await import(pathToFileURL(path.join(tmp,'group-topic.js')).href)
const now=Date.now(); const buf=new GroupTopicBuffer()
for(let i=1;i<=20;i++){const at=now-(20-i)*120000
 buf.remember('group:X',{messageId:'u'+i,atMs:at,userId:'30001',nickname:'群友甲',text:'这是第'+i+'轮群友说的一句比较正常长度的话，大约二十来个字'}, {}, now)
 buf.remember('group:X',{messageId:'a'+i,atMs:at+30000,userId:'',nickname:'小满',text:'这是小满第'+i+'轮的一句回复，同样二十来个字左右',isSelf:true}, {}, now)}
const r=buf.build('group:X',{nowMs:now},{})
const tag=formatTopicBlock(r,'tag'); const plain=formatTopicBlock(r,'plain')
console.log(JSON.stringify({count:r.count,chars:r.chars,boundary:r.boundary,blockCharsTag:tag.length,blockCharsPlain:plain.length,approxTokensTag:Math.round(tag.length/1.5)}))
