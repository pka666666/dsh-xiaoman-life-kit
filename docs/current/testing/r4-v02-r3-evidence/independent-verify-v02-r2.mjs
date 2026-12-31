// Independent R4-V02-R2 verification harness (authored by verifier, not developer tests).
// Usage: node independent-verify.mjs <worktree> <output.json>
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'

const WT = path.resolve(process.argv[2])
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : null
const NODE = process.execPath
const TAG_A = 'aaaaaaaaaaaaaaaa'
const TAG_B = 'bbbbbbbbbbbbbbbb'
const ID1 = '00000000-0000-4000-8000-0000000000a1'
const ID2 = '00000000-0000-4000-8000-0000000000a2'

const imp = rel => import(pathToFileURL(path.join(WT, rel)).href)
const cmp = await imp('scripts/t02-metering-compare.mjs')
const lj = await imp('scripts/t02-life-journal-export.mjs')
const qqexp = await imp('scripts/t02-qq-foreground-export.mjs')
const snap = await imp('scripts/t02-retained-snapshot.mjs')

const results = []
function record(id, title, pass, detail) {
  results.push({ id, title, pass: Boolean(pass), detail })
}
function check(id, title, fn) {
  try {
    const r = fn()
    if (r && typeof r === 'object' && 'pass' in r) record(id, title, r.pass, r.detail)
    else record(id, title, Boolean(r), r === true ? 'ok' : String(r ?? ''))
  } catch (error) {
    record(id, title, false, 'harness error: ' + String(error?.stack || error))
  }
}
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `v02r2-${name}-`))
const cleanup = d => fs.rmSync(d, { recursive: true, force: true })
const lines = (...rows) => rows.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + '\n'

const lifeRow = (over = {}) => ({
  at: '2026-12-30T01:00:00.000Z',
  invocationId: ID1,
  scene: 'interaction',
  trigger: 'host',
  provider: 'synthetic-provider',
  model: 'synthetic-model',
  durationMs: 100,
  result: 'completed',
  errorKind: '',
  schemaVersion: 3,
  tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  usageStatus: 'reported',
  usageSource: 'provider',
  coverage: 'host-model-call',
  accountTag: TAG_A,
  ...over,
})
const qqRow = (over = {}) => ({
  accountTag: TAG_A,
  at: '2026-12-30T01:00:00.000Z',
  generation: 1,
  writer: 'aaaa1111',
  sample: 1,
  coverage: 'qq-foreground-projection-delta',
  status: 'observed-delta',
  outcome: 'completed',
  durationMs: 2,
  usage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 11 },
  cost: null,
  costStatus: 'price-and-route-unverified',
  ...over,
})
const cli = (script, args) => spawnSync(NODE, [path.join(WT, 'scripts', script), ...args], { encoding: 'utf8' })

// ---------------------------------------------------------------------------
// 1. Original V02 five failures (expect fixed on candidate)
// ---------------------------------------------------------------------------
check('D1a', 'Life export rejects totalTokens != component sum', () => {
  const dir = tmp('d1a')
  try {
    const bad = lifeRow({ tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 } })
    fs.writeFileSync(path.join(dir, TAG_A + '.jsonl'), lines(bad))
    let threw = false, msg = '', doc = null
    try { doc = lj.exportLifeJournal({ journalDir: dir, tag: TAG_A }) } catch (e) { threw = true; msg = String(e.message) }
    const pass = threw && !/500/.test(msg)
    return { pass, detail: { threw, message: msg, exportedTotal: doc?.rows?.[0]?.tokenUsage?.totalTokens ?? null } }
  } finally { cleanup(dir) }
})

check('D1b', 'Life inconsistent total does not yield deterministic/complete totals or diff', () => {
  const bad = lifeRow({ tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 } })
  const good = lifeRow({ invocationId: ID2 })
  const g = cmp.aggregateRows([bad]).groups[cmp.SOURCE_LIFE]
  const r = cmp.compareMeasurements({ rows: [bad] }, { rows: [bad, good] })
  const D = r.diff.groups[cmp.SOURCE_LIFE]
  const pass = g.deterministic === false && g.totalMismatchSamples === 1 &&
    g.inconclusiveReasons.includes('usage-total-inconsistent') &&
    g.observedUsage.totals.totalTokens === null && g.targetTotal.completeCoverage === false &&
    g.targetTotal.value.totalTokens === null && g.targetTotal.reasons.includes('total-usage-inconsistent') &&
    D.deterministic === false && D.status === 'inconclusive' &&
    D.observedUsage.totals.totalTokens === null && D.targetTotal.value.totalTokens === null
  return { pass, detail: { groupDeterministic: g.deterministic, groupTotals: g.observedUsage.totals, target: { complete: g.targetTotal.completeCoverage, value: g.targetTotal.value.totalTokens, reasons: g.targetTotal.reasons }, diff: { status: D.status, deterministic: D.deterministic, totals: D.observedUsage.totals } } }
})

