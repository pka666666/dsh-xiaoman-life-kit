// QQ 提示词模块路径展开抽离回归（T01 循环依赖解除）：
// 1) prompt-paths.js 的 expandHome 行为与兼容导出；
// 2) readMemoryFiles / PromptLoader 的读取、截断、缓存、记忆仅主人私聊等原有行为不变；
// 3) 结构回归：prompt.js 不再导入 prompt-setup.js，expandHome 仅一处实现，模块图无循环。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { scanDependencies, findCycles } from '../scripts/dependency-inventory.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ONE = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')
const readOverlay = rel => fs.readFileSync(path.join(ONE, rel), 'utf8')
const CUT = '\n\n…（后面截掉了）'

/** 在临时目录放入三份真实 overlay 源码 + errors 桩，返回其导入。 */
async function loadPromptSet() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-prompt-paths-'))
  fs.copyFileSync(path.join(ONE, 'prompt.js'), path.join(dir, 'prompt.js'))
  fs.copyFileSync(path.join(ONE, 'prompt-setup.js'), path.join(dir, 'prompt-setup.js'))
  fs.copyFileSync(path.join(ONE, 'prompt-paths.js'), path.join(dir, 'prompt-paths.js'))
  fs.writeFileSync(path.join(dir, 'errors.js'), 'export const describeError = e => String(e?.message ?? e)\n')
  const settle = () => fs.rmSync(dir, { recursive: true, force: true })
  try {
    const [paths, prompt, setup] = await Promise.all([
      import(pathToFileURL(path.join(dir, 'prompt-paths.js')).href),
      import(pathToFileURL(path.join(dir, 'prompt.js')).href),
      import(pathToFileURL(path.join(dir, 'prompt-setup.js')).href),
    ])
    // 返回清理函数，调用方在 finally 中删除临时目录；模块已加载到内存，不受影响。
    return { dir, paths, prompt, setup, settle }
  } catch (error) {
    settle()
    throw error
  }
}

/** 临时覆盖 HOME/USERPROFILE，使 os.homedir() 指向受控目录。 */
async function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-home-'))
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.env.HOME = home
  process.env.USERPROFILE = home
  try {
    return await fn(home)
  } finally {
    if (saved.HOME === undefined) delete process.env.HOME; else process.env.HOME = saved.HOME
    if (saved.USERPROFILE === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved.USERPROFILE
    fs.rmSync(home, { recursive: true, force: true })
  }
}

const promptSet = await loadPromptSet()
test.after(() => promptSet.settle())
const { paths, prompt, setup } = promptSet

test('expandHome：按原有语义展开 ~/ 与裸 ~，其余原样返回', async () => {
  await withHome(home => {
    assert.equal(paths.expandHome('~'), home)
    assert.equal(paths.expandHome('~/mem.md'), path.join(home, 'mem.md'))
    assert.equal(paths.expandHome('~/a/b/c.md'), path.join(home, 'a/b/c.md'))
    assert.equal(paths.expandHome('C:/data/mem.md'), 'C:/data/mem.md')
    assert.equal(paths.expandHome('relative/mem.md'), 'relative/mem.md')
    assert.equal(paths.expandHome('~other/mem.md'), '~other/mem.md', '仅展开 ~/ 与裸 ~，其他 ~ 开头不变')
    assert.equal(paths.expandHome(''), '')
  })
})

test('兼容接口：prompt-setup.js 仍导出同一个 expandHome 实现', () => {
  assert.equal(typeof setup.expandHome, 'function')
  assert.equal(setup.expandHome, paths.expandHome, '兼容导出必须指向唯一实现，不得复制函数')
  assert.equal(typeof setup.stripPromptIndent, 'function')
  assert.equal(typeof setup.PromptLoader, 'function')
})

