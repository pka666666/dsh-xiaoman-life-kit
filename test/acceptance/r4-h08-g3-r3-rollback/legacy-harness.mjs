// R4-H08-G3-R3 隔离实验夹具：真实当前树 v3 生产桥 + 真实固定旧版 C08 生产桥 + 真实 guarded 长期记忆。
// L0：仅替换外部通道（sendOwnerPrivate）与时钟；不联网、不真实外发、不写正式 Life 数据目录。
// C08 源码优先取 R3_C08_DIR，其次工作区旁 ref/c08；都不可用时相关用例跳过（CI 上不依赖外部检出）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const here = path.dirname(fileURLToPath(import.meta.url))
export const workspaceRoot = path.resolve(here, '..', '..', '..')
export const FIXED = {
  v3: 'b5c4040147339f973b13aafeda06c07a6130cffd',
  v2: 'aed4a98cdf120297fbed75d469f1ce2044f65fb9',
  c08: 'cc63507703268756d1e9bd59f92fba08698e53ba',
}
export const T0 = Date.parse('2026-12-30T02:00:00Z') // 10:00 +08:00
export const minute = 60_000
export const immediate = () => new Promise(resolve => setImmediate(resolve))

const PROACTIVE_CFG = { masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }
export const holdSender = async () => ({ ok: false, notDispatched: true, error: 'not-dispatched:lab-hold' })
// 模拟“RPC 已发起但回执永不到达”：onDispatched 落盘发起标记后挂起（进程随后被停止）。
export const hangAfterDispatch = args => {
  if (typeof args?.onDispatched === 'function') args.onDispatched()
  return new Promise(() => {})
}

export function resolveC08Dir() {
  const candidates = [process.env.R3_C08_DIR, path.resolve(workspaceRoot, '..', 'ref', 'c08')].filter(Boolean)
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs'))) return dir
  }
  return null
}

export function basisOf(row) {
  const digest = createHash('sha256').update(JSON.stringify([row.sourceKey || '', row.createdAt, [...new Set(row.evidenceKeys)].sort()])).digest('hex')
  return JSON.stringify([row.id, digest])
}

export const snapDb = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db) } finally { db.close() } }

export async function createLab(t, { rootPrefix = 'r3-g3-lab-' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), rootPrefix))
  const v3SandboxHelper = await import(pathToFileURL(path.join(workspaceRoot, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
  const v3Sandbox = await v3SandboxHelper.createQQOwnerBridgeSandbox()
  const { loadFacadeFactory, createFacade, importOverlayLib } = await import(pathToFileURL(path.join(workspaceRoot, 'test/fixtures/prep-t08-t11/load-facade.mjs')).href)
  const { createLongTermMemory } = await loadFacadeFactory()
  const state = { t: T0 }
  const facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  const guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => state.t })
  const memory = guard.guardLongTermMemory(facade)
  const c08sandboxes = []
  const openBridges = []
  let c08Sandbox = null
  async function openBridge(version) {
    let mod
    if (version === 'v3') mod = v3Sandbox.module
    else if (version === 'c08') {
      if (!c08Sandbox) {
        const helper = await import(pathToFileURL(path.join(resolveC08Dir(), 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
        c08Sandbox = await helper.createQQOwnerBridgeSandbox()
        c08sandboxes.push(c08Sandbox)
      }
      mod = c08Sandbox.module
    } else throw new Error('unknown version ' + version)
    const wrapper = {
      version, sent: [], warns: [], sender: args => { wrapper.sent.push(args.text); return { ok: true } },
      setSender(fn) { wrapper.sender = fn },
      advance(ms) { state.t += ms },
      get t() { return state.t },
      get file() { return wrapper.bridge.status().storeFile },
      db(fn) { return snapDb(wrapper.file, fn) },
      meta(key) { return snapDb(wrapper.file, d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value) },
      rows() { return snapDb(wrapper.file, d => d.prepare('SELECT * FROM outbox ORDER BY created_at, rowid').all()) },
      seen() { return snapDb(wrapper.file, d => d.prepare('SELECT id, seen_at, outcome FROM outbox_seen ORDER BY seen_at, id').all()) },
      close() { try { wrapper.bridge.close() } catch { /* ignore */ } },
    }
    wrapper.bridge = mod.createQQOwnerBridge({
      dataDir: path.join(root, 'qq'),
      getConfig: () => ({ ...PROACTIVE_CFG }),
      getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
      sendOwnerPrivate: args => wrapper.sender(args),
      now: () => state.t,
      logger: { warn: m => wrapper.warns.push(String(m)) },
    })
    openBridges.push(wrapper)
    return wrapper
  }
  const lab = {
    root, memory, guard, state, openBridge,
    get t() { return state.t },
    advance(ms) { state.t += ms },
    addMemory(body, n) {
      const r = memory.addReflectedMemories([{ text: body, candidateIds: ['c-' + String(n).padStart(18, 'a')], sourceKey: 'reflection:' + n }])
      if (r.added !== 1) throw new Error('addMemory failed: ' + JSON.stringify(r))
      return memory.activeMemories().find(m => m.id === r.rows[0].id)
    },
    withdrawDecision(memoryId, reason = '主人撤回该决定') {
      const file = path.join(memory.storeDir, 'dafeiyu.json')
      const data = JSON.parse(fs.readFileSync(file, 'utf8'))
      const row = data.memories.find(m => String(m.id) === String(memoryId))
      if (!row) throw new Error('withdrawDecision: memory not found ' + memoryId)
      row['已被取代'] = { by: 'owner-withdrawal', reason, at: new Date(state.t + 1000).toISOString() }
      const tmp = file + '.tmp-' + process.pid
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
      fs.renameSync(tmp, file)
    },
  }
  t.after(() => {
    for (const b of openBridges) { try { b.close() } catch { /* ignore */ } }
    try { facade.stop() } catch { /* ignore */ }
    try { v3Sandbox.close() } catch { /* ignore */ }
    for (const s of c08sandboxes) { try { s.close() } catch { /* ignore */ } }
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  return lab
}

export async function waitFor(fn, label, attempts = 200) {
  for (let i = 0; i < attempts; i++) {
    const v = fn()
    if (v) return v
    await immediate()
  }
  throw new Error('waitFor timeout: ' + label)
}