check('D1b-cache', 'Life cache-inclusive consistent total accepted; cache-excluded total flagged', () => {
  const ok = lifeRow({ invocationId: ID1, tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 } })
  const bad = lifeRow({ invocationId: ID2, tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 14 } })
  const go = cmp.aggregateRows([ok]).groups[cmp.SOURCE_LIFE]
  const gb = cmp.aggregateRows([bad]).groups[cmp.SOURCE_LIFE]
  const pass = go.deterministic === true && go.observedUsage.totals.totalTokens === 19 &&
    go.observedUsage.totals.cacheReadTokens === 3 && go.observedUsage.totals.cacheWriteTokens === 2 &&
    go.targetTotal.completeCoverage === true && go.targetTotal.value.totalTokens === 19 &&
    gb.totalMismatchSamples === 1 && gb.deterministic === false && gb.targetTotal.completeCoverage === false
  return { pass, detail: { okTotals: go.observedUsage.totals, okComplete: go.targetTotal.completeCoverage, badMismatch: gb.totalMismatchSamples, badDeterministic: gb.deterministic } }
})

check('D2', 'Parse errors (JSONL/JSON array/object fallback/proof/exporters) do not echo private text', () => {
  const dir = tmp('d2')
  try {
    const secret = '秘密约会地点在巴黎'
    const token = 's3cr3t_value'
    const contents = [
      `{"msg": "${secret}", "token": ${token}}\n`,
      `[{"msg": "${secret}"}\n`,
      `{"msg": "${secret}", "token": "${token}"\n`,
      `{"msg": "${secret}" "token": "${token}"}\n`,
    ]
    const details = []
    let pass = true
    for (const [i, content] of contents.entries()) {
      let msg = '', threw = false
      try { cmp.parseDocument(content, { sourceName: 'bad.jsonl' }) } catch (e) { threw = true; msg = String(e.message) }
      const bad = !threw || msg.includes(secret) || msg.includes(token) || msg.includes('Unexpected token')
      if (bad) pass = false
      details.push({ i, threw, safe: !bad, message: msg })
    }
    const badJsonl = path.join(dir, 'bad.jsonl')
    fs.writeFileSync(badJsonl, contents[0])
    const run = cli('t02-metering-compare.mjs', [badJsonl, badJsonl])
    if (run.status !== 2 || run.stdout !== '' || run.stderr.includes(secret) || run.stderr.includes(token) || run.stderr.includes('Unexpected token')) pass = false
    details.push({ cliStatus: run.status, stderr: run.stderr.trim() })
    const badArr = path.join(dir, 'bad-array.json')
    fs.writeFileSync(badArr, contents[1])
    const run2 = cli('t02-metering-compare.mjs', [badArr, badArr])
    if (run2.status !== 2 || run2.stderr.includes(secret) || run2.stderr.includes(token) || run2.stderr.includes('Unexpected token')) pass = false
    details.push({ arrayCliStatus: run2.status, arrayStderr: run2.stderr.trim() })
    const proof = path.join(dir, 'proof.json')
    fs.writeFileSync(proof, `{"note":"${secret}","token":"${token}"`)
    const left = path.join(dir, 'left.json')
    fs.writeFileSync(left, JSON.stringify(lifeRow()))
    const run3 = cli('t02-metering-compare.mjs', [left, left, '--left-proof', proof])
    if (run3.status !== 2 || run3.stderr.includes(secret) || run3.stderr.includes(token)) pass = false
    details.push({ proofCliStatus: run3.status, proofStderr: run3.stderr.trim() })
    // Life exporter malformed line
    const ldir = path.join(dir, 'life'); fs.mkdirSync(ldir)
    fs.writeFileSync(path.join(ldir, TAG_A + '.jsonl'), `{"msg": "${secret}", "token": ${token}}\n`)
    const lrun = cli('t02-life-journal-export.mjs', ['--journal-dir', ldir, '--tag', TAG_A])
    if (lrun.status !== 2 || lrun.stderr.includes(secret) || lrun.stderr.includes(token)) pass = false
    details.push({ lifeCliStatus: lrun.status, lifeStderr: lrun.stderr.trim() })
    // QQ exporter malformed line
    const qdir = path.join(dir, 'data', 'qq-foreground-usage'); fs.mkdirSync(qdir, { recursive: true })
    fs.writeFileSync(path.join(qdir, TAG_A + '.jsonl'), `{"msg": "${secret}", "token": ${token}}\n`)
    const qrun = cli('t02-qq-foreground-export.mjs', ['--data-dir', path.join(dir, 'data'), '--tag', TAG_A])
    if (qrun.status !== 2 || qrun.stderr.includes(secret) || qrun.stderr.includes(token)) pass = false
    details.push({ qqCliStatus: qrun.status, qqStderr: qrun.stderr.trim() })
    return { pass, detail: details }
  } finally { cleanup(dir) }
})

