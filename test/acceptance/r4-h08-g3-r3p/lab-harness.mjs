// R4-H08-G3-R3-P 隔离实验夹具 · 公共 harness
// 固定对象：v2 = PR #50 aed4a98cdf120297fbed75d469f1ce2044f65fb9
//           v3 = PR #57 b5c4040147339f973b13aafeda06c07a6130cffd
//           C08 = cc63507703268756d1e9bd59f92fba08698e53ba
// L0：真实 node:sqlite、真实 guarded 长期记忆、各版本生产 QQ owner bridge /
// OneBot qqSendOwnerPrivate 闭包与 OutboundPipeline；只替换 wire RPC 与通道 I/O。
// 不真实外发、不修改任何被测工作树、不写正式 Life 数据目录。
// 运行位置：本证据分支（父提交 = 固定候选 b5c4040）的 test/acceptance/r4-h08-g3-r3p/。
// v3 直接用本树生产代码；v2/C08 优先用 R3P_*_DIR 或工作区 wt-v2/wt-c08 工作树，
// 否则自动 `git archive <固定SHA> overlay test` 解包到系统临时目录（只读素材，不改仓库）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const workspaceRoot = path.resolve(here, '..', '..', '..')
export const evidenceDir = path.resolve(workspaceRoot, 'docs', 'testing', 'evidence', 'r4-h08-g3-r3p')

export const FIXED = {
  v2: 'aed4a98cdf120297fbed75d469f1ce2044f65fb9',
  v3: 'b5c4040147339f973b13aafeda06c07a6130cffd',
  c08: 'cc63507703268756d1e9bd59f92fba08698e53ba',
  acceptanceReport: 'a1e9d73924f1c2f117c0f53267137e6d17163cd5',
}

const legacyCache = new Map()
function materializeLegacy(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3p-src-' + version + '-'))
  const arc = spawnSync('git', ['archive', '--format=tar', FIXED[version], 'overlay', 'test'], { cwd: workspaceRoot, maxBuffer: 512 * 1024 * 1024 })
  if (arc.status !== 0) throw new Error('lab: git archive ' + version + ' failed: ' + arc.stderr)
  const ext = spawnSync('tar', ['--force-local', '-x'], { input: arc.stdout, cwd: dir, maxBuffer: 512 * 1024 * 1024 })
  if (ext.status !== 0) throw new Error('lab: tar extract ' + version + ' failed: ' + ext.stderr)
  return dir
}
// 解析某版本生产代码目录：env 覆盖 > 工作区既有工作树 > v3 用本树 / 旧版自动解包固定 SHA。
export async function resolveDir(version) {
  const envKey = { v2: 'R3P_V2_DIR', v3: 'R3P_V3_DIR', c08: 'R3P_C08_DIR' }[version]
  if (process.env[envKey]) return process.env[envKey]
  const wtName = { v2: 'wt-v2', v3: 'wt-pr57', c08: 'wt-c08' }[version]
  const wt = path.join(workspaceRoot, wtName)
  if (fs.existsSync(path.join(wt, 'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs'))) return wt
  if (version === 'v3') {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: workspaceRoot, encoding: 'utf8' })
    if (head.status !== 0 || head.stdout.trim() !== FIXED.v3) {
      throw new Error('lab: v3 需在本证据分支（HEAD=' + FIXED.v3 + '）运行，或设 R3P_V3_DIR；当前 HEAD=' + (head.stdout || '').trim())
    }
    return workspaceRoot
  }
  if (!legacyCache.has(version)) legacyCache.set(version, materializeLegacy(version))
  return legacyCache.get(version)
}

export const minute = 60_000
export const T0 = Date.parse('2026-12-30T02:00:00Z') // 10:00 +08:00
export const immediate = () => new Promise(resolve => setImmediate(resolve))

export function recordEvidence(name, data) {
  fs.mkdirSync(evidenceDir, { recursive: true })
  const file = path.join(evidenceDir, name + '.json')
  fs.writeFileSync(file, JSON.stringify({ recordedAt: new Date().toISOString(), fixed: FIXED, ...data }, null, 2))
  return file
}

