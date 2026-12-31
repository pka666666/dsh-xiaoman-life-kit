// Independent R4-V02-R3 D2b probe (authored by verifier, not developer tests).
// Usage: node d2b-privacy-probe.mjs <worktree> [output.json]
// Checks untrusted kind/schema/version values never leak into Error.message or CLI stderr,
// while fixed error categories, source location and normal diagnostic details remain.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const WT = path.resolve(process.argv[2])
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : null
const NODE = process.execPath
const cmp = await import(pathToFileURL(path.join(WT, 'scripts/t02-metering-compare.mjs')).href)

const results = []
const push = (group, name, pass, detail) => results.push({ group, name, pass: Boolean(pass), detail })

const canaryAscii = 's3cr3t_value_R3'
const canaryShort = 'Ab7-x.9'
const canaryLong = 'tok_' + '0123456789abcdef'.repeat(12) // 196 chars
const canaryOver64 = 'A'.repeat(64) + 'Z' // 65 chars, old safeEcho boundary
const canaryUnder64 = 'B'.repeat(64) // 64 chars, old safeEcho would echo
const canaryPrivate = '秘密约会地点在巴黎'
const canaryUnicode = '令牌_αβγ_🎟️_مرحبا'
const canaryNumber = 1234567890123
const canaryNewline = 'line1\n"秘密约会地点在巴黎"\u001b[31mRED'
const canaryNested = 's3cr3t_nested_7788'
const canaryEmptyGuard = 'not-empty'

const values = [
  { name: 'ascii-token', value: canaryAscii, canaries: [canaryAscii] },
  { name: 'short-identifier', value: canaryShort, canaries: [canaryShort] },
  { name: 'long-text-196', value: canaryLong, canaries: [canaryLong] },
  { name: 'identifier-64-boundary', value: canaryUnder64, canaries: [canaryUnder64] },
  { name: 'identifier-65-over', value: canaryOver64, canaries: [canaryOver64] },
  { name: 'chinese-private', value: canaryPrivate, canaries: [canaryPrivate, '巴黎'] },
  { name: 'unicode-emoji', value: canaryUnicode, canaries: [canaryUnicode, '🎟️'] },
  { name: 'number', value: canaryNumber, canaries: [String(canaryNumber)] },
  { name: 'object-with-secret', value: { token: canaryNested, note: canaryPrivate }, canaries: [canaryNested, canaryPrivate] },
  { name: 'array-with-secret', value: [canaryNested, canaryNumber], canaries: [canaryNested, String(canaryNumber)] },
  { name: 'boolean-true', value: true, canaries: [] },
  { name: 'null', value: null, canaries: [] },
  { name: 'newline-quote-ansi', value: canaryNewline, canaries: ['line1', canaryPrivate, '\u001b[31m', 'RED'] },
  { name: 'empty-string', value: '', canaries: [] },
  { name: 'spaces-string', value: '   ', canaries: [] },
  { name: 'prototype-key-proto', value: '__proto__', canaries: ['__proto__'] },
  { name: 'prototype-key-constructor', value: 'constructor', canaries: ['constructor'] },
  { name: 'prototype-key-tostring', value: 'toString', canaries: ['toString'] },
]

// Each semantic validation site: doc builder, fixed category, expected diagnostic tokens.
const sites = [
  {
    id: 'unknown-kind',
    build: v => ({ kind: v, schema: 1, rows: [] }),
    category: /不支持的计量文档 kind/,
    retain: [/字段值不回显/, /类型 (string|number|object|array|boolean|null|undefined)/],
    expectSub: [],
  },
  {
    id: 'known-kind-bad-schema',
    build: v => ({ kind: 'qq-foreground-usage', schema: v, rows: [] }),
    category: /不支持的计量文档版本/,
    retain: [/kind=qq-foreground-usage/, /schema 不受支持/, /期望 1/],
    expectSub: [],
  },
  {
    id: 'known-kind-bad-version',
    build: v => ({ kind: 'life-invocation-journal', version: v, rows: [] }),
    category: /不支持的计量文档版本/,
    retain: [/kind=life-invocation-journal/, /version 不受支持/, /期望 1/],
    expectSub: [],
  },
  {
    id: 'no-kind-bad-schema',
    build: v => ({ schema: v, rows: [] }),
    category: /不支持的计量文档版本/,
    retain: [/schema 不受支持/, /期望 1/],
    expectSub: [],
  },
  {
    id: 'no-kind-bad-version',
    build: v => ({ version: v, rows: [] }),
    category: /不支持的计量文档版本/,
    retain: [/version 不受支持/, /期望 1/],
    expectSub: [],
  },
]

const directDetails = []
let directLeaks = 0
let directMissing = 0
let directCrashes = 0
const messagesByKey = new Map()