check('D2b', 'Semantic unknown-kind/version diagnostics with ASCII canary field (residual privacy probe)', () => {
  const token = 's3cr3t_value'
  const probes = [
    JSON.stringify({ kind: token, schema: 1, rows: [] }),
    JSON.stringify({ kind: 'qq-foreground-usage', schema: token, rows: [] }),
    JSON.stringify({ schema: token, rows: [] }),
    JSON.stringify({ kind: 'life-invocation-journal', version: token, rows: [] }),
  ]
  const detail = probes.map(content => {
    try { cmp.parseDocument(content, { sourceName: 'probe.json' }); return { threw: false, echoed: false } }
    catch (e) { const m = String(e.message); return { threw: true, echoed: m.includes(token), message: m } }
  })
  const echoed = detail.filter(x => x.echoed).length
  return { pass: echoed === 0, detail: { echoedCount: echoed, probes: detail } }
})

check('D3', 'Missing invocationId duplicate rows yield no deterministic usage delta', () => {
  const noId = lifeRow(); delete noId.invocationId
  const L = cmp.aggregateRows([noId]).groups[cmp.SOURCE_LIFE]
  const R = cmp.aggregateRows([noId, { ...noId }]).groups[cmp.SOURCE_LIFE]
  const report = cmp.compareMeasurements({ rows: [noId] }, { rows: [noId, { ...noId }] })
  const D = report.diff.groups[cmp.SOURCE_LIFE]
  const pass = L.identityMissingRecords === 1 && R.identityMissingRecords === 2 &&
    L.deterministic === false && R.deterministic === false &&
    L.observedUsage.totals.totalTokens === null && R.observedUsage.totals.totalTokens === null &&
    L.targetTotal.completeCoverage === false && R.targetTotal.completeCoverage === false &&
    D.deterministic === false && D.status === 'inconclusive' &&
    D.observedUsage.totals.totalTokens === null && D.targetTotal.value.totalTokens === null &&
    D.inconclusiveReasons.includes('record-identity-missing')
  return { pass, detail: { leftIdentityMissing: L.identityMissingRecords, rightIdentityMissing: R.identityMissingRecords, leftDeterministic: L.deterministic, rightDeterministic: R.deterministic, diff: { status: D.status, deterministic: D.deterministic, totals: D.observedUsage.totals, reasons: D.inconclusiveReasons } } }
})

