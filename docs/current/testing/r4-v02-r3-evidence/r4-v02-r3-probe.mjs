// R4-V02-R3 independent privacy/diagnostics probe for T02 metering compare candidate.
// Authored by the independent verifier (not the implementer's tests).
// Usage: node r4-v02-r3-probe.mjs <candidate-worktree> [baseline-worktree] [output.json]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const CAND = path.resolve(process.argv[2])
const BASE = process.argv[3] && !process.argv[3].endsWith('.json') ? path.resolve(process.argv[3]) : null
const OUT = process.argv[4] ? path.resolve(process.argv[4]) : (process.argv[3] && process.argv[3].endsWith('.json') ? path.resolve(process.argv[3]) : null)
const NODE = process.execPath

const candCmp = await import(pathToFileURL(path.join(CAND, 'scripts/t02-metering-compare.mjs')).href)
const baseCmp = BASE ? await import(pathToFileURL(path.join(BASE, 'scripts/t02-metering-compare.mjs')).href) : null

const checks = []
function addCheck(id, title, pass, detail) {
  checks.push({ id, title, pass: Boolean(pass), detail })
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v02r3-probe-'))
const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true })

const VALID_QQ_ROW = {
  accountTag: 'aaaaaaaaaaaaaaaa', at: '2026-12-30T01:00:00.000Z', generation: 1, writer: 'aaaa1111', sample: 1,
  coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 2,
  usage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 11 },
  cost: null, costStatus: 'price-and-route-unverified',
}
const VALID_LIFE_ROW = {
  at: '2026-12-30T01:00:00.000Z', invocationId: '00000000-0000-4000-8000-0000000000a1', scene: 'interaction', trigger: 'host',
  provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 100, result: 'completed', errorKind: '',
  schemaVersion: 3, tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  usageStatus: 'reported', usageSource: 'provider', coverage: 'host-model-call', accountTag: 'aaaaaaaaaaaaaaaa',
}
const VALID_JSONL = path.join(tmp, 'valid-right.jsonl')
fs.writeFileSync(VALID_JSONL, JSON.stringify(VALID_LIFE_ROW) + '\n')

const typeNameOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
const LONG_SECRET = 'LONG_CANARY_' + 'L'.repeat(300) + '_END_CANARY'
const CASES = [
  { label: 'synthetic-token', value: 'SYNTHETIC_CANARY_D2B_9f3a7c2e', needles: ['SYNTHETIC_CANARY_D2B_9f3a7c2e'] },
  { label: 'short-id-x', value: 'x', needles: ['x'] },
  { label: 'short-id-q7', value: 'q7', needles: ['q7'] },
  { label: 'long-text', value: LONG_SECRET, needles: ['LONG_CANARY_', '_END_CANARY', 'LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL'] },
  { label: 'unicode', value: '机密令牌_巴黎_αβγ_😀_ک', needles: ['机密令牌', '巴黎', 'αβγ', '😀', 'ک'] },
  { label: 'number-large', value: 918273645, needles: ['918273645'] }, // 合成测试数字
  { label: 'number-negative', value: -7, needles: ['-7'] },
  { label: 'number-float', value: 2.5, needles: ['2.5'] },
  { label: 'number-zero', value: 0, needles: ['0'] },
  { label: 'object', value: { inner: 'OBJ_CANARY_7c1d', nested: { deep: 'OBJ_DEEP_4f' } }, needles: ['OBJ_CANARY_7c1d', 'OBJ_DEEP_4f'] },
  { label: 'array', value: ['ARR_CANARY_5a2b', 'ARR_SECOND_6c'], needles: ['ARR_CANARY_5a2b', 'ARR_SECOND_6c'] },
  { label: 'null', value: null, needles: [] },
  { label: 'boolean-true', value: true, needles: ['true'] },
  { label: 'boolean-false', value: false, needles: ['false'] },
  { label: 'newline-string', value: 'LINE1_CANARY\nLINE2_CANARY', needles: ['LINE1_CANARY', 'LINE2_CANARY'] },
  { label: 'quote-backslash', value: 'QUOTE"_CANARY\\TAIL', needles: ['QUOTE"_CANARY', 'TAIL'] },
  { label: 'empty-string', value: '', needles: [] },
  { label: 'whitespace-string', value: '   ', needles: [] },
  { label: 'proto-key', value: '__proto__', needles: ['__proto__'] },
  { label: 'constructor-key', value: 'constructor', needles: ['constructor'] },
  { label: 'tostring-key', value: 'toString', needles: ['toString'] },
  { label: 'hasown-key', value: 'hasOwnProperty', needles: ['hasOwnProperty'] },
]
function leaks(text, needles) {
  return needles.filter(n => typeof n === 'string' && n.length > 0 && text.includes(n))
}

