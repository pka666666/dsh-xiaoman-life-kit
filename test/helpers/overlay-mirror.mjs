// 离线测试辅助：把仓库里的 overlay + shared 按真实 DSH 目录布局镜像到临时目录。
//
// 为什么需要：0.3.0 起跨插件通道的唯一实现位于 <DSH_HOME>/shared/qq-bridge-channel.mjs，
// 两个插件包里的 lib/qq-bridge-channel.mjs 只是 `export * from '../../../../../shared/...'` 垫片，
// 生产入口也直接 import 该相对路径。仓库里 overlay/ 不在 node_modules 深度，直接 import 会解析
// 到仓库外的 shared；镜像后与真实安装布局同构，测试导入的仍是 overlay 里的原始字节（不复制上游包）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export function mirrorOverlay(prefix = 'xiaoman-kit-mirror-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const profile = path.join(root, 'profiles', 'desktop')
  const nodeModules = path.join(profile, 'node_modules')
  for (const pkg of ['dsh-dafeiyu-life', 'dsh-onebot-qq']) {
    fs.cpSync(path.join(repoRoot, 'overlay', pkg), path.join(nodeModules, pkg), { recursive: true })
  }
  // overlay 只收我们改过的文件；qq-owner-bridge.mjs 在 0.3.0 还 import 了上游未改的 lib/life-interests.mjs。
  // 仓库不携带上游整包，这里给离线测试放一个只实现被引用符号的最小桩（不影响生产 overlay/patches）。
  const interestsStub = path.join(nodeModules, 'dsh-dafeiyu-life', 'lib', 'life-interests.mjs')
  if (!fs.existsSync(interestsStub)) {
    fs.writeFileSync(interestsStub, [
      '// offline-test stub for upstream lib/life-interests.mjs (not part of the kit overlay)',
      'export function listLifeInterests() { return [] }',
      'export function normalizeCoreInterestTopics(list) {',
      '  return (Array.isArray(list) ? list : []).map(x => typeof x === \'string\' ? x : x?.topic).filter(x => typeof x === \'string\' && x.trim() !== \'\').map(x => x.trim())',
      '}',
      '',
    ].join('\n'))
  }
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true })
  for (const sharedFile of ['qq-bridge-channel.mjs', 'runtime-context.mjs'])
    fs.copyFileSync(path.join(repoRoot, 'shared', sharedFile), path.join(root, 'shared', sharedFile))
  const cleanup = () => { try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ } }
  process.on('exit', cleanup)
  return {
    root,
    profile,
    sharedFile: path.join(root, 'shared', 'qq-bridge-channel.mjs'),
    runtimeContextFile: path.join(root, 'shared', 'runtime-context.mjs'),
    lifeRoot: path.join(nodeModules, 'dsh-dafeiyu-life'),
    onebotRoot: path.join(nodeModules, 'dsh-onebot-qq'),
    lifeLib: path.join(nodeModules, 'dsh-dafeiyu-life', 'lib'),
    onebotLib: path.join(nodeModules, 'dsh-onebot-qq', 'lib'),
    cleanup,
  }
}
