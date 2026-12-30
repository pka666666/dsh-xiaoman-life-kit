// 离线执行 Life index.js 中真实的 personalityContext + lifeVoiceContext 源码片段，
// 以及 overlay 真实的 composeLifeVoiceContext（life-voice-context.mjs）。
// 上游 context-budget.mjs 未入 overlay，其 boundedText 按 pinned life-2.8.7 原实现提供。
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const repoRoot = path.resolve(here, '..', '..', '..')
const lifeLib = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib')

async function loadComposeLifeVoiceContext() {
  const budgetSource = [
    'export function boundedText(value, maxChars, { mode = "edges" } = {}) {',
    '  const OMIT = "…[中间内容已省略]…"',
    '  const text = String(value ?? "")',
    '  const max = Math.max(0, Math.trunc(Number(maxChars) || 0))',
    '  if (text.length <= max) return text',
    '  if (max <= OMIT.length + 4) return text.slice(0, max)',
    '  const left = Math.floor((max - OMIT.length) * (mode === "head" ? 0.8 : mode === "tail" ? 0.25 : 0.5))',
    '  const right = max - OMIT.length - left',
    '  return text.slice(0, left) + OMIT + text.slice(-right)',
    '}',
  ].join('\n')
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec === './context-budget.mjs' && ctx.parentURL?.endsWith('/life-voice-context.mjs')) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(budgetSource) }
      }
      return next(spec, ctx)
    },
  })
  try { return (await import(pathToFileURL(path.join(lifeLib, 'life-voice-context.mjs')).href)).composeLifeVoiceContext }
  finally { hook.deregister() }
}

export async function createLifeVoiceContextHarness({ cfg, getPersonalityEvolution, getQQOwnerBridge, getAccountTag, getPlatformReady = () => false, accountIdentity = null }) {
  const composeLifeVoiceContext = await loadComposeLifeVoiceContext()
  const source = fs.readFileSync(path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'index.js'), 'utf8').replaceAll('\r\n', '\n')
  const start = source.indexOf('  const personalityContext=(scene,maxChars,{readOnly=false}={})=>{')
  const endMarker = '\n  let socialIntentEngine = null'
  const end = source.indexOf(endMarker, start)
  if (start < 0 || end < 0) throw new Error('lifeVoiceContext block not found in index.js')
  const code = source.slice(start, end) + '\nglobalThis.__lifeVoiceContext = lifeVoiceContext;'
  const context = vm.createContext({
    cfg, stateDir: '/isolated/life-voice-state',
    get personalityEvolution() { return getPersonalityEvolution() },
    get qqOwnerBridge() { return getQQOwnerBridge ? getQQOwnerBridge() : null },
    buildGrowthContext: () => '', // 上游人设背景拼装非本测试目标（显式桩）
    emotionalState: { ownerContext: () => '', styleHint: () => '' },
    publicCommentFamiliarityText: () => '', relationshipText: () => '',
    platformReady: () => Boolean(getPlatformReady()),
    trustedLifeAccountTag: () => String(getAccountTag ? getAccountTag() : ''),
    accountBinding: { assertReady: () => accountIdentity },
    composeLifeVoiceContext,
    effectivePersonaPrompt: s => String(s || ''),
    normalizeCharacterLore: s => String(s || ''),
    DEFAULT_CHARACTER_LORE: '',
    log: () => {},
  })
  vm.runInContext(code, context)
  return { lifeVoiceContext: context.__lifeVoiceContext }
}
