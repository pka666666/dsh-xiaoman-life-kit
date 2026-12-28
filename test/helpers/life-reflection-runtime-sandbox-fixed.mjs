import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// The production reflection implementation runs unchanged; only host adapters
// unavailable in this extension-only test repository are substituted.
export async function createLifeReflectionSandbox() {
  const root=mkdtempSync(join(tmpdir(),'xiaoman-life-reflection-runtime-'))
  const stubs=join(root,'stubs')
  mkdirSync(stubs,{recursive:true})
  let source=readFileSync(new URL('../../overlay/dsh-dafeiyu-life/lib/life-reflection.mjs',import.meta.url),'utf8')
  const modules={
    'instance-shutdown.mjs':`export function createInstanceTimerWork(){return {start(){},stop(){},closeAndWait:async()=>{}}}`,
    'session-integration-policy.mjs':`export function createAutomaticSessionScope(){return {current:()=>true,capture:()=>({mode:'autonomous-life',revision:0}),dispatch:fn=>fn()}};export function sessionIntegrationPaused(){return Object.assign(new Error('paused'),{code:'SESSION_INTEGRATION_PAUSED'})}`,
    'storage-layout.mjs':`import {join} from 'node:path';export const storageDataPath=(root,...parts)=>join(root,...parts)`,
    'context-budget.mjs':`export const boundedText=(value,max=1200)=>String(value??'').slice(0,max);export const boundedJson=(value,max=1400)=>{const text=JSON.stringify(value??[]);return text.length>max?text.slice(0,max):text}`,
    'life-interests.mjs':`export function recordInterestEvents(){};export function listLifeInterests(){return []}`,
    'life-subagent-continuity.mjs':`export function subagentActionMenu(){return []}`,
    'life-memory-associations.mjs':`export const ASSOCIATION_TYPES=['similarity','context','concept','contrast','temporal','emotion'];export const associationText=value=>String(value??'').replace(/[\\u0000-\\u001f\\u007f]+/g,' ').replace(/\\s+/g,' ').trim()`,
    'active-recall-contract.mjs':`export function normalizeVisualDetailSelection(){return null}`,
    'durable-file-lock.mjs':`export const withDurableFileLock=(file,fn)=>fn();export const withDurableFileLockAsync=async(file,fn)=>fn()`,
    'life-agent-read-runtime.mjs':`export async function executeLifeDecision({isCurrent=()=>true,invoke}){if(!isCurrent())return {ok:false,started:false};try{return {ok:true,started:true,value:await invoke()}}catch(error){return {ok:false,started:true,error}}};export async function runLifeToolCycle({steps}){const iterator=steps();let input;for(;;){const next=await iterator.next(input);if(next.done)return next.value;const step=next.value;if(step.kind==='decision')input=await executeLifeDecision(step);else if(step.kind==='read')input={ok:false}}}`,
    'bili-content-ref.mjs':`export const validDynamicId=value=>/^[1-9][0-9]{5,19}$/.test(String(value??''));export function contentRef({bvid='',dynamicId=''}={}){if(/^BV[0-9A-Za-z]{10}$/.test(String(bvid))&&!dynamicId)return {type:'video',id:String(bvid),bvid:String(bvid)};if(validDynamicId(dynamicId)&&!bvid)return {type:'dynamic',id:String(dynamicId),dynamicId:String(dynamicId)};return null}`,
  }
  for(const [name,content] of Object.entries(modules))writeFileSync(join(stubs,name),content)
  for(const name of ['life-private-policy.mjs','qq-language-style.mjs']){
    writeFileSync(join(stubs,name),readFileSync(new URL('../../overlay/dsh-dafeiyu-life/lib/'+name,import.meta.url),'utf8'))
  }
  const replacements={
    './instance-shutdown.mjs':'./stubs/instance-shutdown.mjs','./session-integration-policy.mjs':'./stubs/session-integration-policy.mjs',
    './storage-layout.mjs':'./stubs/storage-layout.mjs','./context-budget.mjs':'./stubs/context-budget.mjs',
    './life-interests.mjs':'./stubs/life-interests.mjs','./life-private-policy.mjs':'./stubs/life-private-policy.mjs',
    './life-subagent-continuity.mjs':'./stubs/life-subagent-continuity.mjs','./life-memory-associations.mjs':'./stubs/life-memory-associations.mjs',
    './active-recall-contract.mjs':'./stubs/active-recall-contract.mjs','./durable-file-lock.mjs':'./stubs/durable-file-lock.mjs',
    './life-agent-read-runtime.mjs':'./stubs/life-agent-read-runtime.mjs','./bili-content-ref.mjs':'./stubs/bili-content-ref.mjs',
    './qq-language-style.mjs':'./stubs/qq-language-style.mjs',
  }
  for(const [from,to] of Object.entries(replacements))source=source.replaceAll(from,to)
  const target=join(root,'life-reflection.mjs')
  writeFileSync(target,source)
  try{return {module:await import(pathToFileURL(target).href),close(){rmSync(root,{recursive:true,force:true})}}}
  catch(error){rmSync(root,{recursive:true,force:true});throw error}
}