test('readMemoryFiles：拼接、跳过空项与失败项、逐文件/总量截断规则保持不变', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-memfiles-'))
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), '  first file  \n')
    fs.writeFileSync(path.join(dir, 'b.txt'), '\n\nsecond file\n\n')
    fs.writeFileSync(path.join(dir, 'empty.txt'), '   \n')
    const logs = []
    const log = (level, message) => logs.push([level, message])
    const files = ['', '   ', null, 42, path.join(dir, 'missing.txt'), path.join(dir, 'empty.txt'), path.join(dir, 'a.txt'), path.join(dir, 'b.txt')]
    assert.equal(prompt.readMemoryFiles(files, log), 'first file\n\n---\n\nsecond file')
    assert.equal(logs.length, 1, '只有缺失文件告警一次；空项/空文件/非字符串静默跳过')
    assert.equal(logs[0][0], 'warn')
    assert.ok(logs[0][1].startsWith('记忆文件读取失败，已跳过 ' + path.join(dir, 'missing.txt') + ': '))
    assert.equal(prompt.MEMORY_FILE_MAX_CHARS, 8000)
    assert.equal(prompt.MEMORY_TOTAL_MAX_CHARS, 12000)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readMemoryFiles：单文件 8000 截断、总量 12000 截断并停止，标记文案不变', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-memcut-'))
  try {
    fs.writeFileSync(path.join(dir, 'big.txt'), 'X'.repeat(9000))
    const big = prompt.readMemoryFiles([path.join(dir, 'big.txt')])
    assert.equal(big, 'X'.repeat(8000) + CUT)

    fs.writeFileSync(path.join(dir, 'y.txt'), 'Y'.repeat(5000))
    fs.writeFileSync(path.join(dir, 'z.txt'), 'Z'.repeat(100))
    const combined = prompt.readMemoryFiles([path.join(dir, 'big.txt'), path.join(dir, 'y.txt'), path.join(dir, 'z.txt')])
    const remaining = 12000 - big.length
    assert.equal(combined, [big, 'Y'.repeat(remaining) + CUT].join('\n\n---\n\n'))
    assert.ok(combined.length < 12000 + 100, '达到总量上限后停止，不再追加后续文件')
    assert.ok(!combined.includes('Z'), '后续文件不再读取')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readMemoryFiles：~/ 路径经 prompt-paths 展开后正常读取', async () => {
  await withHome(home => {
    fs.writeFileSync(path.join(home, 'mem.md'), 'home memory')
    assert.equal(prompt.readMemoryFiles(['~/mem.md']), 'home memory')
  })
})