function makeDocs(kindMode, field, value) {
  // kindMode: 'unknown-string' | 'supported-qq' | 'supported-life' | 'none'
  const base = {}
  if (kindMode === 'unknown-string') base.kind = value
  else if (kindMode === 'supported-qq') base.kind = 'qq-foreground-usage'
  else if (kindMode === 'supported-life') base.kind = 'life-invocation-journal'
  if (field === 'kind') {
    // value goes into kind; include schema only for string unknown path so version error is not triggered first
    base.schema = 1
  } else {
    base[field] = value
  }
  base.rows = []
  return JSON.stringify(base)
}

function runParse(mod, doc, sourceName = 'probe-src.json') {
  try {
    const result = mod.parseDocument(doc, { sourceName })
    return { threw: false, message: '', result }
  } catch (e) {
    return { threw: true, message: String(e && e.message !== undefined ? e.message : e), isError: e instanceof Error }
  }
}

function cli(wt, leftFile, rightFile = VALID_JSONL, extra = []) {
  const r = spawnSync(NODE, [path.join(wt, 'scripts/t02-metering-compare.mjs'), leftFile, rightFile, ...extra], { encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}

// ---------------------------------------------------------------------------
// C1: unknown string kind matrix in Error.message
// ---------------------------------------------------------------------------
{
  const rows = []
  let pass = true
  for (const c of CASES.filter(x => typeof x.value === 'string')) {
    const doc = makeDocs('unknown-string', 'kind', c.value)
    const r = runParse(candCmp, doc)
    const bad = !r.threw || !r.message.includes('不支持的计量文档 kind') || !r.message.includes('字段值不回显') ||
      !r.message.includes('类型 string') || leaks(r.message, c.needles).length > 0
    if (bad) pass = false
    rows.push({ label: c.label, threw: r.threw, leaked: leaks(r.message, c.needles), message: r.message, ok: !bad })
  }
  addCheck('C1', 'kind unknown string values: fixed category + type only, no value echo (Error.message)', pass, rows)
}

// ---------------------------------------------------------------------------
// C2: non-string kind matrix in Error.message (kind 不是字符串)
// ---------------------------------------------------------------------------
{
  const rows = []
  let pass = true
  for (const c of CASES.filter(x => typeof x.value !== 'string')) {
    const doc = makeDocs('unknown-string', 'kind', c.value)
    const r = runParse(candCmp, doc)
    const leaked = leaks(r.message, c.needles)
    const bad = !r.threw || !r.message.includes('不支持的计量文档 kind') || !r.message.includes('kind 不是字符串') || leaked.length > 0
    if (bad) pass = false
    rows.push({ label: c.label, type: typeNameOf(c.value), threw: r.threw, leaked, message: r.message, ok: !bad })
  }
  addCheck('C2', 'kind non-string values (number/object/array/null/boolean): no value echo (Error.message)', pass, rows)
}

// ---------------------------------------------------------------------------
// C3-C6: schema/version with supported kind / no kind
// ---------------------------------------------------------------------------
const versionScenarios = [
  { id: 'C3', title: 'schema with supported kind (qq/life): fixed category, field, expected, type only; no echo', modes: ['supported-qq', 'supported-life'], field: 'schema' },
  { id: 'C4', title: 'version with supported kind (qq/life): fixed category, field, expected, type only; no echo', modes: ['supported-qq', 'supported-life'], field: 'version' },
  { id: 'C5', title: 'schema without kind: fixed category, field, expected, type only; no echo', modes: ['none'], field: 'schema' },
  { id: 'C6', title: 'version without kind: fixed category, field, expected, type only; no echo', modes: ['none'], field: 'version' },
]
for (const sc of versionScenarios) {
  const rows = []
  let pass = true
  for (const mode of sc.modes) {
    for (const c of CASES) {
      const doc = makeDocs(mode, sc.field, c.value)
      const r = runParse(candCmp, doc)
      const leaked = leaks(r.message, c.needles)
      const expectedType = typeNameOf(c.value)
      const fieldOk = r.message.includes(sc.field + ' 不受支持')
      const typeOk = r.message.includes('类型 ' + expectedType)
      const baseOk = r.message.includes('不支持的计量文档版本') && r.message.includes('字段值不回显') &&
        r.message.includes('期望 1') && r.message.includes('（probe-src.json）')
      const kindOk = sc.modes.includes('supported-qq') || sc.modes.includes('supported-life')
        ? r.message.includes(mode === 'supported-qq' ? 'kind=qq-foreground-usage' : 'kind=life-invocation-journal')
        : !r.message.includes('kind=')
      const bad = !r.threw || !fieldOk || !typeOk || !baseOk || !kindOk || leaked.length > 0
      if (bad) pass = false
      rows.push({ mode, field: sc.field, label: c.label, type: expectedType, threw: r.threw, leaked, message: r.message, ok: !bad })
    }
  }
  addCheck(sc.id, sc.title, pass, rows)
}

// ---------------------------------------------------------------------------
// C7: CLI stderr matrix for untrusted values in all four field contexts
// ---------------------------------------------------------------------------
{
  const cliCases = []
  for (const c of CASES) {
    cliCases.push({ ctx: 'kind-unknown-string', field: 'kind', label: c.label, value: c.value, needles: c.needles, kind: 'unknown-string' })
  }
  for (const c of CASES) cliCases.push({ ctx: 'schema-with-kind', field: 'schema', label: c.label, value: c.value, needles: c.needles, kind: 'supported-qq' })
  for (const c of CASES) cliCases.push({ ctx: 'version-with-kind', field: 'version', label: c.label, value: c.value, needles: c.needles, kind: 'supported-life' })
  for (const c of CASES) cliCases.push({ ctx: 'schema-no-kind', field: 'schema', label: c.label, value: c.value, needles: c.needles, kind: 'none' })
  for (const c of CASES) cliCases.push({ ctx: 'version-no-kind', field: 'version', label: c.label, value: c.value, needles: c.needles, kind: 'none' })
  const rows = []
  let pass = true
  const letters = (n) => { let s = ''; n += 1; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26) } return s }
  for (let i = 0; i < cliCases.length; i++) {
    const x = cliCases[i]
    const fileName = `probe-${letters(i)}.json`
    const file = path.join(tmp, fileName)
    fs.writeFileSync(file, makeDocs(x.kind, x.field, x.value))
    const r = cli(CAND, file)
    // Fixed sourceName locator is part of the allowed diagnostic; scrub only that exact basename before leak scanning.
    const scrubbed = r.stderr.split(`（${fileName}）`).join('（<src>）')
    const leaked = leaks(scrubbed, x.needles)
    const categoryOk = x.field === 'kind' ? r.stderr.includes('不支持的计量文档 kind') : r.stderr.includes('不支持的计量文档版本')
    const bad = r.status !== 2 || r.stdout.trim() !== '' || !r.stderr.includes('计量对照失败') || !categoryOk || leaked.length > 0
    if (bad) pass = false
    if (bad || x.label === 'synthetic-token' || x.label === 'unicode') rows.push({ ctx: x.ctx, label: x.label, status: r.status, stdoutEmpty: r.stdout.trim() === '', leaked, stderr: r.stderr.trim(), ok: !bad })
  }
  addCheck('C7', `CLI stderr matrix (${cliCases.length} runs): exit 2, empty stdout, fixed category, no value echo`, pass, { totalRuns: cliCases.length, failuresOrSamples: rows })
}