export function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

// 读取任意版本工作树中的真实 SQLite 库快照（只读用途，独立连接）。
export function snapDb(file, fn) {
  const d = new DatabaseSync(file)
  try { return fn(d) } finally { d.close() }
}
export const metaOf = (file, key) => snapDb(file, d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
export const userVersionOf = file => snapDb(file, d => d.prepare('PRAGMA user_version').get().user_version)
export const outboxRows = file => snapDb(file, d => d.prepare('SELECT * FROM outbox ORDER BY created_at, rowid').all())
export const seenRows = file => snapDb(file, d => d.prepare('SELECT id, seen_at, outcome FROM outbox_seen ORDER BY seen_at').all())

const modCache = new Map()
async function importFrom(dir, rel) {
  const key = dir + '::' + rel
  if (!modCache.has(key)) modCache.set(key, await import(pathToFileURL(path.join(dir, rel)).href))
  return modCache.get(key)
}

// 每个版本各自的生产桥沙箱（只 stub 宿主全局适配器，SQLite/校验/状态机为真实实现）。
export async function bridgeSandbox(version) {
  const mod = await importFrom(await resolveDir(version), 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')
  return mod.createQQOwnerBridgeSandbox()
}
export async function facadeFactory(version) {
  return importFrom(await resolveDir(version), 'test/fixtures/prep-t08-t11/load-facade.mjs')
}
export async function guardModule(version) {
  const { importOverlayLib } = await facadeFactory(version)
  return importOverlayLib('conservative-memory-guard.mjs')
}
export async function storeModule(version) {
  return importFrom(await resolveDir(version), 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')
}

const PROACTIVE_CFG = { masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }
// 保持正文不外发的“持留”发送替身：确定性未提交（not-dispatched），不是未知结果。
export const holdSender = async () => ({ ok: false, notDispatched: true, error: 'not-dispatched:lab-hold' })

/**
 * 建立一个实验台：真实记忆 facade + guard + 指定版本生产桥。
 * version: 'v2' | 'v3' | 'c08'
 */
export async function createLab(t, { version = 'v3', rootPrefix = 'r3p-g3-lab-', withMemory = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), rootPrefix))
  const sandbox = await bridgeSandbox(version)
  const { createFacade, cleanupDir } = await facadeFactory(version)
  let clock = T0, sender = null
  let memory = null, facade = null, guard = null
  if (withMemory) {
    const { loadFacadeFactory } = await facadeFactory(version)
    const { createLongTermMemory } = await loadFacadeFactory()
    facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
    const { createConservativeMemoryGuard } = await guardModule(version)
    guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => clock })
    memory = guard.guardLongTermMemory(facade)
  }
  const warns = [], sent = []
  const open = () => sandbox.module.createQQOwnerBridge({
    dataDir: path.join(root, 'qq'),
    getConfig: () => ({ ...PROACTIVE_CFG }),
    getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => sender ? sender(args) : (sent.push(args.text), { ok: true }),
    now: () => clock, logger: { warn: m => warns.push(String(m)) },
  })
  let bridge = open()
  t.after(() => { try { bridge.close() } catch { /* ignore */ } try { facade?.stop() } catch { /* ignore */ } sandbox.close(); cleanupDir(root) })
  const storeFile = () => bridge.status().storeFile
  const lab = {
    root, version, sent, warns,
    get bridge() { return bridge },
    get memory() { return memory },
    get clock() { return clock },
    storeFile,
    db: fn => snapDb(storeFile(), fn),
    row: id => snapDb(storeFile(), d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id)),
    reflections: () => snapDb(storeFile(), d => d.prepare("SELECT * FROM outbox WHERE reason = 'life-reflection' ORDER BY created_at, rowid").all()),
    seen: () => seenRows(storeFile()),
    meta: key => metaOf(storeFile(), key),
    advance: ms => { clock += ms },
    setSender: fn => { sender = fn },
    restart() { bridge.close(); bridge = open() },
    // 真实记忆写入：与生产反思凝练同一入口（guarded facade）。
    addMemory(body, n) {
      const r = memory.addReflectedMemories([{ text: body, candidateIds: ['c-' + String(n).padStart(18, 'a')], sourceKey: 'reflection:' + n }])
      if (r.added !== 1) throw new Error('lab addMemory failed: ' + JSON.stringify(r))
      return memory.activeMemories().find(m => m.id === r.rows[0].id)
    },
    async queueReflection(row) { bridge.notifyLifeReflection([row]); await immediate() },
    // 在同一个 root 上打开另一版本的生产桥（回退/再升级全链路）。
    async openOther(version2, { sender: sender2 } = {}) {
      const sandbox2 = await bridgeSandbox(version2)
      let clock2 = clock
      const sent2 = [], warns2 = []
      let send2 = sender2 || (args => (sent2.push(args.text), { ok: true }))
      const bridge2 = sandbox2.module.createQQOwnerBridge({
        dataDir: path.join(root, 'qq'),
        getConfig: () => ({ ...PROACTIVE_CFG }),
        getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
        sendOwnerPrivate: args => send2(args),
        now: () => clock2, logger: { warn: m => warns2.push(String(m)) },
      })
      return {
        bridge: bridge2, sent: sent2, warns: warns2,
        get clock() { return clock2 },
        advance: ms => { clock2 += ms },
        setSender: fn => { send2 = fn },
        db: fn => snapDb(bridge2.status().storeFile, fn),
        meta: key => metaOf(bridge2.status().storeFile, key),
        seen: () => seenRows(bridge2.status().storeFile),
        close() { bridge2.close(); sandbox2.close() },
      }
    },
  }
  return lab
}

