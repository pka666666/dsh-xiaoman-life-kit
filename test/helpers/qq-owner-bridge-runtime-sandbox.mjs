import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Run the production QQ owner bridge with only host-global adapters stubbed.
// SQLite persistence, extraction validation, candidate construction and callbacks
// remain the real overlay implementations.
export async function createQQOwnerBridgeSandbox() {
  const root=mkdtempSync(join(tmpdir(),'xiaoman-qq-owner-runtime-'))
  const stubs=join(root,'stubs')
  mkdirSync(stubs,{recursive:true})
  const sourcePath=new URL('../../overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs',import.meta.url)
  let source=readFileSync(sourcePath,'utf8')
  for(const name of ['qq-durable-store.mjs','qq-extraction-guard.mjs','qq-language-style.mjs']){
    const original=new URL('../../overlay/dsh-dafeiyu-life/lib/'+name,import.meta.url)
    writeFileSync(join(stubs,name),readFileSync(original,'utf8'))
  }
  writeFileSync(join(stubs,'life-interests.mjs'),`export function listLifeInterests(){return []};export function normalizeCoreInterestTopics(value){return Array.isArray(value)?value:[]}`)
  writeFileSync(join(stubs,'qq-bridge-channel.mjs'),`export function readQQChannel(){return null}`)
  source=source.replaceAll('./qq-durable-store.mjs','./stubs/qq-durable-store.mjs')
    .replaceAll('./qq-extraction-guard.mjs','./stubs/qq-extraction-guard.mjs')
    .replaceAll('./qq-language-style.mjs','./stubs/qq-language-style.mjs')
    .replaceAll('./life-interests.mjs','./stubs/life-interests.mjs')
    .replaceAll('../../../../../shared/qq-bridge-channel.mjs','./stubs/qq-bridge-channel.mjs')
  const target=join(root,'qq-owner-bridge.mjs')
  writeFileSync(target,source)
  try{
    const module=await import(pathToFileURL(target).href)
    return {module,close(){rmSync(root,{recursive:true,force:true})}}
  }catch(error){rmSync(root,{recursive:true,force:true});throw error}
}