check('D4', 'Unknown Life schemaVersion rejects; known v2/v3 and exact legacy accepted', () => {
  const dir = tmp('d4')
  try {
    const unknown = lifeRow({ schemaVersion: 999 })
    const a = cmp.adaptLifeRow(unknown)
    const agg = cmp.aggregateRows([unknown])
    const g = agg.groups[cmp.SOURCE_LIFE]
    fs.writeFileSync(path.join(dir, TAG_A + '.jsonl'), lines(unknown))
    let exportThrew = false, exportMsg = ''
    try { lj.exportLifeJournal({ journalDir: dir, tag: TAG_A }) } catch (e) { exportThrew = true; exportMsg = String(e.message) }
    const versions = [1, 0, 4, -1, '3', null].map(v => ({ v, error: cmp.adaptLifeRow(lifeRow({ schemaVersion: v })).error }))
    const v2 = cmp.adaptLifeRow(lifeRow({ schemaVersion: 2 }))
    const v3 = cmp.adaptLifeRow(lifeRow({ schemaVersion: 3 }))
    const legacy = { at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported', coverage: 'host-model-call', admitted: true, reasoningEffort: null, accountTag: TAG_A }
    const legacyA = cmp.adaptLifeRow(legacy)
    fs.writeFileSync(path.join(dir, TAG_A + '.jsonl'), lines(v2 && lifeRow({ schemaVersion: 2 }), legacy))
    const doc = lj.exportLifeJournal({ journalDir: dir, tag: TAG_A })
    const pass = a.error === 'unsupported-schema-version' && agg.invalidRecords === 1 &&
      agg.invalidReasons['unsupported-schema-version'] === 1 && g.uniqueSamples === 0 &&
      exportThrew && !/999/.test(exportMsg) &&
      versions.every(x => x.error === 'unsupported-schema-version') &&
      !v2.error && !v3.error && v2.sample.status === 'observed-delta' && v3.sample.status === 'observed-delta' &&
      !legacyA.error && legacyA.sample.status === 'usage-not-reported' && legacyA.sample.legacyFormat === true &&
      doc.rows.length === 2
    return { pass, detail: { unknownError: a.error, aggInvalid: agg.invalidRecords, aggReasons: agg.invalidReasons, exportThrew, exportMsg, versions, v2Status: v2.sample?.status, v3Status: v3.sample?.status, legacyStatus: legacyA.sample?.status, legacyFlag: legacyA.sample?.legacyFormat } }
  } finally { cleanup(dir) }
})

// ---------------------------------------------------------------------------
// 2. Original PR#32 four fixes must not regress
// ---------------------------------------------------------------------------
check('F1', 'QQ malformed/wrong-account/mismatched rows are not silently discarded', () => {
  const dir = tmp('f1')
  try {
    const qdir = path.join(dir, 'qq-foreground-usage'); fs.mkdirSync(qdir)
    const qfile = path.join(qdir, TAG_A + '.jsonl')
    const cases = [
      lines(qqRow(), 'broken'),
      lines(qqRow(), qqRow({ accountTag: TAG_B })),
      lines(qqRow({ usage: { ...qqRow().usage, totalTokens: 5 } })),
    ]
    const thrown = cases.map(content => {
      fs.writeFileSync(qfile, content)
      try { qqexp.exportQqForegroundLedger({ dataDir: dir, tag: TAG_A }); return false } catch { return true }
    })
    fs.writeFileSync(qfile, '')
    let emptyThrew = false
    try { qqexp.exportQqForegroundLedger({ dataDir: dir, tag: TAG_A }) } catch { emptyThrew = true }
    const pass = thrown.every(Boolean) && emptyThrew
    return { pass, detail: { thrown, emptyThrew } }
  } finally { cleanup(dir) }
})

check('F2', 'Nested canary/extra keys cannot pass through QQ or Life export or compare output', () => {
  const dir = tmp('f2')
  try {
    const canary = 'PRIVATE_CANARY_V02R2_9f3a'
    const qdir = path.join(dir, 'qq-foreground-usage'); fs.mkdirSync(qdir)
    fs.writeFileSync(path.join(qdir, TAG_A + '.jsonl'), lines(qqRow({ usage: { ...qqRow().usage, raw: canary } }), qqRow({ sample: 2, at: { raw: canary } }) ).replace(/.*at.*raw.*\n?/, ''))
    // only valid row with nested canary in usage (QQ)
    fs.writeFileSync(path.join(qdir, TAG_A + '.jsonl'), lines(qqRow({ usage: { ...qqRow().usage, raw: canary } })))
    const ldir = path.join(dir, 'life'); fs.mkdirSync(ldir)
    fs.writeFileSync(path.join(ldir, TAG_A + '.jsonl'), lines(lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, raw: canary } })))
    const qdoc = qqexp.exportQqForegroundLedger({ dataDir: dir, tag: TAG_A })
    const ldoc = lj.exportLifeJournal({ journalDir: ldir, tag: TAG_A })
    const qtext = JSON.stringify(qdoc), ltext = JSON.stringify(ldoc)
    const report = cmp.compareMeasurements(cmp.parseDocument(ltext), cmp.parseDocument(ltext))
    const rtext = JSON.stringify(report) + '\n' + cmp.formatTable(report)
    const pass = !qtext.includes(canary) && !ltext.includes(canary) && !rtext.includes(canary) &&
      !('raw' in qdoc.rows[0].usage) && Object.keys(qdoc.rows[0].usage).sort().join(',') === 'cacheReadTokens,cacheWriteTokens,outputTokens,totalTokens,uncachedInputTokens' &&
      !('raw' in ldoc.rows[0].tokenUsage)
    return { pass, detail: { qqKeys: Object.keys(qdoc.rows[0].usage), lifeKeys: Object.keys(ldoc.rows[0].tokenUsage), compareLeaks: rtext.includes(canary) } }
  } finally { cleanup(dir) }
})

