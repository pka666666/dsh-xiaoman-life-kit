// T10 夹具辅助：把仓库真实 emotion-recall.mjs 复制到临时隔离目录，仅为上游未纳入 overlay
// 的三个依赖（定时器/会话范围/存储路径）注入最小桩后按真实字节导入。不接触真实 Life 数据、
// 不发消息、不调用真实模型。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..', '..')

export async function loadEmotionRecall() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-t10-emotion-'))
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
  fs.copyFileSync(path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'emotion-recall.mjs'), path.join(dir, 'emotion-recall.mjs'))
  fs.writeFileSync(path.join(dir, 'instance-shutdown.mjs'), [
    'export function createInstanceTimerWork(fn, { intervalMs = 60000 } = {}) {',
    '  let timer = null',
    '  return {',
    '    start() { if (!timer) { timer = setInterval(fn, intervalMs); timer.unref?.() } },',
    '    stop() { if (timer) clearInterval(timer); timer = null },',
    '    closeAndWait() { if (timer) clearInterval(timer); timer = null },',
    '    isRunning() { return Boolean(timer) },',
    '  }',
    '}',
    '',
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 'session-integration-policy.mjs'), [
    'export function createAutomaticSessionScope() {',
    '  return {',
    '    capture() { return { epoch: 1 } },',
    '    current() { return { epoch: 1 } },',
    '    isCurrent(policy) { return Boolean(policy) },',
    '    async run(_policy, fn) { return await fn() },',
    '  }',
    '}',
    '',
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 'storage-layout.mjs'), [
    "import { join } from 'node:path'",
    'export function storageDataPath(base, ...parts) { return join(base, ...parts) }',
    '',
  ].join('\n'))
  const mod = await import(pathToFileURL(path.join(dir, 'emotion-recall.mjs')).href)
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }
  process.on('exit', cleanup)
  return { mod, dir, cleanup }
}
