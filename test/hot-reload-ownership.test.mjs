import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const lib = path.join(repo, 'overlay/dsh-onebot-qq/lib')
// ws is a host peer dependency, absent from the repo on CI. Provide a minimal
// EventEmitter-backed stub so the real release connection module is testable offline.
registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws' && context.parentURL === pathToFileURL(path.join(lib, 'connection.js')).href) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(`
import { EventEmitter } from 'node:events';
export default class WebSocket extends EventEmitter {}
export class WebSocketServer extends EventEmitter {
  constructor() { super(); this.clients = new Set(); }
  address() { return { address: '127.0.0.1', port: 0 }; }
  close(cb) { this.emit('close'); if (typeof cb === 'function') cb(); }
}
`),
      }
    }
    if (spec === './errors.js' && context.parentURL === pathToFileURL(path.join(lib, 'connection.js')).href) {
      return { shortCircuit: true, url: 'data:text/javascript,export const describeError = e => String(e?.message ?? e); export const errorStack = () => "";' }
    }
    return next(spec, context)
  },
})
const { OneBotConnection } = await import(pathToFileURL(path.join(lib, 'connection.js')).href)

test('OneBotConnection.orphaned is true only for a live instance with no owner or retry', () => {
  const conn = new OneBotConnection({ mode: 'reverse', host: '127.0.0.1', port: 0, accessToken: 'token', reconnectMaxAttempts: 0 })
  assert.equal(conn.orphaned, true)
  conn.socket = { fake: true }
  assert.equal(conn.orphaned, false)
  conn.socket = undefined
  conn.reverseRetryTimer = setTimeout(() => {}, 60_000)
  assert.equal(conn.orphaned, false)
  clearTimeout(conn.reverseRetryTimer)
  conn.reverseRetryTimer = undefined
  assert.equal(conn.orphaned, true)
  conn.stopping = true
  assert.equal(conn.orphaned, false)
})

test('stale reverse server close/listening events never clear a newer server', () => {
  const conn = new OneBotConnection({ mode: 'reverse', host: '127.0.0.1', port: 0, accessToken: 'token', reconnectMaxAttempts: 0 })
  // Use the stub WebSocketServer through startReverseServer so ownership is real.
  conn.startReverseServer()
  const server1 = conn.server
  assert.ok(server1)
  conn.startReverseServer()
  const server2 = conn.server
  assert.ok(server2 && server2 !== server1)
  server1.emit('listening')
  server2.emit('listening')
  server1.emit('close')
  assert.equal(conn.server, server2, 'stale server close cleared the live server')
  server2.emit('close')
  assert.equal(conn.server, undefined)
})

test('lifecycle effect owns the liveness watchdog and clears it on disposal', () => {
  const index = fs.readFileSync(path.join(lib, 'index.js'), 'utf8')
  assert.match(index, /const livenessTimer = setInterval\(/)
  assert.match(index, /if \(bridge\.stopping \|\| !connection\.orphaned\)/)
  assert.match(index, /connection\.start\(\)/)
  const dispose = index.slice(index.indexOf('return async () => {\n            clearInterval(livenessTimer)'))
  assert.match(dispose, /clearInterval\(livenessTimer\)/)
  assert.match(dispose, /await connection\.stop\(\)/)
})