test('PromptLoader：私聊/群聊选文件、缩进裁剪、mtime 失效重读、记忆仅显式允许的主人与开关默认关', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-loader-'))
  try {
    const dm = path.join(dir, 'dm.md')
    const group = path.join(dir, 'group.md')
    const mem = path.join(dir, 'mem.md')
    fs.writeFileSync(dm, '  DM line 1  \n    DM line 2\n')
    fs.writeFileSync(group, '  GROUP line  \n')
    fs.writeFileSync(mem, 'secret memory')
    const logs = []
    const loader = new setup.PromptLoader({ log: (level, message) => logs.push([level, message]) })
    const config = { dmPromptFile: dm, groupPromptFile: group, memoryFilesEnabled: true, memoryFiles: [mem] }
    const owner = { allowMemory: true }

    assert.deepEqual(loader.build('private:10001', config, owner), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: 'secret memory' })
    assert.deepEqual(loader.build('group:20002', config, owner), { kind: 'group', extra: 'GROUP line', memoryText: '' }, '群聊不喂记忆')
    // 非主人私聊（无显式 allowMemory、false、非布尔真值）不读记忆，附加提示词仍按私聊选文件。
    assert.deepEqual(loader.build('private:10002', config), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' }, '未显式允许的私聊默认不喂记忆')
    assert.deepEqual(loader.build('private:10002', config, { allowMemory: false }), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' }, '非主人私聊不喂记忆')
    assert.deepEqual(loader.build('private:10002', config, { allowMemory: 'true' }), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' }, 'allowMemory 必须是布尔 true')
    // 不允许时不读取 memoryFiles（缺失文件也不告警），避免非主人会话触发私有路径读取。
    const warnCount = logs.length
    assert.deepEqual(loader.build('private:10002', { dmPromptFile: dm, memoryFilesEnabled: true, memoryFiles: [path.join(dir, 'missing-mem.md')] }), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' })
    assert.equal(logs.length, warnCount, '未允许时不得读取记忆文件')

    // 开关关闭（默认）时主人私聊也不读记忆；仍读附加提示词。
    assert.deepEqual(loader.build('private:10001', { ...config, memoryFilesEnabled: false }, owner), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' })
    assert.deepEqual(loader.build('private:10001', { dmPromptFile: dm, memoryFilesEnabled: false, memoryFiles: [mem] }, owner), { kind: 'dm', extra: 'DM line 1\nDM line 2', memoryText: '' })

    // mtime 变化后下一次 build 立即读到新内容（评审修正①不得回退）。
    fs.writeFileSync(dm, '  DM updated  \n')
    const future = new Date(Date.now() + 5000)
    fs.utimesSync(dm, future, future)
    assert.equal(loader.build('private:10001', config, owner).extra, 'DM updated')

    // 读取失败：告警一次并返回空串，不影响记忆段。
    const failed = new setup.PromptLoader({ log: (level, message) => logs.push([level, message]) })
    assert.deepEqual(failed.build('private:10001', { dmPromptFile: path.join(dir, 'nope.md'), memoryFilesEnabled: true, memoryFiles: [mem] }, owner), { kind: 'dm', extra: '', memoryText: 'secret memory' })
    assert.equal(logs.length, 1)
    assert.equal(logs[0][0], 'warn')
    assert.ok(logs[0][1].startsWith('提示词文件读取失败，已跳过 ' + path.join(dir, 'nope.md') + ': '))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('PromptLoader：dmPromptFile 与 memoryFiles 支持 ~/ 展开', async () => {
  await withHome(home => {
    fs.writeFileSync(path.join(home, 'dm.md'), '  home dm  \n')
    fs.writeFileSync(path.join(home, 'mem.md'), 'home memory')
    const loader = new setup.PromptLoader({ log: () => {} })
    assert.deepEqual(loader.build('private:10001', {
      dmPromptFile: '~/dm.md', memoryFilesEnabled: true, memoryFiles: ['~/mem.md'],
    }, { allowMemory: true }), { kind: 'dm', extra: 'home dm', memoryText: 'home memory' })
  })
})

test('bridge 注入提示词：仅按实时主人私聊判定传 allowMemory（非主人私聊/群聊不注入记忆）', () => {
  const bridgeSrc = readOverlay('bridge.js')
  const call = /const \{ extra, memoryText \} = this\.prompts\.build\(([^;]+)\);/.exec(bridgeSrc)
  assert.ok(call, 'bridge 的 prompt 组装调用必须保持可识别')
  assert.equal(call[1], 'chatId, this.deps.config, { allowMemory: this._isOwnerLifePrivateChat(chatId) }')
})

test('结构回归：prompt.js 不再导入 prompt-setup.js，路径展开只有一处实现', () => {
  const promptSrc = readOverlay('prompt.js')
  const setupSrc = readOverlay('prompt-setup.js')
  const pathsSrc = readOverlay('prompt-paths.js')
  assert.match(promptSrc, /import \{ expandHome \} from '\.\/prompt-paths\.js';/)
  assert.ok(!/from '\.\/prompt-setup\.js'/.test(promptSrc), 'prompt.js 不得再导入 prompt-setup.js')
  assert.match(setupSrc, /import \{ expandHome \} from '\.\/prompt-paths\.js';/)
  assert.match(setupSrc, /export \{ expandHome \};/, 'prompt-setup.js 保留原 expandHome 导出')
  assert.match(setupSrc, /import \{ readMemoryFiles \} from '\.\/prompt\.js';/, '提示词读取器仍复用 prompt.js 的记忆读取')
  assert.match(pathsSrc, /export function expandHome\(file\)/)
  assert.ok(!/function\s+expandHome/.test(promptSrc), 'prompt.js 不得内联第二份路径展开实现')
  assert.ok(!/function\s+expandHome/.test(setupSrc), 'prompt-setup.js 不得内联第二份路径展开实现')
  assert.ok(!/homedir\(\)/.test(promptSrc) && !/homedir\(\)/.test(setupSrc), '主目录展开只留在 prompt-paths.js')
  const implementations = fs.readdirSync(ONE)
    .filter(name => /\.(?:m?js|cjs)$/.test(name))
    .filter(name => /function\s+expandHome\b/.test(fs.readFileSync(path.join(ONE, name), 'utf8')))
  assert.deepEqual(implementations, ['prompt-paths.js'])
})

test('模块图回归：prompt.js / prompt-setup.js / prompt-paths.js 之间不存在循环依赖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-prompt-graph-'))
  try {
    for (const name of ['prompt.js', 'prompt-setup.js', 'prompt-paths.js']) {
      fs.copyFileSync(path.join(ONE, name), path.join(dir, name))
    }
    fs.writeFileSync(path.join(dir, 'errors.js'), 'export const describeError = e => String(e?.message ?? e)\n')
    const graph = scanDependencies([['dsh-onebot-qq', dir]])
    const edges = graph.edges.map(({ from, to }) => [from.replace('dsh-onebot-qq/', ''), to.replace('dsh-onebot-qq/', '')])
    assert.ok(edges.some(([from, to]) => from === 'prompt.js' && to === 'prompt-paths.js'))
    assert.ok(edges.some(([from, to]) => from === 'prompt-setup.js' && to === 'prompt-paths.js'))
    assert.ok(edges.some(([from, to]) => from === 'prompt-setup.js' && to === 'prompt.js'))
    assert.ok(!edges.some(([from, to]) => from === 'prompt.js' && to === 'prompt-setup.js'))
    assert.deepEqual(findCycles(graph), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
