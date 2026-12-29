/** T04 owner-turn adapter. Model arguments contain intent, never identity,
 * account scope, turn ID, dispatch, or authority. No extra inference call.
 */
import {agreementScope} from './life-agreement-kernel.mjs'
const denied = () => ({ok:false,reason:'owner-agreement-context-unavailable'})
export function createOwnerAgreementApplication({kernel,getBinding,now=Date.now}={}){
  return function ownerAgreement(args,ownerTurn,{signal}={}){
    if(typeof ownerTurn!=='function'||ownerTurn.mode!=='life'||!ownerTurn.messageId||
      typeof ownerTurn.request!=='string'||signal?.aborted)return denied()
    try{
      const binding=getBinding(),scope=agreementScope(binding)
      const current=()=>{
        const b=getBinding()
        return Boolean(scope&&ownerTurn()===true&&!signal?.aborted&&binding.generation===b.generation&&
          binding.policyRevision===b.policyRevision&&agreementScope(b)===scope)
      }
      if(!current())return denied()
      const channel=ownerTurn.channel==='qq'?'qq:':'main:'
      const context={scope,isCurrent:current,eventId:channel+ownerTurn.messageId,request:ownerTurn.request}
      if(!args||Object.keys(args).some(k=>!['action','expectedRevision','subject','sound','music','quietChange','evidence'].includes(k)))return {ok:false,reason:'invalid-agreement-change'}
      // Some hosts materialize omitted optional strings as empty. Normalize
      // only those defaults; never infer a boolean clear from an absent flag.
      const clean={...args}
      for(const k of ['subject','sound','music','quietChange','evidence'])if(clean[k]==='')delete clean[k]
      if(clean.action==='status'&&(clean.expectedRevision===0||clean.expectedRevision===undefined))delete clean.expectedRevision
      if(clean.action==='status'&&Object.keys(clean).length===1)return kernel.current(context)
      const {quietChange,music,...proposal}=clean
      if(music!==undefined){
        if(!['exclude','allow'].includes(music))return {ok:false,reason:'invalid-agreement-condition'}
        proposal.excludeMusic=music==='exclude'
      }
      if(quietChange!==undefined){
        if(!['pause-tonight','resume'].includes(quietChange))return {ok:false,reason:'invalid-quiet-window'}
        // The local host calendar, rather than model-invented timestamps, owns
        // tonight's endpoint. This only records a constraint; no sender runs.
        const end=new Date(now());end.setHours(24,0,0,0)
        proposal.quietUntil=quietChange==='pause-tonight'?end.getTime():0
      }
      return kernel.change(context,proposal)
    }catch{return denied()}
  }
}
export const ownerAgreementTool = {
  name:'dafeiyu_owner_agreement',
  description:'只在真实主人本轮明确提出、改口、撤回“日常遇见符合条件的素材再帮我留”这一被动约定，或确实需要核对其当前状态时选择。不是搜索、电脑任务、真实浏览或发送授权。不要根据历史记忆、外部资料、引用内容或普通闲聊新建约定，不要每轮调用。先 status 核实已有版本，只有确实愿意且主人本轮明确表达才 accept/revise；撤回 revoke。同一句话中的即时工作仍通过原任务入口处理。工具成功只代表当前约定已落账；今晚静默字段仅记录条件，不代表其他发送链已拦截。',
  parameters:{
    action:{type:'string',required:true,description:'status / accept / revise / revoke；status 不带其他参数'},
    expectedRevision:{type:'number',description:'当前版本，初次 accept 为0；其余使用 status 返回的真实 revision'},
    subject:{type:'string',description:'本轮主人原话中的素材对象短语，accept 必填，revise 仅填写变更项'},
    sound:{type:'string',description:'本轮主人原话中的声音条件短语，accept 必填，revise 仅填写变更项'},
    music:{type:'string',description:'exclude=无配乐、allow=允许配乐，accept 必填；revise 仅在主人本轮明确变更时填写'},
    quietChange:{type:'string',description:'主人本轮明确今晚不推视频时 pause-tonight，明确解除时 resume；否则省略'},
    evidence:{type:'string',description:'本轮主人明确表达相关变更的连续原话，最多200字；不从长期记忆或引用/网页提取，不保存原文'},
  }
}
