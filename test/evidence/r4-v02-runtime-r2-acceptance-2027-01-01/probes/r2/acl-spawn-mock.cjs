// Test-only preload: simulates failures of Windows whoami.exe / icacls.exe by
// intercepting child_process.spawnSync. It does NOT modify product code.
const cp = require('node:child_process')
const mode = process.env.R4_ACL_MOCK || ''
const realSpawnSync = cp.spawnSync
function fakeResult(fields) {
  return { pid: 0, output: [], stdout: '', stderr: '', status: 0, signal: null, ...fields }
}
function err(code, message) {
  const e = new Error(message)
  e.code = code
  return e
}
cp.spawnSync = function (command, args, options) {
  const base = String(command || '').toLowerCase()
  if (base.endsWith('\\whoami.exe')) {
    if (mode === 'whoami-missing') return fakeResult({ status: null, error: err('ENOENT', 'spawnSync whoami ENOENT') })
    if (mode === 'whoami-invalid') return fakeResult({ status: 0, stdout: 'garbage-output-without-sid' })
    if (mode === 'whoami-hang') {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
      return fakeResult({ status: null, error: err('ETIMEDOUT', 'spawnSync whoami ETIMEDOUT') })
    }
  }
  if (base.endsWith('\\icacls.exe')) {
    if (mode === 'icacls-fail') return fakeResult({ status: 5, stdout: 'synthetic access denied' })
    if (mode === 'icacls-hang') {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000)
      return fakeResult({ status: null, error: err('ETIMEDOUT', 'spawnSync icacls ETIMEDOUT') })
    }
  }
  return realSpawnSync.call(this, command, args, options)
}
