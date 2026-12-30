#!/usr/bin/env node
// T02/T14 采样工具：把 QQ 前台有界保留账本（per-account 16-hex tag JSONL）导出为脱敏快照文档，
// 可直接交给 scripts/t02-metering-compare.mjs 做固定对照。只读、不联网、不调用模型、不估算费用。
// 用法：
//   node scripts/t02-qq-foreground-export.mjs --data-dir <dsh data 目录> --account <平台账号>
//        [--tag <16位hex标签>] [--generation <正整数>]
// 输出 JSON 不包含明文账号、会话、正文或错误文本；缺失/空账本报错而非零记录。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { adaptQqRow, COUNTER_FIELDS } from './t02-metering-compare.mjs'
import { readRetainedSnapshot, RETAINED_BOUNDARY, isRecord, isCounter, pickCounters } from './t02-retained-snapshot.mjs'

const LEDGER_DIR = 'qq-foreground-usage'
const MAX_FILE = 2 * 1024 * 1024
const TAG = /^[a-f0-9]{16}$/
const ALLOWED_KEYS = Object.freeze(['at', 'generation', 'writer', 'sample', 'coverage', 'status', 'outcome', 'durationMs', 'usage', 'cost', 'costStatus'])
const accountTagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + String(account)).digest('hex').slice(0, 16)

export function exportQqForegroundLedger({ dataDir, account, tag, generation } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw Error('缺少 --data-dir')
  let resolvedTag
  if (typeof tag === 'string' && tag) {
    if (!TAG.test(tag)) throw Error('--tag 必须是 16 位小写 hex')
    resolvedTag = tag
  } else if (typeof account === 'string' && account) resolvedTag = accountTagOf(account)
  else throw Error('需要 --account 或 --tag')
  if (generation !== undefined && generation !== null && !(Number.isSafeInteger(generation) && generation > 0)) throw Error('--generation 必须是正整数')
  const dir = path.join(dataDir, LEDGER_DIR)
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (!dirStat) throw Error('未找到 QQ 前台保留账本目录')
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw Error('账本目录不是普通目录')
  const current = path.join(dir, resolvedTag + '.jsonl'), previous = current + '.old'
  const rows = []
  const snapshots = readRetainedSnapshot([previous, current], MAX_FILE)
  for (const snapshot of snapshots) {
    let lineNumber=0
    for (const line of snapshot.split('\n')) {
      lineNumber++
      if (!line.trim()) continue
      let row
      try { row = JSON.parse(line) } catch { throw Error(`QQ 账本第 ${lineNumber} 行解析失败`) }
      if (!isRecord(row) || row.accountTag !== resolvedTag) throw Error(`QQ 账本第 ${lineNumber} 行账号或结构不一致`)
      if (adaptQqRow(row).error || !Number.isSafeInteger(row.generation) || row.generation<=0 || !/^[a-f0-9]{8}$/.test(String(row.writer)) || typeof row.writer!=='string' || !isCounter(row.sample) || row.sample<=0) throw Error(`QQ 账本第 ${lineNumber} 行计量结构非法`)
      if (generation !== undefined && row.generation !== generation) continue
      const safe = {accountTag:resolvedTag,coverageBoundary:RETAINED_BOUNDARY}
      for (const key of ALLOWED_KEYS) if (Object.prototype.hasOwnProperty.call(row, key)) {
        const value=row[key]
        if(key==='usage') safe[key]=value===null?null:pickCounters(value,COUNTER_FIELDS)
        else if(key==='at') {if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw Error('QQ 账本时间字段非法');safe[key]=value}
        else if(key==='durationMs') {if(value!==null&&!isCounter(value))throw Error('QQ 账本耗时非法');safe[key]=value}
        else if(key==='costStatus') {if(value!=='price-and-route-unverified')throw Error('QQ 账本费用状态非法');safe[key]=value}
        else safe[key]=value
      }
      rows.push(safe)
    }
  }
  if (!snapshots.length || !rows.length) throw Error('该账号没有可导出的保留计量记录')
  return {
    kind: 'qq-foreground-usage',
    schema: 1,
    evidence: 'local-retained-ledger',
    coverageBoundary: RETAINED_BOUNDARY,
    note: '来自 QQ 前台有界保留账本的脱敏导出；仅含投影差值样本，不是完整账单，费用未知。',
    rows,
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/t02-qq-foreground-export.mjs --data-dir <dir> --account <账号> [--tag <16hex>] [--generation <n>]')
      return 0
    }
    if (arg === '--data-dir' || arg === '--account' || arg === '--tag' || arg === '--generation') {
      if (i + 1 >= argv.length) { console.error('缺少参数值: ' + arg); return 2 }
      args[arg.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = argv[++i]
      continue
    }
    console.error('未知参数: ' + arg)
    return 2
  }
  try {
    const generation = args.generation === undefined ? undefined : Number(args.generation)
    const doc = exportQqForegroundLedger({ dataDir: args.dataDir, account: args.account, tag: args.tag, generation })
    console.log(JSON.stringify(doc, null, 2))
    return 0
  } catch (error) {
    console.error('导出失败: ' + String(error?.message || error))
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}