/**
 * v3 生产 OneBot owner-send 闭包原样执行（与独立验收相同的宿主绑定方式），仅 wire RPC 被替换。
 * 返回 { send, wire, setCall, pipeline, host, bridge }。
 */
export async function wireTransportV3() {
  const v3dir = await resolveDir('v3')
  const { loadOutboundSandbox } = await importFrom(v3dir, 'test/helpers/onebot-outbound-sandbox.mjs')
  const { OutboundPipeline } = await loadOutboundSandbox()
  const { createQQChannel } = await importFrom(v3dir, 'shared/qq-bridge-channel.mjs')
  const code = fs.readFileSync(path.join(v3dir, 'overlay/dsh-onebot-qq/lib/index.js'), 'utf8')
  const start = code.indexOf('const qqSendOwnerPrivate = async')
  const end = code.indexOf('// 小满 life 自主分享出口', start)
  if (start < 0 || end <= start) throw new Error('lab: qqSendOwnerPrivate closure markers not found')
  const host = { selfId: '987654', connected: true }
  const connection = { get selfId() { return host.selfId } }
  const policy = { lifeOwnerQQ: '123456', adminUsers: ['123456'] }
  let call = async () => ({ message_id: '1' })
  const wire = []
  const pipeline = new OutboundPipeline({
    config: { sensitivePatterns: [], textImageThreshold: 0 },
    connected: () => host.connected, selfId: () => connection.selfId, log() {},
    call: async (...args) => { wire.push(args); return call(...args) },
  })
  const bridge = { stopping: false, sendToChat: pipeline.sendToChat.bind(pipeline) }
  const fn = new Function('connection', 'policy', 'bridge', 'resolveLifeOwnerId', 'lifeOwnerQQ', 'transportGeneration',
    code.slice(start, end) + '\nreturn qqSendOwnerPrivate;')(connection, policy, bridge, (id, admins) => admins.includes(id) ? id : '', '123456', 0)
  const channel = createQQChannel()
  channel.bindOwnerTransport({ ownerId: '123456', sendOwnerPrivate: fn })
  return { pipeline, wire, host, bridge, send: channel.sendOwnerPrivate.bind(channel), setCall: f => { call = f } }
}