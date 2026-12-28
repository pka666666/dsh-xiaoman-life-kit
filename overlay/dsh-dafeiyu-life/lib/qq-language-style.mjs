// Evidence validation for XiaoMan's own language-style observations.
const DIMENSIONS=new Set(['wording','sentence','rhythm','humor','emotion','interaction','clarity'])
const clean=(value,max=200)=>String(value??'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max)

export function validateOwnerVoiceStyleProposals(raw,candidates=[]){
  const byId=new Map((Array.isArray(candidates)?candidates:[]).map(row=>[String(row.id),row])),out=[]
  for(const item of (Array.isArray(raw)?raw:[]).slice(0,2)){
    const dimension=String(item?.dimension||''),description=clean(item?.description,80),confidence=Number(item?.confidence)
    const ids=Array.isArray(item?.turn_ids)?[...new Set(item.turn_ids.map(String))].slice(0,8):[],quotes=Array.isArray(item?.evidence_quotes)?item.evidence_quotes:[]
    if(!DIMENSIONS.has(dimension)||description.length<8||description.length>70||
      /[0-9]{4,}|(?:账号|密码|手机号|住址|身份证|联系方式|QQ号|UID|私聊原文|主人姓名)/i.test(description)||
      /(?:必须|永远|每次都|固定地|总是|禁止|一定要)/.test(description)||/[“”‘’「」『』"']/u.test(description)||!Number.isFinite(confidence)||confidence<.65||ids.length<3||quotes.length!==ids.length)continue
    const proofs=ids.map((id,index)=>{const row=byId.get(id),quote=clean(quotes[index],60);return row&&quote.length>=6&&quote.length<=45&&String(row.reply||'').includes(quote)?row:null})
    const valid=proofs.filter(Boolean)
    if(valid.length!==ids.length||new Set(valid.map(row=>row.id)).size<3||new Set(valid.map(row=>row.day)).size<2)continue
    out.push({dimension,description,confidence,turnIds:ids,evidenceQuotes:quotes.map(q=>clean(q,60))})
  }
  return out
}

export function validatePublicVoiceStyleProposals(raw,rows=[],samples=[]){
  const allowed=new Set((Array.isArray(rows)?rows:[]).map(row=>row.id))
  const styleById=new Map((Array.isArray(samples)?samples:[]).map(row=>[row.id,row]))
  const out=[]
  for(const item of (Array.isArray(raw)?raw:[]).slice(0,2)){
    const dimension=String(item?.dimension||''),description=clean(item?.description,80),confidence=Number(item?.confidence)
    const ids=Array.isArray(item?.candidate_ids)?[...new Set(item.candidate_ids.filter(id=>typeof id==='string'&&allowed.has(id)))].slice(0,8):[]
    const quotes=Array.isArray(item?.evidence_quotes)?item.evidence_quotes:[]
    if(!DIMENSIONS.has(dimension)||description.length<8||description.length>70||
      /[0-9]{4,}|(?:账号|密码|手机号|住址|身份证|联系方式|QQ号|UID|私聊原文|昵称)/i.test(description)||
      /(?:必须|永远|每次都|固定地|总是|禁止|一定要)/.test(description)||/[“”‘’「」『』"']/u.test(description)||
      !Number.isFinite(confidence)||confidence<.65||ids.length<3||quotes.length!==ids.length)continue
    const proofs=ids.map((id,index)=>{
      const row=rows.find(candidate=>candidate.id===id),sample=styleById.get(id),quote=clean(quotes[index],60)
      return row?.kind==='social'&&row.visibility==='public-event'&&row.evidenceCoverage==='complete'&&sample&&quote.length>=6&&quote.length<=45&&sample.reply.includes(quote)
        ?{id,day:sample.day,quote}:null
    })
    const valid=proofs.filter(Boolean)
    if(valid.length!==ids.length||new Set(valid.map(row=>row.id)).size<3||new Set(valid.map(row=>row.day)).size<2)continue
    out.push({dimension,description,confidence,turnIds:ids,evidenceQuotes:valid.map(row=>row.quote)})
  }
  return out
}
