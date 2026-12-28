// Resolve the effective plugin configuration without treating bootstrap defaults as user choices.
export function readHostConfigValue(value){
  if(value&&typeof value==='object'&&typeof value.get==='function'){
    try{return value.get()}catch{return undefined}
  }
  return value
}
export function normalizeHostConfig(source,base){
  const out={...(base||{})}
  for(const key of Object.keys(base||{})){
    let value
    try{value=readHostConfigValue(source?.[key])}catch{continue}
    if(value===undefined||value===null)continue
    if(Array.isArray(base[key])){
      if(Array.isArray(value))out[key]=value.filter(item=>typeof item==='string')
    }else if(typeof base[key]==='number'){
      const number=Number(value)
      if(Number.isFinite(number))out[key]=number
    }else if(typeof base[key]==='boolean'){
      if(typeof value==='boolean')out[key]=value
    }else if(typeof base[key]==='string'){
      if(typeof value==='string')out[key]=value
    }
  }
  return out
}
export function findPluginSettingsRow(rows,namespace='dafeiyu-life'){
  if(!Array.isArray(rows)||typeof namespace!=='string'||!namespace)return null
  return rows.find(row=>row?.ns===namespace&&row.value&&typeof row.value==='object')||null
}
export function resolveConfigPrecedence({keys,host,saved,touchedKeys,user={}}={}){
  const touched=touchedKeys instanceof Set?touchedKeys:new Set(touchedKeys||[])
  const out={...(host||{})}
  for(const key of keys||[]){
    if(touched.has(key)&&Object.prototype.hasOwnProperty.call(saved||{},key)){
      out[key]=saved[key]
      continue
    }
    if(user?.[key]!==undefined)out[key]=user[key]
  }
  return out
}