check('F3', 'Bounded exports and legacy retained metadata never claim complete target', () => {
  const dir = tmp('f3')
  try {
    const qdir = path.join(dir, 'qq-foreground-usage'); fs.mkdirSync(qdir)
    fs.writeFileSync(path.join(qdir, TAG_A + '.jsonl'), lines(qqRow()))
    fs.writeFileSync(path.join(dir, TAG_A + '.jsonl'), lines(lifeRow()))
    const pairs = [['qq-foreground', qqexp.exportQqForegroundLedger({ dataDir: dir, tag: TAG_A })], ['life-journal', lj.exportLifeJournal({ journalDir: dir, tag: TAG_A })]]
    const detail = []
    let pass = true
    for (const [source, doc] of pairs) {
      const p = cmp.parseDocument(JSON.stringify(doc), { sourceName: 'doc.json' })
      const g = cmp.compareMeasurements(p, p).left.groups[source]
      const ok = doc.coverageBoundary === 'retained-window-not-complete-target' &&
        g.observedUsage.totals.totalTokens !== null &&
        g.targetTotal.completeCoverage === false && g.targetTotal.value.totalTokens === null &&
        g.targetTotal.reasons.includes('retained-window-not-complete-target') &&
        g.cost.value === null && g.cost.status === 'unknown-not-estimated'
      if (!ok) pass = false
      detail.push({ source, observed: g.observedUsage.totals.totalTokens, target: g.targetTotal })
    }
    // legacy metadata without coverageBoundary
    const legacyDoc = { kind: 'qq-foreground-usage', schema: 1, evidence: 'local-retained-ledger', rows: [qqRow()] }
    const lp = cmp.parseDocument(JSON.stringify(legacyDoc))
    const lg = cmp.compareMeasurements(lp, lp).left.groups['qq-foreground']
    if (lg.targetTotal.completeCoverage !== false || !lg.targetTotal.reasons.includes('retained-window-not-complete-target')) pass = false
    detail.push({ legacyTarget: lg.targetTotal })
    return { pass, detail }
  } finally { cleanup(dir) }
})

check('F4', 'QQ dedup separates accounts and mixed tagged/legacy; Life account scope separates same id', () => {
  const qqBoth = cmp.aggregateRows([qqRow(), qqRow({ accountTag: TAG_B })]).groups[cmp.SOURCE_QQ]
  const qqDup = cmp.aggregateRows([qqRow(), qqRow()]).groups[cmp.SOURCE_QQ]
  const qqMixedLegacy = qqRow(); delete qqMixedLegacy.accountTag
  const qqMixed = cmp.aggregateRows([qqRow(), qqMixedLegacy]).groups[cmp.SOURCE_QQ]
  const lifeBoth = cmp.aggregateRows([lifeRow(), lifeRow({ accountTag: TAG_B })]).groups[cmp.SOURCE_LIFE]
  const pass = qqBoth.uniqueSamples === 2 && qqBoth.observedUsage.totals.totalTokens === 22 && qqBoth.deterministic === true &&
    qqDup.uniqueSamples === 1 && qqDup.duplicateRecords === 1 &&
    qqMixed.deterministic === false && qqMixed.observedUsage.totals.totalTokens === null &&
    qqMixed.inconclusiveReasons.includes('mixed-tagged-and-legacy-qq-scope') &&
    lifeBoth.uniqueSamples === 2 && lifeBoth.observedUsage.totals.totalTokens === 14 && lifeBoth.deterministic === true
  return { pass, detail: { qqBoth: { unique: qqBoth.uniqueSamples, total: qqBoth.observedUsage.totals.totalTokens }, qqDup: { unique: qqDup.uniqueSamples, dup: qqDup.duplicateRecords }, qqMixed: { det: qqMixed.deterministic, reasons: qqMixed.inconclusiveReasons }, lifeBoth: { unique: lifeBoth.uniqueSamples, total: lifeBoth.observedUsage.totals.totalTokens } } }
})

// ---------------------------------------------------------------------------
// 3. Provider metering/cache semantics & real writer rotation (isolated stubs)
// ---------------------------------------------------------------------------
const journalUrl = new URL(pathToFileURL(path.join(WT, 'overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs')).href)
const journalHooks = registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL !== journalUrl.href) return next(spec, ctx)
    if (spec === './runtime-log-retention.mjs') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const withRuntimeLogLock=(_d,fn)=>fn()') }
    if (spec === './state.mjs') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const dayKey=d=>d.toISOString().slice(0,10)') }
    if (spec === './model-failure-diagnostics.mjs') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const modelFailureEvidence=()=>({})') }
    return next(spec, ctx)
  },
})
let createModelInvocationJournal = null
try {
  const mod = await import(journalUrl.href)
  createModelInvocationJournal = mod.createModelInvocationJournal
} finally { journalHooks.deregister() }