// ---------------------------------------------------------------------------
// C8: fixed diagnostic capability retained (sourceName/field/expected prefixes)
// ---------------------------------------------------------------------------
{
  const samples = [
    ['不支持的计量文档 kind', runParse(candCmp, JSON.stringify({ kind: 'unknown-metering-export', schema: 1, rows: [] }), 'source-a.json')],
    ['不支持的计量文档版本', runParse(candCmp, JSON.stringify({ kind: 'qq-foreground-usage', schema: 999, rows: [] }), 'source-b.json')],
    ['不支持的计量文档版本', runParse(candCmp, JSON.stringify({ version: 2, rows: [] }), 'source-c.json')],
    ['不支持的计量文档 kind', runParse(candCmp, JSON.stringify({ kind: 42, rows: [] }), 'source-d.json')],
  ]
  const checksLocal = [
    samples[0][1].threw && samples[0][1].message.includes('不支持的计量文档 kind（source-a.json）'),
    samples[1][1].threw && samples[1][1].message.includes('不支持的计量文档版本（source-b.json）') && samples[1][1].message.includes('kind=qq-foreground-usage') && samples[1][1].message.includes('schema 不受支持') && samples[1][1].message.includes('期望 1'),
    samples[2][1].threw && samples[2][1].message.includes('不支持的计量文档版本（source-c.json）') && samples[2][1].message.includes('version 不受支持') && samples[2][1].message.includes('期望 1'),
    samples[3][1].threw && samples[3][1].message.includes('不支持的计量文档 kind（source-d.json）') && samples[3][1].message.includes('kind 不是字符串'),
    samples.every(s => s[1].isError === true),
  ]
  addCheck('C8', 'fixed error categories, sourceName locator, field name, whitelist kind and expected version retained', checksLocal.every(Boolean), { messages: samples.map(s => s[1].message) })
}

