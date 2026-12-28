// Boundary characterization for the current identity-memory / main-session adapter.
// These assertions intentionally pin the existing integration contract before extraction;
// they do not claim that the adapter has already been separated from long-term-memory.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

test('identity memory facade and main-session tool adapter are currently one explicit composition boundary', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  assert.match(source, /export function createLongTermMemory\\(/)
  assert.match(source, /const mountFor=\\(agent,sid,memoryEnabled,mode,revision,persona,automaticMemory\\)=>/)
  for (const dependency of [
    './life-willingness.mjs',
    './life-agent-read-runtime.mjs',
    './life-action-protocol.mjs',
    './owner-todos.mjs',
  ]) assert.ok(source.includes(dependency), '当前混合模块的依赖边界发生变化: ' + dependency)

  // The repository-facing API and the mounted Session tools share one factory today.
  for (const method of ['list', 'activeMemories', 'remove', 'addManual', 'addReflectedMemories', 'exportBackup', 'restoreBackup', 'consolidate']) {
    assert.match(source, new RegExp('\\b' + method + '\\b'))
  }
  assert.match(source, /return \\{start,stop,refreshSessionMount,status,[\\s\\S]*?rememberCompletedExperience\\}/)
})

test('model-facing memory tool names and registration scope remain stable before adapter extraction', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  for (const name of ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']) {
    assert.ok(source.includes("name:'" + name + "'"), '缺少既有模型工具名: ' + name)
  }
  assert.match(source, /const chosenTool=spec=>defineTool\\(\\{\\.\\.\\.spec,async execute/)
  assert.match(source, /agent\\.ctx\\.tools\\?\\.register\\?\\.\\(spec\\)/)
  assert.match(source, /const off=\\(\\)=>\\{live=false;[\\s\\S]*?for\\(const d of disposers\\.reverse\\(\\)\\)try\\{d\\(\\)\\}/)
  assert.match(source, /const tick=\\(\\)=>\\{try\\{const c=cfg\\(\\)/)
})

test('private memory recall still passes through current-turn, scope and willingness authorization', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  assert.match(source, /const current=\\(\\)=>\\{try\\{return isCurrentSelfSession\\(\\)&&turn===recallTurn&&!exec\\?\\.signal\\?\\.aborted&&sameCapturedScope\\(scope,captureRecallObservation\\(\\)\\)/)
  assert.match(source, /if\\(\\(isPrivateSessionRead\\(spec\\.name\\)\\|\\|spec\\.name==='dafeiyu_share_observation'\\)&&claimedOwner\\?\\.privateReadClosed/)
  assert.match(source, /if\\(roleEnabled&&isPrivateSessionRead\\(spec\\.name\\)&&typeof authorizePrivateRead==='function'\\)/)
  assert.match(entry, /authorizePrivateRead:\\(\\{tool,args,ownerTurn,isCurrent,scope,read\\}\\)=>/)
  assert.match(entry, /executeMainSessionPrivateRead\\(\\{willingness:lifeWillingness,isCurrent/)
  assert.match(entry, /const turn=rolePrivate\\?longTermMemory\\?\\.captureBoundPrivateRead\\?\\(\\):null/)
  assert.match(entry, /projectBoundPrivateReadForRole\\(result,turn,options\\.name\\)/)
})

test('the memory facade remains a compatibility surface while callers are migrated incrementally', () => {
  const source = read('overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
  const entry = read('overlay/dsh-dafeiyu-life/index.js')
  assert.match(entry, /import \\{ createLongTermMemory \\} from '\\.\\/lib\\/long-term-memory\\.mjs'/)
  assert.match(entry, /longTermMemory = createLongTermMemory\\(\\{/)
  assert.match(source, /const start=\\(\\)=>\\{if\\(timer\\)return/)
  assert.match(source, /const stop=\\(\\)=>\\{if\\(timer\\)clearInterval\\(timer\\)/)
})
