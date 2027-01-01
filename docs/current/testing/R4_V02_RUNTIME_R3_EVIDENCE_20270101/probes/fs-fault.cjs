// Probe-only preload: deterministic fault injection for fs operations without
// modifying any candidate file. Loaded through node --require.
const fs = require('fs')
const { syncBuiltinESMExports } = require('module')
const sleep = ms => { const sab = new SharedArrayBuffer(4); Atomics.wait(new Int32Array(sab), 0, 0, ms) }
const orig = {
  renameSync: fs.renameSync,
  unlinkSync: fs.unlinkSync,
  openSync: fs.openSync,
  fstatSync: fs.fstatSync,
}
const faults = new Set((process.env.R3_FAULTS || '').split(',').filter(Boolean))
const marker = process.env.R3_MARKER || ''
const unlinkDelay = Number(process.env.R3_UNLINK_LOCK_DELAY_MS || 0)
const fstatDelay = Number(process.env.R3_FSTAT_DELAY_MS || 0)
let unlinkTripped = false
const ledgerFds = new Map()

fs.renameSync = function (src, dst) {
  const s = String(src), d = String(dst)
  if (faults.has('kill-before-meta-rename') && d.endsWith('.json') && !d.includes('.tmp-') && s.includes('.tmp-')) {
    process.kill(process.pid, 'SIGKILL')
  }
  if (faults.has('kill-after-events-rename') && d.includes('.events.jsonl.merge-')) {
    const r = orig.renameSync.apply(fs, arguments)
    process.kill(process.pid, 'SIGKILL')
    return r
  }
  return orig.renameSync.apply(fs, arguments)
}
fs.unlinkSync = function (p) {
  const s = String(p)
  if (!unlinkTripped && unlinkDelay > 0 && s.endsWith('.lock')) {
    unlinkTripped = true
    if (marker) { try { fs.writeFileSync(marker, 'ready', 'utf8') } catch {} }
    sleep(unlinkDelay)
  }
  return orig.unlinkSync.apply(fs, arguments)
}
fs.openSync = function (p) {
  const fd = orig.openSync.apply(fs, arguments)
  const s = String(p)
  if (s.endsWith('.jsonl') && !s.includes('.events.')) ledgerFds.set(fd, { calls: 0, snap: null })
  return fd
}
fs.fstatSync = function (fd) {
  const rec = ledgerFds.get(fd)
  if (rec && fstatDelay > 0) {
    rec.calls += 1
    if (rec.calls === 1) {
      rec.snap = orig.fstatSync.apply(fs, arguments)
      return rec.snap
    }
    if (rec.calls === 2) {
      sleep(fstatDelay)
      return rec.snap
    }
  }
  return orig.fstatSync.apply(fs, arguments)
}
syncBuiltinESMExports()