// ---------------------------------------------------------------------------
// C9: diagnostic text is independent of value (same field/type, different value => identical text)
// ---------------------------------------------------------------------------
{
  const msgFor = (doc) => runParse(candCmp, doc).message
  const kindMsgs = ['A', 'x', LONG_SECRET, '机密令牌_巴黎_😀', '__proto__', 'unknown-metering-export'].map(v => msgFor(makeDocs('unknown-string', 'kind', v)))
  const schemaMsgs = ['A', 'x', LONG_SECRET, '机密令牌_巴黎_😀', 2, 918273645, { a: 'b' }, ['c'], null].map(v => msgFor(makeDocs('supported-qq', 'schema', v))) // 合成测试数字
  // type differences legitimately change text; group by type
  const schemaByType = new Map()
  for (const [i, v] of ['A', 'x', LONG_SECRET, '机密令牌_巴黎_😀', 2, 918273645, { a: 'b' }, ['c'], null].entries()) { // 合成测试数字
    const t = typeNameOf(v)
    if (!schemaByType.has(t)) schemaByType.set(t, new Set())
    schemaByType.get(t).add(schemaMsgs[i])
  }
  const sameTypeStable = [...schemaByType.values()].every(set => set.size === 1)
  const kindStable = new Set(kindMsgs).size === 1
  addCheck('C9', 'diagnostic text depends only on fixed category/field/type, not on value length/charset', kindStable && sameTypeStable, { kindMsgs: [...new Set(kindMsgs)], schemaByType: Object.fromEntries([...schemaByType].map(([k, v]) => [k, [...v]])) })
}

// ---------------------------------------------------------------------------
// C10: legal metering documents parse identically to baseline
// ---------------------------------------------------------------------------
{
  const legalDocs = [
    ['qq-kind-schema', JSON.stringify({ kind: 'qq-foreground-usage', schema: 1, rows: [VALID_QQ_ROW] })],
    ['qq-kind-version', JSON.stringify({ kind: 'qq-foreground-usage', version: 1, rows: [VALID_QQ_ROW] })],
    ['life-kind-schema', JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [VALID_LIFE_ROW] })],
    ['life-kind-version', JSON.stringify({ kind: 'life-invocation-journal', version: 1, rows: [VALID_LIFE_ROW] })],
    ['no-kind-schema-rows', JSON.stringify({ schema: 1, rows: [VALID_LIFE_ROW] })],
    ['no-kind-version-rows', JSON.stringify({ version: 1, rows: [VALID_LIFE_ROW] })],
    ['no-kind-schema-records', JSON.stringify({ schema: 1, records: [VALID_LIFE_ROW] })],
    ['no-kind-schema-samples', JSON.stringify({ schema: 1, samples: [VALID_LIFE_ROW] })],
    ['no-kind-schema-coverage', JSON.stringify({ schema: 1, coverage: 'host-model-call' })],
    ['top-level-array', JSON.stringify([VALID_LIFE_ROW])],
    ['jsonl-lines', JSON.stringify(VALID_LIFE_ROW) + '\n' + JSON.stringify({ ...VALID_LIFE_ROW, invocationId: '00000000-0000-4000-8000-0000000000a2' }) + '\n'],
    ['bom-json', '\uFEFF' + JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [VALID_LIFE_ROW] })],
    ['retained-boundary', JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [{ x: 1 }], coverageBoundary: 'local-retained-ledger' })],
    ['retained-evidence', JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [{ x: 1 }], evidence: 'local-journal-export' })],
  ]
  const fixtureDirC = path.join(CAND, 'test/fixtures/t02-metering')
  const fixtureDirB = BASE ? path.join(BASE, 'test/fixtures/t02-metering') : null
  const fixtureFiles = ['qq-foreground-baseline.json', 'qq-foreground-candidate.json', 'life-journal-baseline.jsonl', 'life-journal-candidate.jsonl']
  for (const f of fixtureFiles) {
    if (fs.existsSync(path.join(fixtureDirC, f))) legalDocs.push(['fixture:' + f, fs.readFileSync(path.join(fixtureDirC, f), 'utf8')])
  }
  const normalize = r => r.threw ? { threw: true, message: r.message } : { threw: false, result: r.result }
  const rows = []
  let pass = true
  for (const [label, doc] of legalDocs) {
    const c = runParse(candCmp, doc)
    const b = baseCmp ? runParse(baseCmp, doc) : null
    const same = b ? JSON.stringify(normalize(c)) === JSON.stringify(normalize(b)) : true
    const ok = !c.threw && same
    if (!ok) pass = false
    rows.push({ label, candidateThrew: c.threw, rows: c.threw ? null : c.result.rows.length, unparsedLines: c.threw ? null : c.result.unparsedLines, retainedWindow: c.threw ? null : (c.result.retainedWindow || false), baselineSame: b ? same : 'baseline-not-provided', ok })
  }
  addCheck('C10', 'legal metering documents (all kinds/versions/shapes/fixtures) parse unchanged vs baseline', pass, rows)
}

