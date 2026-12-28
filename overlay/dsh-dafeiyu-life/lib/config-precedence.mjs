// Resolve the effective plugin configuration without treating bootstrap defaults as user choices.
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
