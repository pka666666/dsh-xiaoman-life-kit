// Read-only observation of bounded rotating logs. A stable snapshot is not proof
// of full target coverage, and this does not acquire a production writer lock.
import fs from 'node:fs'

const fingerprint = s => s && [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
const statFile = file => {
  const s = fs.lstatSync(file,{throwIfNoEntry:false,bigint:true})
  if (s && (!s.isFile() || s.isSymbolicLink())) throw Error('账本路径不是普通文件或为符号链接')
  return s
}
function readSnapshot(files,maxBytes) {
  const initial=files.map(statFile)
  const out=[]
  for(let i=0;i<files.length;i++) {
    const before=initial[i]
    if(!before) continue
    if(before.size>BigInt(maxBytes)) throw Error('日志文件超过读取上限')
    const fd=fs.openSync(files[i],fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    try {
      const opened=fs.fstatSync(fd,{bigint:true})
      if(!opened.isFile()||fingerprint(opened)!==fingerprint(before)) throw Error('账本在读取期间变化，请重新导出')
      const size=Number(opened.size), buf=Buffer.alloc(size+1)
      let offset=0
      while(offset<buf.length){const n=fs.readSync(fd,buf,offset,buf.length-offset,offset);if(!n)break;offset+=n}
      if(offset!==size||fingerprint(fs.fstatSync(fd,{bigint:true}))!==fingerprint(before)) throw Error('账本在读取期间变化，请重新导出')
      try{out.push(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,size)))}catch{throw Error('账本含无效 UTF-8')}
    }finally{fs.closeSync(fd)}
  }
  if(files.some((f,i)=>fingerprint(statFile(f))!==fingerprint(initial[i]))) throw Error('账本在读取期间轮转或变化，请重新导出')
  return out
}
export function readRetainedSnapshot(files,maxBytes){
  try{return readSnapshot(files,maxBytes)}catch(error){
    // OS errors can contain absolute local paths; only show a generic diagnosis.
    if(error?.code)throw Error('账本读取失败或读取期间变化，请检查日志后重新导出')
    throw error
  }
}

export const RETAINED_BOUNDARY='retained-window-not-complete-target'
export const isRecord=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
export const isCounter=v=>Number.isSafeInteger(v)&&v>=0
export const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
export function pickCounters(value,fields){
  if(!isRecord(value))throw Error('usage 不是对象')
  const result={}
  for(const key of fields)if(own(value,key)){
    if(value[key]!==null&&!isCounter(value[key]))throw Error('usage 计数非法')
    result[key]=value[key]
  }
  return result
}
