// T08 夹具辅助：离线加载仓库真实 overlays 模块，不访问网络/模型/真实账号。
// - identity-memory-store.mjs / conservative-memory-guard.mjs / qq-extraction-guard.mjs 直接按真实字节导入；
// - long-term-memory.mjs 只含仓库 overlay 文件，其宿主适配器依赖（上游包/插件服务）在 vm 中显式注入替身，
//   导入、导出语句去掉后执行的真实源码字节保持不变（与 test/memory-kernel-characterization.test.mjs 同法）。
// 这些替身仅限测试进程内临时目录，不写正式 Life 数据目录。
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import crypto from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'

export const here = path.dirname(fileURLToPath(import.meta.url))
export const repoRoot = path.resolve(here, '..', '..', '..')
const lifeLib = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib')

export function loadFixture(name) {
  const file = path.join(here, name)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (data.simulationOnly !== true) throw new Error('prep fixture must be simulationOnly: ' + name)
  if (!/^L[0-4]$/.test(String(data.evidenceLevel))) throw new Error('prep fixture must declare evidenceLevel: ' + name)
  return data
}

export async function importOverlayLib(name) {
  return import(pathToFileURL(path.join(lifeLib, name)).href)
}

export async function loadIdentityKernel() {
  const mod = await importOverlayLib('identity-memory-store.mjs')
  const kernel = mod.createIdentityMemoryStoreKernel({
    hasSelfMarker: () => false,
    isSelfRecord: () => false,
    validateSelfRecordRows: () => {},
    validEmotionImprint: value => value === undefined || value === null ||
      (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1),
  })
  return { mod, kernel }
}

const facadeSource = () => {
  const source = fs.readFileSync(path.join(lifeLib, 'long-term-memory.mjs'), 'utf8')
  const code = source.split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith('import ') && !line.trimStart().startsWith('export {'))
    .join('\n')
    .replace(/^export\s+/gm, '') + '\nglobalThis.createLongTermMemory = createLongTermMemory;'
  return { source, code }
}

export async function loadFacadeFactory(overrides = {}) {
  const kernelMod = await importOverlayLib('identity-memory-store.mjs')
  const { createMainSessionMemoryToolAdapter } = await importOverlayLib('main-session-memory-tools.mjs')
  const { source, code } = facadeSource()
  const context = vm.createContext({
    Buffer, Date, Math, Number, String, Array, Object, Set, Map, WeakSet, Promise, RegExp, Error, TypeError,
    setInterval, clearInterval, fs, path, existsSync: fs.existsSync, lstatSync: fs.lstatSync, mkdirSync: fs.mkdirSync,
    readFileSync: fs.readFileSync, readdirSync: fs.readdirSync, renameSync: fs.renameSync,
    writeFileSync: fs.writeFileSync, join: path.join,
    randomBytes: crypto.randomBytes, createHash: crypto.createHash,
    sensitiveSelfText: () => false,
    GENERAL_EXPERIENCE_KINDS: { experience: '经历' },
    validExperienceTags: () => true, validEmotionImprint: () => true,
    mainSessionExperienceEventId: () => '',
    prepareLifeObservationAttachment: () => null, lifeObservationShareSelection: () => null,
    listChosenOwnerTodos: () => [], updateChosenOwnerTodo: () => false,
    executeChosenLifeRead: async ({ read }) => ({ ok: true, value: await read() }),
    registeredLifeRead: () => false, executeRegisteredLifeRead: async ({ read }) => ({ ok: true, value: await read() }),
    trustedMainSessionWorkCommandId: () => '', registerMainSessionWorkCommand: () => () => {},
    revokeMainSessionWorkMessage: () => {}, isPrivateSessionRead: () => false,
    storageDataPath: (base, name) => path.join(base, name),
    autonomousLifeSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    readSessionIntegration: get => get(),
    boundedJson: value => JSON.stringify(value),
    preserveSearchGoal: value => value,
    createIdentityMemoryStoreKernel: kernelMod.createIdentityMemoryStoreKernel,
    DEFAULT_MEMORY_POLICY: kernelMod.DEFAULT_MEMORY_POLICY, IDENTITY_FILE: kernelMod.IDENTITY_FILE,
    MAX_FILE: kernelMod.MAX_FILE, MAX_MEMORIES: kernelMod.MAX_MEMORIES,
    IDENTITY_MEMORY_MAX_FILE_BYTES: kernelMod.IDENTITY_MEMORY_MAX_FILE_BYTES,
    MEMORY_BACKUP_FORMAT: kernelMod.MEMORY_BACKUP_FORMAT, MEMORY_BACKUP_SCHEMA: kernelMod.MEMORY_BACKUP_SCHEMA,
    createSessionMessageBurstController: () => ({ dispose() {}, start: () => ({ ok: false }) }),
    messageBurstInstruction: () => '',
    createMainSessionMemoryToolAdapter,
    ...overrides,
  })
  vm.runInContext(code, context)
  return { createLongTermMemory: context.createLongTermMemory, kernelMod, source }
}

export function createFacade(createLongTermMemory, dir, config = { mainSessionId: 'session-a' }, extra = {}) {
  return createLongTermMemory({
    dataDir: dir,
    getConfig: () => config,
    defineTool: spec => spec,
    logger: { warn() {} },
    ...extra,
  })
}

export function tempDir(prefix = 'xiaoman-prep-t08-') {
  return fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', prefix))
}

export function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, maxRetries: 3, retryDelay: 50, force: true }) } catch { /* best effort */ }
}
