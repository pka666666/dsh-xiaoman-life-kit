// 从 overlay 真实 life-memory-gateway.mjs 切取 reflectionEvidence 原字节执行，
// 配合真实 life-private-policy.mjs 的 canReadPrivate / privateInsightSafe，
// 避免加载完整网关的 13 个上游未改模块，同时保留真实账号隔离与 TOCTOU 复核逻辑。
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
import { canReadPrivate, privateInsightSafe } from '../../../overlay/dsh-dafeiyu-life/lib/life-private-policy.mjs'

export function createRealReflectionEvidence({ episodes, getAccountTag, now = () => Date.now() }) {
  const file = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'life-memory-gateway.mjs')
  const source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const start = source.indexOf(' function reflectionEvidence(ids,')
  const end = source.indexOf('\n// Source candidate IDs are used as *pointers only*', start)
  if (start < 0 || end < 0) throw new Error('reflectionEvidence block not found')
  const context = vm.createContext({
    canReadPrivate,
    privateInsightSafe,
    getAccountTag,
    decay: () => ({ data: { episodes } }),
    hash: v => createHash('sha256').update(String(v)).digest('hex').slice(0, 18),
    ACCOUNT: /^[a-f0-9]{16}$/,
    associationEmotionEvidence: () => null,
    now,
    isDateOnlyWatch: () => false,
    validDynamicId: () => false,
  })
  vm.runInContext(source.slice(start, end) + '\nthis.__reflectionEvidence = reflectionEvidence;', context)
  return context.__reflectionEvidence
}