check('P1', 'Real Life writer emits schemaVersion 3 disjoint counters; rotation retains only bounded window', () => {
  if (!createModelInvocationJournal) return { pass: false, detail: 'journal import failed' }
  const dir = tmp('p1')
  try {
    const journal = createModelInvocationJournal({ dataDir: dir, getAccountTag: () => TAG_A, now: () => Date.parse('2026-12-30T01:00:00.000Z') })
    let wrote = 0
    for (let i = 0; i < 4000; i++) {
      const invocationId = '00000000-0000-4000-8000-' + String(i).padStart(12, '0')
      const ok = journal.record({
        scene: 'interaction', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model',
        durationMs: 100, at: Date.parse('2026-12-30T01:00:00.000Z') + i, trigger2: undefined,
        tokenUsage: { inputTokens: 10 + (i % 7), cacheReadTokens: 3, cacheWriteTokens: 2, outputTokens: 4, totalTokens: 19 + (i % 7) },
        invocationId, expectedScope: TAG_A,
      })
      if (ok) wrote++
    }
    const jdir = path.join(dir, 'model-invocations')
    const files = fs.readdirSync(jdir).sort()
    const doc = lj.exportLifeJournal({ journalDir: jdir, tag: TAG_A })
    const g = cmp.aggregateRows(cmp.parseDocument(JSON.stringify(doc)).rows).groups[cmp.SOURCE_LIFE]
    const pass = wrote === 4000 && files.length === 2 &&
      files.includes(TAG_A + '.jsonl') && files.includes(TAG_A + '.jsonl.old') &&
      doc.rows.length < 4000 && doc.coverageBoundary === 'retained-window-not-complete-target' &&
      g.targetTotal.completeCoverage === false && g.targetTotal.reasons.includes('retained-window-not-complete-target')
    return { pass, detail: { wrote, files: files.map(f => f.replace(TAG_A, '<tag>')), exportedRows: doc.rows.length, evicted: 4000 - doc.rows.length, targetStatus: g.targetTotal.status, reasons: g.targetTotal.reasons, cost: g.cost } }
  } finally { cleanup(dir) }
})

check('P2', 'Cache counters stay separate/disjoint; missing cache remains null and blocks complete target', () => {
  const full = lifeRow({ invocationId: ID1, tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 } })
  const missingCache = lifeRow({ invocationId: ID2, tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null } })
  const gFull = cmp.aggregateRows([full]).groups[cmp.SOURCE_LIFE]
  const gMiss = cmp.aggregateRows([missingCache]).groups[cmp.SOURCE_LIFE]
  const total = gFull.observedUsage.totals
  const pass = total.uncachedInputTokens === 10 && total.outputTokens === 4 && total.cacheReadTokens === 3 &&
    total.cacheWriteTokens === 2 && total.totalTokens === 19 &&
    gFull.targetTotal.completeCoverage === true &&
    gMiss.observedUsage.totals.cacheReadTokens === null && gMiss.observedUsage.totals.cacheWriteTokens === null &&
    gMiss.targetTotal.completeCoverage === false && gMiss.targetTotal.value.totalTokens === null &&
    gMiss.targetTotal.reasons.includes('field-usage-incomplete') &&
    gMiss.observedUsage.totalsCompleteness.cacheReadTokens.complete === false
  return { pass, detail: { fullTotals: total, missingCacheTotals: gMiss.observedUsage.totals, missingReasons: gMiss.targetTotal.reasons, missingCompleteness: gMiss.observedUsage.totalsCompleteness } }
})

check('P3', 'Real writer authoritative total differing from components is preserved on disk and flagged by consumer (policy check)', () => {
  if (!createModelInvocationJournal) return { pass: false, detail: 'journal import failed' }
  const dir = tmp('p3')
  try {
    const journal = createModelInvocationJournal({ dataDir: dir, getAccountTag: () => TAG_A, now: () => Date.parse('2026-12-30T01:00:00.000Z') })
    journal.record({ scene: 'memory', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 5, at: Date.parse('2026-12-30T01:00:00.000Z'), tokenUsage: { inputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: 9 }, invocationId: ID1, expectedScope: TAG_A })
    const jdir = path.join(dir, 'model-invocations')
    const raw = JSON.parse(fs.readFileSync(path.join(jdir, TAG_A + '.jsonl'), 'utf8').trim())
    const adapted = cmp.adaptLifeRow(raw)
    let exportThrew = false
    try { lj.exportLifeJournal({ journalDir: jdir, tag: TAG_A }) } catch { exportThrew = true }
    return { pass: raw.tokenUsage.totalTokens === 9 && adapted.sample?.usageInconsistent === true && exportThrew, detail: { writerStoredTotal: raw.tokenUsage.totalTokens, writerComponentsSum: 4, usageInconsistent: adapted.sample?.usageInconsistent, exportRejects: exportThrew } }
  } finally { cleanup(dir) }
})