for (const site of sites) {
  for (const [vi, item] of values.entries()) {
    const sourceName = `probe-${site.id}.json`
    const doc = site.build(item.value)
    const text = JSON.stringify(doc)
    let thrown = null
    try {
      cmp.parseDocument(text, { sourceName })
    } catch (error) {
      thrown = error
    }
    const isError = thrown instanceof Error
    const msg = thrown ? String(thrown?.message ?? thrown) : ''
    const canaries = [...item.canaries]
    // For object/array, JSON.stringify representation also must not appear.
    if (item.value && typeof item.value === 'object') {
      canaries.push(JSON.stringify(item.value))
    }
    const leaked = canaries.filter(token => token !== '' && msg.includes(token))
    const categoryOk = site.category.test(msg)
    const isStringValue = typeof item.value === 'string'
    const safeTypeName = item.value === null ? 'null' : Array.isArray(item.value) ? 'array' : typeof item.value
    const retainOk = site.id === 'unknown-kind' && !isStringValue
      ? msg.includes('kind 不是字符串') && msg.includes(sourceName)
      : site.retain.every(r => r.test(msg)) && msg.includes('字段值不回显') && msg.includes('类型 ' + safeTypeName) && msg.includes(sourceName)
    const noNativeSyntax = !/Unexpected token|JSON at position|SyntaxError/.test(msg)
    const fixedPlaceholder = msg.includes('字段值不回显')
    if (leaked.length) directLeaks++
    if (!categoryOk || !retainOk) directMissing++
    if (!isError || !categoryOk) directCrashes++
    const key = site.id + '|' + (item.value === null ? 'null' : Array.isArray(item.value) ? 'array' : typeof item.value)
    const prev = messagesByKey.get(key)
    if (prev === undefined) messagesByKey.set(key, msg)
    const identical = prev === undefined || prev === msg
    directDetails.push({
      site: site.id, valueName: item.name, sourceName,
      isError, categoryOk, retainOk, noNativeSyntax, fixedPlaceholder,
      leaked, identicalMessageForType: identical, message: msg,
    })
  }
}

push('direct', 'no untrusted kind/schema/version value echoed in Error.message across all sites/value types', directLeaks === 0, {
  cases: directDetails.length, leakCases: directLeaks,
  leaking: directDetails.filter(x => x.leaked.length).map(x => ({ site: x.site, valueName: x.valueName, leakedCount: x.leaked.length, message: x.message })),
})
push('direct', 'fixed error categories, source location and safe type diagnostics retained', directMissing === 0 && directCrashes === 0, {
  missingOrUncategorized: directDetails.filter(x => !x.categoryOk || !x.retainOk).length,
  nonErrorOrWrongCategory: directCrashes,
})
push('direct', 'diagnostic text depends only on field+JS type, not value length/charset/content', directDetails.every(x => x.identicalMessageForType), {
  keys: [...messagesByKey.keys()].length,
})

// Explicit equivalence pairs: same field+type must yield byte-identical messages.
const fieldForValue = v => ({ kind: v, schema: 1, rows: [] })
const eqPairs = [
  [canaryAscii, canaryShort],
  [canaryAscii, canaryLong],
  [canaryAscii, canaryPrivate],
  [canaryAscii, 'a'],
  [canaryUnder64, canaryOver64],
  [canaryAscii, '__proto__'],
]
const msgOf = (build, v) => {
  try { cmp.parseDocument(JSON.stringify(build(v)), { sourceName: 'eq.json' }) } catch (e) { return String(e.message) }
  return null
}
const equivalence = eqPairs.map(([a, b]) => ({ a: String(a).slice(0, 20), b: String(b).slice(0, 20), equal: msgOf(fieldForValue, a) === msgOf(fieldForValue, b) && msgOf(fieldForValue, a) !== null }))
const numberEq = msgOf(v => ({ kind: 'qq-foreground-usage', schema: v, rows: [] }), canaryNumber) === msgOf(v => ({ kind: 'qq-foreground-usage', schema: v, rows: [] }), 1234567890124)
equivalence.push({ a: 'number-1234567890123', b: 'number-1234567890124', equal: numberEq })
const boolEq = msgOf(v => ({ version: v, rows: [] }), true) === msgOf(v => ({ version: v, rows: [] }), false)
equivalence.push({ a: 'boolean-true', b: 'boolean-false', equal: boolEq })
push('direct', 'equivalence: values of same JS type at same field produce identical diagnostics', equivalence.every(x => x.equal), { equivalence })

// Additional diagnostic preservation checks: missing schema/version and non-string kind.
const missingSchemaMsg = (() => { try { cmp.parseDocument(JSON.stringify({ kind: 'qq-foreground-usage', rows: [] }), { sourceName: 'missing.json' }) } catch (e) { return String(e.message) } return '' })()
push('direct', 'missing schema/version retains known kind, expected version and fixed category', /不支持的计量文档版本/.test(missingSchemaMsg) && /缺少 schema\/version/.test(missingSchemaMsg) && /期望 1/.test(missingSchemaMsg) && missingSchemaMsg.includes('missing.json'), { message: missingSchemaMsg })
const nonStringKinds = [123, true, null, { token: canaryNested }, [canaryNested], canaryNumber]
const nonStringDetails = nonStringKinds.map(v => {
  let msg = ''
  try { cmp.parseDocument(JSON.stringify({ kind: v, schema: 1, rows: [] }), { sourceName: 'nonstring.json' }) } catch (e) { msg = String(e.message) }
  return { type: Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v, category: /不支持的计量文档 kind/.test(msg), noEcho: !msg.includes(canaryNested) && !msg.includes(String(canaryNumber)) && msg.includes('kind 不是字符串'), message: msg }
})
push('direct', 'non-string kind retains fixed category without echoing value', nonStringDetails.every(x => x.category && x.noEcho), { details: nonStringDetails })

