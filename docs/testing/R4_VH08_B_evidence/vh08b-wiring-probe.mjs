// R4-VH08-B 接线探针：对候选真实 index.js 字节断言写/发边界的账号代次接线存在且为唯一入口语义。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const idx = fs.readFileSync(path.join(root, 'candidate', 'overlay', 'dsh-dafeiyu-life', 'index.js'), 'utf8')
let pass = 0, fail = 0
const check = (name, cond) => { if (cond) { pass++; console.log('ok   - ' + name) } else { fail++; console.log('FAIL - ' + name) } }

// 1) runOwnerDmAction：current() 必须要求 action.isCurrent()===true（无 isCurrent 不得准入 → 也防止其他调用方绕过）
check('W1 runOwnerDmAction current() 要求 isCurrent()===true', idx.includes('action.isCurrent?.()===true'))
check('W2 runOwnerDmAction 双因子：blocked + trustedLifeAccountTag 纳入 current()', idx.includes('return action.isCurrent?.()===true&&!accountBinding.status().blocked&&Boolean(trustedLifeAccountTag())'))
// 2) 全部对外写经 scopedCall（call 的 beforeDispatch/beforeRequest 真实接线）
check('W3 like/collect/follow/unfollow/dm/comment 全部经 scopedCall', ['bili_video_like_manual','bili_video_collect_manual','bili_follow_creator_manual','bili_unfollow_creator_manual','bili_send_message_manual','bili_reply_manual'].every(t => idx.includes("scopedCall('" + t)))
check('W4 scopedCall 传 isCurrent:current + beforeDispatch 准入', idx.includes("scopedCall=(name,args,write=true)=>call(name,args,{isCurrent:current,beforeDispatch:()=>{if(!current())return false"))
// 3) call() 真实 honoring beforeDispatch（beforeRequest 请求边界）
check('W5 call() 解构 isCurrent/beforeDispatch 并在 beforeRequest 复核', idx.includes('const {isCurrent:dispatchGuard,beforeDispatch,...forwardOptions}=opts||{}') && idx.includes('beforeRequest:(name,payload)=>{checkReplyDispatch();return currentDispatch()&&client===mcp&&mcpKey===mcpKeyNow()'))
// 4) executeWrite 适配器透传 isCurrent；send 适配器要求 isCurrent 并传给 lifeDmWithReceipt
check('W6 executeWrite 透传 isCurrent:step.isCurrent', /executeWrite:async\(step\)=>runOwnerDmAction\(\{[\s\S]*?isCurrent:step\.isCurrent\}\)/.test(idx))
check('W7 owner-DM send 适配器要求 isCurrent()===true', /send:async\(\{uid,text,eventId,isCurrent\}\)=>\{\s*const current=\(\)=>\{refreshCfg\(\);return isCurrent\?\.\(\)===true/.test(idx))
check('W8 send 经 lifeDmWithReceipt 且透传 isCurrent', idx.includes('lifeDmWithReceipt({uid,text,eventKey:eventId,isCurrent:current})'))
// 5) lifeDmWithReceipt：事务前 isCurrent 检查 + wire 前 beforeRequest 复核
check('W9 lifeDmWithReceipt 事务执行前 isCurrent 拒绝(notAttempted)', idx.includes('if(isCurrent()!==true||beforeDispatch&&await beforeDispatch()!==true||isCurrent()!==true)return {ok:false,notAttempted:true}'))
check('W10 bili_send_message wire 携带 isCurrent+beforeDispatch', idx.includes("call('bili_send_message',{receiver_uid:Number(uid),text:String(text).slice(0,450)},{isCurrent,beforeDispatch:()=>isCurrent()===true})"))
// 6) 评论草稿模型返回后复核（模型异步窗）
check('W11 评论草稿模型返回后 current() 复核', /invokeInteractionPrompt\(prompt,2000,\{modelRoute:'interaction'\}\)\)\.trim\(\)\s*\n\s*if\(!current\(\)\)return notAttempted\(\)/.test(idx))
// 7) 动态发布 Python 启动前复核
check('W12 daily-dynamic publish 启动前 isCurrent 拦截(owner-account-changed)', /publish:\(text,limit,isCurrent=\(\)=>true\)=>new Promise\(\(resolve,reject\)=>\{\s*if\(isCurrent\(\)!==true\)return resolve\(\{status:'owner-account-changed',notAttempted:true\}\)/.test(idx))
// 8) 不绕过：手动授权路径(callOwnerManual)未被本次改动误拦
check('W13 正常手动授权路径 callOwnerManual 保持独立（未改）', idx.includes('callOwnerManual=(tool,args,{isCurrent,recheck=()=>true})=>{'))
// 9) runOwnerDmAction 除 agent executeWrite 外无其他调用方（防绕过入口）
const callers = idx.match(/runOwnerDmAction\(/g) || []
check('W14 runOwnerDmAction 仅定义+executeWrite 两处出现（无旁路调用方）', callers.length === 2)
// 10) 回执投影 onConfirmedReply/onPrivateExperience 带 isCurrent 收口
check('W15 回执/经历投影 isCurrent 收口', /onConfirmedReply:async\(\{uid,text,eventId,at,receiptId='',isCurrent\}\)=>\{\s*if\(isCurrent\?\.\(\)!==true\)return/.test(idx) && /onPrivateExperience:async\(\{uid,text,eventId,at,messages,isCurrent,expectedAccountTag\}\)=>\{\s*if\(isCurrent\?\.\(\)!==true\)return/.test(idx))

console.log('\n# wiring pass=' + pass + ' fail=' + fail)
process.exit(fail ? 1 : 0)
