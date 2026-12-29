import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const task = (id = 'T1', fields = {}) => ({
  id, chatId: 'private:10001', ownerId: '10001', prompt: 'test', status: 'completed',
  result: 'done', delivery: 'none', notified: false, ...fields,
})
const runner = options => new AsyncTaskRunner({ adminUsers: ['10001'], log() {}, ...options })
async function fileFor(t, tasks) {
  const dir = await mkdtemp(join(tmpdir(), 'qq-delivery-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'tasks.json')
  await writeFile(file, JSON.stringify({ version: 1, tasks }))
  return file
}

test('restore old claims, missing receipts and unknown states without blind retry', async t => {
  const tasks = [
    task('T1', { delivery: 'sent', notified: true }),
    task('T2', { delivery: 'claimed', notified: true }),
    task('T3', { delivery: 'failed', notified: true }),
    task('T4', { delivery: 'blocked', notified: true }),
    task('T5', { deliveryState: 'unrecognized' }),
    task('T6', { authorityLost: true }),
    task('T7'),
  ]
  const stateFile = await fileFor(t, tasks)
  const sent = []
  for (let i = 0; i < 2; ++i) {
    const r = runner({ stateFile, sendToChat: async (_, text) => { sent.push(text); return ['ack'] } })
    await r.start()
    await Promise.all([r.notifyPending(), r.notifyPending()])
    assert.deepEqual([...r.tasks.values()].map(x => x.deliveryState),
      ['sent-confirmed', 'outcome-unknown', 'outcome-unknown', 'suppressed-policy',
        'outcome-unknown', 'suppressed-policy', 'sent-confirmed'])
    assert.match(r._statusDetail(r.tasks.get('T2')), /不自动重发/)
    await r.stop()
  }
  assert.equal(sent.length, 1)
  assert.match(sent[0], /T7/)
})

test('lost acknowledgement keeps unknown outcome across restart', async t => {
  const stateFile = await fileFor(t, [task('T1'), task('T2')])
  let calls = 0
  for (let i = 0; i < 2; ++i) {
    const r = runner({ stateFile, sendToChat: async () => {
      if (++calls === 1) return []
      throw Error('no receipt')
    } })
    await r.start()
    await r.notifyPending()
    await r.stop()
    assert.ok(JSON.parse(await readFile(stateFile, 'utf8')).tasks.every(
      item => item.deliveryState === 'outcome-unknown' && item.notified))
  }
  assert.equal(calls, 2)
})

test('claim persistence failure prevents transport and permits a single safe retry', async () => {
  let calls = 0
  const r = runner({ sendToChat: async () => { calls++; return ['ack'] } })
  const item = task()
  r.tasks.set(item.id, item)
  r._persistNow = async () => false
  await r.notifyPending()
  assert.equal(calls, 0)
  assert.equal(item.deliveryState, 'rejected-definite')
  delete r._persistNow
  await Promise.all([r.notifyPending(), r.notifyPending()])
  assert.equal(calls, 1)
  assert.equal(item.deliveryState, 'sent-confirmed')
})

for (const change of ['offline', 'authorityLost']) {
  test('policy recheck during claim: ' + change, async t => {
    const stateFile = await fileFor(t, [task()])
    let online = true, calls = 0
    const options = { stateFile, canNotify: () => online, sendToChat: async () => { calls++; return ['ack'] } }
    const r = runner(options)
    await r.start()
    const item = r.tasks.get('T1')
    const pending = r.notifyPending()
    assert.equal(item.deliveryState, 'claimed')
    if (change === 'offline') online = false
    else item.authorityLost = true
    await pending
    assert.equal(calls, 0)
    assert.equal(item.deliveryState, online ? 'suppressed-policy' : 'rejected-definite')
    await r.stop()
    online = true
    const next = runner(options)
    await next.start()
    await next.notifyPending()
    await next.notifyPending()
    assert.equal(calls, change === 'offline' ? 1 : 0)
    await next.stop()
  })
}
