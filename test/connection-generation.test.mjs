import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'

const wsStub = 'class WebSocket {}\nWebSocket.OPEN = 1\nWebSocket.CLOSING = 2\nexport default WebSocket\nexport class WebSocketServer {}'
const hook = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws' && context.parentURL?.endsWith('/connection.js'))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(wsStub) }
    if (spec === './errors.js' && context.parentURL?.endsWith('/connection.js'))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const describeError = error => String(error); export const errorStack = () => "";') }
    return next(spec, context)
  }
})
const { OneBotConnection } = await import('../overlay/dsh-onebot-qq/lib/connection.js')
hook.deregister()

class Socket extends EventEmitter {
  readyState = 1
  close() { this.readyState = 2; this.emit('close', 4000, Buffer.from('replaced')) }
}

test('OneBot account generation advances on attach, replacement and active close', () => {
  const connection = new OneBotConnection({ mode: 'reverse', log() {} })
  const first = new Socket()
  const second = new Socket()
  connection.attachSocket(first)
  assert.equal(connection.accountGeneration, 1)
  assert.equal(connection.connected, true)
  connection.attachSocket(second)
  assert.equal(connection.accountGeneration, 2)
  assert.equal(connection.socket, second)
  assert.equal(connection.connected, true)
  assert.equal(first.readyState, 2)
  assert.equal(connection.accountGeneration, 2, 'late close from replaced socket must not advance generation')
  second.emit('close', 1000, Buffer.from('closed'))
  assert.equal(connection.socket, undefined)
  assert.equal(connection.connected, false)
  assert.equal(connection.accountGeneration, 3)
})

test('stopped transport reports disconnected and clears its cached flag', async () => {
  const connection = new OneBotConnection({ mode: 'reverse', log() {} })
  const socket = new Socket()
  connection.attachSocket(socket)
  assert.equal(connection.connected, true)
  await connection.stop()
  assert.equal(connection.connected, false)
  assert.equal(connection.connectedFlag, false)
  assert.equal(connection.socket, undefined)
  assert.equal(connection.accountGeneration, 2)
})
