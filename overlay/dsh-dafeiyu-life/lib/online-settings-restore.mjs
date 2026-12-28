import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {createHash, randomUUID} from 'node:crypto'

const VERSION=1
const ALLOWED=new Set(['duty.md','comment-meme-rules.json','config.json'])
const markerPath=root=>resolve(root)+'.online-settings-restore-v1.json'

const lockPath=root=>markerPath(root)+'.lock'
const busyError=reason=>{
  const error=Error('在线设置恢复事务正被另一个操作占用；请勿并发恢复或修改相关设置'+(reason?'：'+reason:''))
  error.code='ONLINE_SETTINGS_RESTORE_BUSY'
  return error
}
function lockOwnerAlive(pid){
  if(!Number.isSafeInteger(pid)||pid<=0)return true
  try{process.kill(pid,0);return true}
  catch(error){return error?.code!=='ESRCH'}
}
function acquireRestoreLock(root){
  const file=lockPath(root),token=randomUUID()
  const claim=()=>{
    const fd=openSync(file,'wx',0o600)
    try{writeFileSync(fd,JSON.stringify({version:1,pid:process.pid,token}));fsyncSync(fd)}
    catch(error){closeSync(fd);try{rmSync(file,{force:true})}catch{};throw error}
    return fd
  }
  let fd
  try{fd=claim()}
  catch(error){
    if(error?.code!=='EEXIST')throw error
    let owner
    try{
      const stat=lstatSync(file)
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>4096)throw busyError('锁文件不安全')
      owner=JSON.parse(readFileSync(file,'utf8'))
      if(owner?.version!==1||!Number.isSafeInteger(owner.pid)||owner.pid<=0||typeof owner.token!=='string'||!/^[a-f0-9-]{36}$/i.test(owner.token))
        throw busyError('锁文件损坏，采取 fail-closed 保护')
    }catch(readError){
      if(readError?.code==='ONLINE_SETTINGS_RESTORE_BUSY')throw readError
      throw busyError('无法确认锁的所有者，采取 fail-closed 保护')
    }
    if(lockOwnerAlive(owner.pid))throw busyError('所有者进程仍在运行')
    // Re-read immediately before reclaiming; never remove a replacement lock.
    try{
      const stat=lstatSync(file)
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw busyError('锁文件状态发生变化')
      const current=JSON.parse(readFileSync(file,'utf8'))
      if(current.pid!==owner.pid||current.token!==owner.token||lockOwnerAlive(current.pid))
        throw busyError('锁所有权发生变化')
      rmSync(file)
    }catch(readError){
      if(readError?.code==='ONLINE_SETTINGS_RESTORE_BUSY')throw readError
      throw busyError('无法安全回收已退出进程的锁')
    }
    try{fd=claim()}catch(claimError){
      if(claimError?.code==='EEXIST')throw busyError('其他进程已先取得锁')
      throw claimError
    }
  }
  let released=false
  return ()=>{
    if(released)return
    released=true
    try{closeSync(fd)}catch{}
    try{
      const stat=lstatSync(file)
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)return
      const current=JSON.parse(readFileSync(file,'utf8'))
      if(current.pid===process.pid&&current.token===token)rmSync(file)
    }catch{}
  }
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const isHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const exists=(path)=>{try{lstatSync(path);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
function regularFile(path,{allowMissing=false}={}){
  let st
  try{st=lstatSync(path)}catch(e){if(e.code==='ENOENT'&&allowMissing)return null;throw e}
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error('在线恢复事务拒绝符号链接或非普通文件：'+path)
  return st
}
function syncFile(path){
  const fd=openSync(path,'r+')
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function syncDirectory(path){
  // Windows does not expose directory handles through Node consistently.
  // File contents are fsynced; tolerate only the platform's known directory
  // handle limitations rather than hiding arbitrary I/O errors.
  let fd
  try{fd=openSync(path,'r')}catch(e){if(['EISDIR','EPERM','EACCES','EINVAL','ENOTSUP'].includes(e.code))return;throw e}
  try{fsyncSync(fd)}catch(e){if(!['EISDIR','EPERM','EACCES','EINVAL','ENOTSUP'].includes(e.code))throw e}
  finally{closeSync(fd)}
}
function writeDurable(path,content){
  writeFileSync(path,content,{encoding:'utf8',mode:0o600,flag:'wx'})
  syncFile(path)
}
function writeMarker(root,journal){
  const marker=markerPath(root),tmp=marker+'.'+randomUUID()+'.tmp'
  const content=JSON.stringify(journal)
  try{
    writeDurable(tmp,content)
    renameSync(tmp,marker)
    syncDirectory(dirname(marker))
  }finally{rmSync(tmp,{force:true})}
}
function readJournal(root){
  const marker=markerPath(root)
  if(!exists(marker))return null
  regularFile(marker)
  const raw=readFileSync(marker,'utf8')
  if(raw.length>64_000)throw Error('在线恢复事务日志超过安全大小')
  const journal=JSON.parse(raw)
  if(journal?.version!==VERSION||!['prepared','committed'].includes(journal.state)||
     typeof journal.id!=='string'||!/^[a-f0-9-]{36}$/i.test(journal.id)||
     typeof journal.directory!=='string'||resolve(journal.directory)!==journal.directory||
     journal.directory!==resolve(root)+'.online-settings-restore-'+journal.id||
     !Array.isArray(journal.entries)||journal.entries.length<1||journal.entries.length>3)
    throw Error('在线恢复事务日志格式或路径异常；已保持启动冻结')
  const dir=journal.directory
  let dirStat=null
  try{dirStat=lstatSync(dir)}catch(e){if(e.code!=='ENOENT')throw e}
  if(journal.state==='prepared'&&!dirStat)throw Error('在线恢复事务快照目录缺失；已保持启动冻结')
  if(dirStat&&(!dirStat.isDirectory()||dirStat.isSymbolicLink()))throw Error('在线恢复事务快照目录不安全；已保持启动冻结')
  const seen=new Set()
  for(const entry of journal.entries){
    if(!entry||!ALLOWED.has(entry.name)||seen.has(entry.name)||!isHash(entry.nextHash)||
       !(entry.previousHash===null||isHash(entry.previousHash))||
       entry.snapshot!==(entry.previousHash===null?null:entry.name+'.previous')||entry.staged!==entry.name+'.next')
      throw Error('在线恢复事务条目无效；已保持启动冻结')
    seen.add(entry.name)
  }
  return journal
}
function removeTransaction(root,journal){
  // Removing the marker is safe only after rollback or commit is complete.
  // If Windows temporarily refuses the unlink, keep the snapshots and let the
  // next startup retry the idempotent settlement instead of reporting a false
  // failure after the live files have already reached a consistent state.
  try{rmSync(markerPath(root),{force:true})}catch{return false}
  // Once the marker is gone, a leftover private snapshot directory is inert.
  try{syncDirectory(dirname(markerPath(root)));rmSync(journal.directory,{recursive:true,force:true});syncDirectory(dirname(journal.directory))}catch{}
  return true
}
function replaceFromSnapshot(root,journal,entry){
  const target=join(resolve(root),entry.name)
  regularFile(target,{allowMissing:true})
  if(entry.previousHash===null){rmSync(target,{force:true});syncDirectory(dirname(target));return}
  const snapshot=join(journal.directory,entry.snapshot)
  regularFile(snapshot)
  const bytes=readFileSync(snapshot)
  if(digest(bytes)!==entry.previousHash)throw Error('在线恢复事务快照校验失败：'+entry.name)
  const tmp=target+'.online-rollback-'+randomUUID()+'.tmp'
  try{
    writeFileSync(tmp,bytes,{mode:0o600,flag:'wx'})
    syncFile(tmp)
    renameSync(tmp,target)
    syncFile(target)
    syncDirectory(dirname(target))
  }finally{rmSync(tmp,{force:true})}
}
export function onlineSettingsRestoreMarkerPath(root){return markerPath(root)}

/**
 * Commit the two explicitly editable portable settings files and, when
 * requested by persistCfg, config.json in the same transaction. The journal
 * and rollback copies live beside (not inside) the data root. A prepared
 * journal is always rolled back at startup; a committed journal is finalized.
 */
export function commitOnlineSettingsRestore(root,writes,{deferFinalize=false}={}){
  const releaseLock=acquireRestoreLock(root)
  let lockTransferred=false
  const base=resolve(root)
  let directory=null
  try{
    const rootStat=lstatSync(base)
    if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw Error('在线恢复根目录不安全')
    if(readJournal(base))throw Error('存在未结算的在线恢复事务；禁止继续写入')
    if(exists(markerPath(base)))throw Error('在线恢复事务日志无法读取；禁止继续写入')
    if(!Array.isArray(writes)||writes.length<1||writes.length>3)throw Error('在线恢复文件数量超出限制')
    const id=randomUUID()
    directory=base+'.online-settings-restore-'+id
    mkdirSync(directory,{mode:0o700})
    const entries=[]
    const seen=new Set()
    for(const row of writes){
      const name=row?.path&&resolve(row.path)
      const rel=name?relative(base,name):''
      if(!name||!ALLOWED.has(rel)||rel.startsWith('..'+sep)||resolve(base,rel)!==name||seen.has(rel))
        throw Error('在线恢复目标不在可编辑白名单内')
      seen.add(rel)
      regularFile(name,{allowMissing:true})
      const next=readFileSync(row.tmp)
      const previous=row.previous===null?null:Buffer.from(row.previous,'utf8')
      const nextHash=digest(next),previousHash=previous===null?null:digest(previous)
      const snapshot=previous===null?null:rel+'.previous'
      if(snapshot){writeFileSync(join(directory,snapshot),previous,{mode:0o600,flag:'wx'});syncFile(join(directory,snapshot))}
      const staged=join(directory,rel+'.next')
      writeFileSync(staged,next,{mode:0o600,flag:'wx'});syncFile(staged)
      entries.push({name:rel,nextHash,previousHash,snapshot,staged:rel+'.next'})
    }
    const journal={version:VERSION,id,state:'prepared',directory,entries}
    writeMarker(base,journal)
    for(const entry of entries){
      const target=join(base,entry.name),staged=join(directory,entry.staged)
      const current=regularFile(target,{allowMissing:true})
      const currentHash=current?digest(readFileSync(target)):null
      if(currentHash!==entry.previousHash)throw Error('规则文件在恢复提交前发生变化，请重新预览：'+entry.name)
      if(digest(readFileSync(staged))!==entry.nextHash)throw Error('在线恢复暂存文件校验失败：'+entry.name)
      renameSync(staged,target)
      syncFile(target)
      syncDirectory(dirname(target))
    }
    if(deferFinalize){
      let settled=false
      lockTransferred=true
      return {
        count:entries.length,
        finalize(){
          if(settled)throw Error('在线恢复事务已结算')
          journal.state='committed'
          writeMarker(base,journal)
          settled=true
          try{removeTransaction(base,journal);return entries.length}
          finally{releaseLock()}
        },
        rollback(){
          if(settled)return {recovered:false}
          try{
            const result=recoverOnlineSettingsRestoreUnlocked(base)
            settled=true
            return result
          }finally{releaseLock()}
        },
      }
    }
    journal.state='committed'
    writeMarker(base,journal)
    removeTransaction(base,journal)
    return entries.length
  }catch(error){
    // If the durable marker exists, recovery is hash-driven and repeatable.
    try{if(exists(markerPath(base)))recoverOnlineSettingsRestoreUnlocked(base)}
    catch(rollbackError){
      const failure=new Error('在线设置恢复失败，且事务回滚未完成；启动将保持冻结，请保留事务文件供核查：'+String(rollbackError?.message||rollbackError),{cause:error})
      failure.code='ONLINE_SETTINGS_ROLLBACK_INCOMPLETE'
      throw failure
    }
    // No marker means no target was touched; the directory is an orphan.
    if(directory&&!exists(markerPath(base)))rmSync(directory,{recursive:true,force:true})
    throw error
  }finally{
    if(!lockTransferred)releaseLock()
  }
}

/** Recover an interrupted online settings transaction before normal startup. */
function recoverOnlineSettingsRestoreUnlocked(root){
  const base=resolve(root),journal=readJournal(base)
  if(!journal)return {recovered:false}
  if(journal.state==='committed'){
    removeTransaction(base,journal)
    return {recovered:true,action:'finalized'}
  }
  for(const entry of [...journal.entries].reverse()){
    const target=join(base,entry.name),st=regularFile(target,{allowMissing:true})
    const currentHash=st?digest(readFileSync(target)):null
    if(currentHash===entry.previousHash)continue
    if(currentHash!==entry.nextHash)throw Error('在线恢复目标内容既非原值也非新值：'+entry.name+'；事务保留，启动冻结')
    replaceFromSnapshot(base,journal,entry)
  }
  removeTransaction(base,journal)
  return {recovered:true,action:'rolled_back'}
}
export function recoverOnlineSettingsRestore(root){
  const releaseLock=acquireRestoreLock(root)
  try{return recoverOnlineSettingsRestoreUnlocked(root)}
  finally{releaseLock()}
}

/** Serialize ordinary plugin-local config writes against online restore. */
export function withOnlineSettingsRestoreLock(root,fn){
  if(typeof fn!=='function')throw TypeError('online restore lock callback required')
  const releaseLock=acquireRestoreLock(root)
  try{return fn()}
  finally{releaseLock()}
}