// ---------------------------------------------------------------------------
// 4. Extra negatives: rotation, coverage, dedup, determinism, compatibility
// ---------------------------------------------------------------------------
check('N1', 'Read-time rotation/change during snapshot is rejected (readRetainedSnapshot)', () => {
  const dir = tmp('n1')
  try {
    const old = path.join(dir, 'x.jsonl.old'), cur = path.join(dir, 'x.jsonl')
    fs.writeFileSync(old, lines(qqRow({ sample: 1 })))
    fs.writeFileSync(cur, lines(qqRow({ sample: 2 })))
    const realRead = fs.readSync
    let changed = false
    try {
      fs.readSync = (...args) => {
        const n = realRead(...args)
        if (!changed) { changed = true; fs.writeFileSync(cur, lines(qqRow({ sample: 3 }), qqRow({ sample: 4 }))) }
        return n
      }
      let threw = false, msg = ''
      try { snap.readRetainedSnapshot([old, cur], 2 * 1024 * 1024) } catch (e) { threw = true; msg = String(e.message) }
      return { pass: threw && changed && /期间变化|轮转/.test(msg), detail: { threw, changed, message: msg } }
    } finally { fs.readSync = realRead }
  } finally { cleanup(dir) }
})

check('N2', 'Incomplete coverage/retained/invalid/unparsed never claim complete target', () => {
  const observed = lifeRow({ invocationId: ID1 })
  const notReported = lifeRow({ invocationId: ID2, usageStatus: 'not-reported', tokenUsage: 'not-reported', usageSource: null })
  const bad = lifeRow({ invocationId: ID2, schemaVersion: 999 })
  const gCoverage = cmp.aggregateRows([observed, notReported]).groups[cmp.SOURCE_LIFE]
  const gInvalid = cmp.aggregateRows([observed, bad]).groups[cmp.SOURCE_LIFE]
  const aggUnparsed = cmp.aggregateRows([observed], { unparsedLines: 2 })
  const gUnparsed = aggUnparsed.groups[cmp.SOURCE_LIFE]
  const aggZero = cmp.aggregateRows([bad])
  const gZero = aggZero.groups[cmp.SOURCE_LIFE]
  const pRet = cmp.parseDocument(JSON.stringify({ kind: 'life-invocation-journal', schema: 1, evidence: 'local-journal-export', rows: [observed] }))
  const gRet = cmp.aggregateRows(pRet.rows).groups[cmp.SOURCE_LIFE]
  const pass = gCoverage.coverage.unknown === 1 && gCoverage.targetTotal.completeCoverage === false &&
    gCoverage.targetTotal.reasons.includes('coverage-gaps-unknown') &&
    gInvalid.invalidRecords === 1 && gInvalid.targetTotal.completeCoverage === false &&
    gInvalid.targetTotal.reasons.includes('invalid-records-present') &&
    aggUnparsed.unparsedLines === 2 && gUnparsed.targetTotal.completeCoverage === false &&
    gUnparsed.targetTotal.reasons.includes('unparsed-lines-present') &&
    gZero.uniqueSamples === 0 && gZero.targetTotal.completeCoverage === false &&
    gZero.targetTotal.reasons.includes('no-samples') && gZero.targetTotal.value.totalTokens === null &&
    gRet.targetTotal.completeCoverage === false && gRet.targetTotal.reasons.includes('retained-window-not-complete-target')
  return { pass, detail: { coverageReasons: gCoverage.targetTotal.reasons, invalidReasons: gInvalid.targetTotal.reasons, unparsedReasons: gUnparsed.targetTotal.reasons, zeroReasons: gZero.targetTotal.reasons, retainedReasons: gRet.targetTotal.reasons, invalidObservedNumericWhileTargetBlocked: gInvalid.observedUsage.totals.totalTokens, invalidDiffDeterministic: cmp.compareMeasurements({ rows: [observed, bad] }, { rows: [observed, bad] }).diff.groups[cmp.SOURCE_LIFE].deterministic } }
})