// Valid documents must still parse normally (no regression of legal inputs).
const validLifeRow = {
  accountTag: 'aaaaaaaaaaaaaaaa', at: '2026-12-30T01:00:00.000Z',
  invocationId: '00000000-0000-4000-8000-000000000001', coverage: 'host-model-call',
  result: 'completed', schemaVersion: 3, usageStatus: 'reported',
  tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
}
const validDocs = [
  ['life-json', JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [validLifeRow] }), 1],
  ['qq-json', JSON.stringify({ kind: 'qq-foreground-usage', schema: 1, rows: [] }), 0],
  ['life-version-field', JSON.stringify({ kind: 'life-invocation-journal', version: 1, rows: [validLifeRow] }), 1],
  ['no-kind-schema-1', JSON.stringify({ schema: 1, rows: [validLifeRow] }), 1],
  ['no-kind-version-1', JSON.stringify({ version: 1, records: [validLifeRow] }), 1],
  ['json-array', JSON.stringify([validLifeRow]), 1],
  ['jsonl', JSON.stringify(validLifeRow) + '\n' + JSON.stringify(validLifeRow), 2],
  ['samples-array', JSON.stringify({ samples: [validLifeRow] }), 1],
  ['coverage-single', JSON.stringify({ coverage: 'host-model-call' }), 1],
  ['bom-json', '\uFEFF' + JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [validLifeRow] }), 1],
]
const validDetails = validDocs.map(([name, text, expectedRows]) => {
  try {
    const parsed = cmp.parseDocument(text, { sourceName: name })
    return { name, ok: parsed.rows.length === expectedRows, rows: parsed.rows.length, expectedRows }
  } catch (e) {
    return { name, ok: false, error: String(e.message) }
  }
})
push('valid', 'legal metering documents still parse (JSON/JSONL/version variants)', validDetails.every(x => x.ok), { details: validDetails })

// CLI end-to-end: every semantic error case -> exit 2, empty stdout, stderr fixed category, no canary.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3-d2b-cli-'))
const goodFile = path.join(dir, 'good.json')
fs.writeFileSync(goodFile, JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [validLifeRow] }))
const cliDetails = []
let cliLeaks = 0
let cliBadStatus = 0
try {
  let idx = 0
  for (const site of sites) {
    for (const item of values) {
      idx++
      const file = path.join(dir, `cli-${site.id}.json`)
      fs.writeFileSync(file, JSON.stringify(site.build(item.value)))
      const run = spawnSync(NODE, [path.join(WT, 'scripts/t02-metering-compare.mjs'), file, goodFile], { encoding: 'utf8' })
      const canaries = [...item.canaries]
      if (item.value && typeof item.value === 'object') canaries.push(JSON.stringify(item.value))
      const allOut = String(run.stdout || '') + '\n' + String(run.stderr || '')
      const leaked = canaries.filter(token => token !== '' && allOut.includes(token))
      const categoryOk = site.category.test(String(run.stderr || ''))
      const statusOk = run.status === 2 && String(run.stdout || '') === ''
      const includesBasename = String(run.stderr || '').includes(path.basename(file))
      if (leaked.length) cliLeaks++
      if (!statusOk || !categoryOk || !includesBasename) cliBadStatus++
      if (leaked.length || !statusOk || !categoryOk || !includesBasename || idx <= 12) {
        cliDetails.push({ site: site.id, valueName: item.name, status: run.status, stdoutEmpty: String(run.stdout || '') === '', categoryOk, includesBasename, leakedCount: leaked.length, stderr: String(run.stderr || '').trim().slice(0, 400) })
      }
    }
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
push('cli', 'CLI stderr/stdout never echo untrusted values; exit 2, empty stdout, category+source retained', cliLeaks === 0 && cliBadStatus === 0, {
  cases: sites.length * values.length, cliLeaks, cliBadStatus, sampledDetails: cliDetails.slice(0, 25),
})

const failed = results.filter(r => !r.pass)
const summary = {
  target: WT,
  node: process.version,
  platform: process.platform,
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.map(r => r.group + ':' + r.name),
  directLeaks,
  cliLeaks,
  results,
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ target: WT, total: summary.total, passed: summary.passed, failed: summary.failed, directLeaks, cliLeaks }, null, 2))
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + ' [' + r.group + '] ' + r.name)
process.exitCode = failed.length ? 1 : 0