// ---------------------------------------------------------------------------
// C11: normal CLI diagnostics/report output parity on valid fixture pairs
// ---------------------------------------------------------------------------
{
  const pairs = [
    ['qq-table', ['qq-foreground-baseline.json', 'qq-foreground-candidate.json']],
    ['qq-json', ['qq-foreground-baseline.json', 'qq-foreground-candidate.json', '--format', 'json']],
    ['life-table', ['life-journal-baseline.jsonl', 'life-journal-candidate.jsonl']],
    ['life-json', ['life-journal-baseline.jsonl', 'life-journal-candidate.jsonl', '--format', 'json']],
  ]
  const rows = []
  let pass = true
  for (const [label, args] of pairs) {
    const cargs = args.map(a => fs.existsSync(path.join(CAND, 'test/fixtures/t02-metering', a)) ? path.join(CAND, 'test/fixtures/t02-metering', a) : a)
    const cr = cli(CAND, cargs[0], cargs[1], cargs.slice(2))
    let same = true, br = null
    if (BASE) {
      const bargs = args.map(a => fs.existsSync(path.join(BASE, 'test/fixtures/t02-metering', a)) ? path.join(BASE, 'test/fixtures/t02-metering', a) : a)
      br = cli(BASE, bargs[0], bargs[1], bargs.slice(2))
      same = cr.status === br.status && cr.stdout === br.stdout && cr.stderr === br.stderr
    }
    const ok = cr.status === 0 && cr.stderr === '' && same
    if (!ok) pass = false
    rows.push({ label, candidateStatus: cr.status, baselineStatus: br ? br.status : 'n/a', stdoutLength: cr.stdout.length, stdoutIdentical: same, ok })
  }
  addCheck('C11', 'normal CLI comparison output on valid QQ/Life fixture pairs unchanged vs baseline', pass, rows)
}

// ---------------------------------------------------------------------------
// C12: malformed JSON/JSONL diagnostics remain fixed (no parse snippet echo)
// ---------------------------------------------------------------------------
{
  const cases = [
    ['malformed-json', '{"kind":"PARSE_CANARY_1","schema": 1, "rows": ['],
    ['malformed-array', '[{"kind":"PARSE_CANARY_2"'],
    ['malformed-jsonl', '{"kind":"PARSE_CANARY_3"\n'],
  ]
  const rows = []
  let pass = true
  for (const [label, doc] of cases) {
    const r = runParse(candCmp, doc)
    const leaked = leaks(r.message, ['PARSE_CANARY_1', 'PARSE_CANARY_2', 'PARSE_CANARY_3', 'Unexpected token', 'Unexpected end'])
    const ok = r.threw && leaked.length === 0 && (r.message.includes('内容不是合法 JSON') || r.message.includes('解析失败'))
    if (!ok) pass = false
    rows.push({ label, threw: r.threw, leaked, message: r.message, ok })
  }
  addCheck('C12', 'malformed JSON/JSONL parse diagnostics stay fixed without snippet echo', pass, rows)
}