check('N3', 'Dedup: identical retry, conflicting same key, scope isolation, uppercase UUID', () => {
  const dup = cmp.aggregateRows([lifeRow(), lifeRow()]).groups[cmp.SOURCE_LIFE]
  const conflict = cmp.aggregateRows([lifeRow(), lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, outputTokens: 5, totalTokens: 10 } })]).groups[cmp.SOURCE_LIFE]
  const upper = cmp.aggregateRows([lifeRow({ invocationId: ID1.toUpperCase() }), lifeRow({ invocationId: ID1 })]).groups[cmp.SOURCE_LIFE]
  const missingScopeLife = lifeRow(); delete missingScopeLife.accountTag
  const noScope = cmp.aggregateRows([missingScopeLife]).groups[cmp.SOURCE_LIFE]
  const noId = lifeRow(); delete noId.invocationId
  const missingId = cmp.aggregateRows([noId]).groups[cmp.SOURCE_LIFE]
  const pass = dup.duplicateRecords === 1 && dup.deterministic === true && dup.observedUsage.totals.totalTokens === 7 &&
    conflict.duplicateConflicts === 1 && conflict.deterministic === false && conflict.observedUsage.totals.totalTokens === null &&
    upper.duplicateRecords === 1 && upper.uniqueSamples === 1 &&
    noScope.dedupScopeUnknownRecords === 1 && noScope.deterministic === false && noScope.observedUsage.totals.totalTokens === null &&
    missingId.identityMissingRecords === 1 && missingId.deterministic === false
  return { pass, detail: { dup: { dup: dup.duplicateRecords, det: dup.deterministic, total: dup.observedUsage.totals.totalTokens }, conflict: { conflicts: conflict.duplicateConflicts, det: conflict.deterministic }, upper: { dup: upper.duplicateRecords, unique: upper.uniqueSamples }, noScope: { unknown: noScope.dedupScopeUnknownRecords, det: noScope.deterministic }, missingId: { missing: missingId.identityMissingRecords, det: missingId.deterministic } } }
})

check('N4', 'No deterministic numeric delta for missing identity/mismatch/conflict; invalid-only yields null totals', () => {
  const bad = lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, totalTokens: 500 } })
  const noId = lifeRow(); delete noId.invocationId
  const r1 = cmp.compareMeasurements({ rows: [noId] }, { rows: [noId, { ...noId }] }).diff.groups[cmp.SOURCE_LIFE]
  const r2 = cmp.compareMeasurements({ rows: [bad] }, { rows: [bad, lifeRow({ invocationId: ID2 })] }).diff.groups[cmp.SOURCE_LIFE]
  const conflictRows = [lifeRow(), lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, totalTokens: 10, outputTokens: 5 } })]
  const r3 = cmp.compareMeasurements({ rows: conflictRows }, { rows: conflictRows }).diff.groups[cmp.SOURCE_LIFE]
  const badSchema = lifeRow({ schemaVersion: 999 })
  const r4 = cmp.compareMeasurements({ rows: [badSchema] }, { rows: [badSchema] }).diff.groups[cmp.SOURCE_LIFE]
  const pass = r1.deterministic === false && r1.observedUsage.totals.totalTokens === null &&
    r2.deterministic === false && r2.observedUsage.totals.totalTokens === null &&
    r3.deterministic === false && r3.observedUsage.totals.totalTokens === null &&
    r4.observedUsage.totals.totalTokens === null && r4.targetTotal.value.totalTokens === null
  return { pass, detail: { noId: { det: r1.deterministic, status: r1.status, total: r1.observedUsage.totals.totalTokens }, mismatch: { det: r2.deterministic, status: r2.status, total: r2.observedUsage.totals.totalTokens }, conflict: { det: r3.deterministic, status: r3.status, total: r3.observedUsage.totals.totalTokens }, invalidOnly: { det: r4.deterministic, status: r4.status, total: r4.observedUsage.totals.totalTokens, target: r4.targetTotal.completeCoverage } } }
})

const summary = {
  target: WT,
  node: process.version,
  total: results.length,
  passed: results.filter(r => r.pass).length,
  failed: results.filter(r => !r.pass).map(r => r.id),
  results,
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ target: WT, total: summary.total, passed: summary.passed, failed: summary.failed }, null, 2))
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + ' ' + r.id + ' - ' + r.title)
process.exitCode = summary.failed.length ? 1 : 0
