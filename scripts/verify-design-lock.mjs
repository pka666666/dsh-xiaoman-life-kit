import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const locked = Object.freeze({
  '小满-01-总体架构设计.md': '8b87958f6ece32057a82e15c7af890ee0e6745ad',
  '小满-02-整体任务与验收.md': '75aaffc5c27c726ce166f43613b59173701d7937',
})
export function gitBlobSha(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
}
export function verifyLocked(read, expected = locked) {
  return Object.entries(expected).filter(([name, sha]) => gitBlobSha(read(name)) !== sha).map(([name]) => name)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../docs/xiaoman/', import.meta.url))
  // Git checkout may convert LF to CRLF on Windows. Hash canonical Git text.
  const failures = verifyLocked(name => Buffer.from(readFileSync(path.join(root, name), 'utf8').replaceAll('\r\n', '\n')))
  if (failures.length) { console.error('Locked design changed:', failures.join(', ')); process.exitCode = 1 }
  else console.log('Locked design fingerprints verified')
}