// ---------------------------------------------------------------------------
// C13: unknown kind plus untrusted schema/version must fail at kind category without echoing any field
// ---------------------------------------------------------------------------
{
  const rows = []
  let pass = true
  for (const secret of ['KIND_SECRET_1', 'SCHEMA_SECRET_2', 'VERSION_SECRET_3']) {
    const doc = JSON.stringify({ kind: secret, schema: 'SCHEMA_SECRET_2', version: 'VERSION_SECRET_3', rows: [] })
    const r = runParse(candCmp, doc)
    const leaked = leaks(r.message, ['KIND_SECRET_1', 'SCHEMA_SECRET_2', 'VERSION_SECRET_3'])
    const ok = r.threw && r.message.includes('不支持的计量文档 kind') && leaked.length === 0
    if (!ok) pass = false
    rows.push({ secret, message: r.message, leaked, ok })
  }
  addCheck('C13', 'unknown kind with extra untrusted schema/version: fails at fixed kind category, no field echoed', pass, rows)
}

// ---------------------------------------------------------------------------
// C14: token precision, missing coverage, legacy format and unknown-cost semantics unchanged
// ---------------------------------------------------------------------------
if (baseCmp) {
  const MAX_SAFE = Number.MAX_SAFE_INTEGER // 9007199254740991
  const highPrecision = { ...VALID_LIFE_ROW, invocationId: '00000000-0000-4000-8000-0000000000b1',
    tokenUsage: { inputTokens: 4500000000000000, outputTokens: MAX_SAFE - 4500000000000000, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: MAX_SAFE } }
  const legacyRow = { at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported', coverage: 'host-model-call', admitted: true, reasoningEffort: null, accountTag: 'aaaaaaaaaaaaaaaa' }
  const unavailable = { ...VALID_LIFE_ROW, invocationId: '00000000-0000-4000-8000-0000000000b2', usageStatus: 'unavailable-before-finish', result: 'failed' }
  delete unavailable.tokenUsage
  const rows = [highPrecision, legacyRow, unavailable]
  const aggC = candCmp.aggregateRows(rows)
  const aggB = baseCmp.aggregateRows(rows)
  const gc = aggC.groups[candCmp.SOURCE_LIFE]
  const gb = aggB.groups[baseCmp.SOURCE_LIFE]
  const hpC = candCmp.aggregateRows([highPrecision]).groups[candCmp.SOURCE_LIFE]
  const hpB = baseCmp.aggregateRows([highPrecision]).groups[baseCmp.SOURCE_LIFE]
  const rc = candCmp.compareMeasurements({ rows }, { rows })
  const rb = baseCmp.compareMeasurements({ rows }, { rows })
  const jsonC = JSON.stringify(rc)
  const jsonB = JSON.stringify(rb)
  const hp = candCmp.adaptLifeRow(highPrecision)
  const legacySample = candCmp.adaptLifeRow(legacyRow).sample
  const unknownStatus = candCmp.adaptLifeRow({ ...highPrecision, usageStatus: 'mystery-status' })
  const costOk = JSON.stringify(rc.cost ?? rc.left?.cost ?? rc.diff?.cost ?? null).includes('unknown-not-estimated') || jsonC.includes('"status":"unknown-not-estimated"')
  const pass = JSON.stringify(aggC) === JSON.stringify(aggB) && jsonC === jsonB &&
    hp.sample && hp.sample.usage.totalTokens === MAX_SAFE && hp.sample.usageInconsistent !== true &&
    hpC.observedUsage.totals.totalTokens === MAX_SAFE && hpB.observedUsage.totals.totalTokens === MAX_SAFE && hpC.deterministic === true &&
    legacySample.status === 'usage-not-reported' && legacySample.legacyFormat === true &&
    unknownStatus.error === 'unknown-usage-status' &&
    gc.targetTotal.completeCoverage === false && gc.targetTotal.value.totalTokens === null &&
    jsonC.includes('"completeCoverage":false') && jsonC.includes('"unknown-not-estimated"') && jsonC.includes('"value":null')
  addCheck('C14', 'token precision (MAX_SAFE_INTEGER), missing coverage, legacy format, unknown cost semantics & full report unchanged vs baseline', pass, {
    reportIdentical: jsonC === jsonB, aggregateIdentical: JSON.stringify(aggC) === JSON.stringify(aggB),
    highPrecisionTotal: hpC.observedUsage.totals.totalTokens, baselineHighPrecisionTotal: hpB.observedUsage.totals.totalTokens,
    highPrecisionDeterministic: hpC.deterministic,
    legacyStatus: legacySample.status, legacyFlag: legacySample.legacyFormat, unknownStatusError: unknownStatus.error,
    targetComplete: gc.targetTotal.completeCoverage, targetValue: gc.targetTotal.value.totalTokens,
    costUnknownStringPresent: jsonC.includes('"unknown-not-estimated"'),
  })
} else {
  addCheck('C14', 'token precision/missing coverage/legacy/unknown cost unchanged', true, { skipped: true, reason: 'baseline worktree not provided' })
}

// ---------------------------------------------------------------------------
// B1: baseline RED confirmation (original 4 probes + broader matrix)
// ---------------------------------------------------------------------------
if (baseCmp) {
  const redProbes = [
    ['original-kind-token', JSON.stringify({ kind: 's3cr3t_value', schema: 1, rows: [] })],
    ['original-qq-schema-token', JSON.stringify({ kind: 'qq-foreground-usage', schema: 's3cr3t_value', rows: [] })],
    ['original-schema-token', JSON.stringify({ schema: 's3cr3t_value', rows: [] })],
    ['original-life-version-token', JSON.stringify({ kind: 'life-invocation-journal', version: 's3cr3t_value', rows: [] })],
  ]
  const redMatrix = [
    ['short-id', makeDocs('unknown-string', 'kind', 'x'), ['x']],
    ['long-text', makeDocs('unknown-string', 'kind', LONG_SECRET), ['LONG_CANARY_', '_END_CANARY']],
    ['unicode', makeDocs('unknown-string', 'kind', '机密令牌_巴黎_αβγ_😀_ک'), ['机密令牌', '巴黎', 'αβγ', '😀']],
    ['number', makeDocs('supported-qq', 'schema', 918273645), ['918273645']], // 合成测试数字
    ['object', makeDocs('unknown-string', 'kind', { inner: 'OBJ_CANARY_7c1d' }), ['OBJ_CANARY_7c1d']],
    ['array', makeDocs('unknown-string', 'kind', ['ARR_CANARY_5a2b']), ['ARR_CANARY_5a2b']],
    ['null', makeDocs('unknown-string', 'kind', null), []],
    ['boolean', makeDocs('unknown-string', 'kind', true), ['true']],
  ]
  const rows = []
  let originalEchoed = 0
  for (const [label, doc] of redProbes) {
    const r = runParse(baseCmp, doc)
    const echoed = r.message.includes('s3cr3t_value')
    if (echoed) originalEchoed++
    rows.push({ label, threw: r.threw, echoed, message: r.message })
  }
  const matrixRows = redMatrix.map(([label, doc, needles]) => {
    const r = runParse(baseCmp, doc)
    const leaked = leaks(r.message, needles)
    return { label, threw: r.threw, leaked, echoed: leaked.length > 0, message: r.message }
  })
  const echoCount = matrixRows.filter(x => x.echoed).length
  addCheck('B1', 'baseline PR#41 reproduces D2b echo (original 4 probes + short/number; long/unicode/object/array/null/boolean non-echo)', originalEchoed === 4 && echoCount >= 2, { originalEchoed, originalProbes: rows, matrix: matrixRows })
} else {
  addCheck('B1', 'baseline PR#41 RED confirmation', true, { skipped: true, reason: 'baseline worktree not provided' })
}

cleanup()
const summary = {
  probe: 'r4-v02-r3-probe',
  candidate: CAND,
  baseline: BASE,
  node: process.version,
  platform: process.platform,
  total: checks.length,
  passed: checks.filter(c => c.pass).length,
  failed: checks.filter(c => !c.pass).map(c => c.id),
  checks,
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ candidate: CAND, baseline: BASE, total: summary.total, passed: summary.passed, failed: summary.failed }, null, 2))
for (const c of checks) console.log((c.pass ? 'PASS' : 'FAIL') + ' ' + c.id + ' - ' + c.title)
process.exitCode = summary.failed.length ? 1 : 0

