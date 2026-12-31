#!/usr/bin/env node
// T02/T14 采样工具：把 QQ 前台有界保留账本（per-account 16-hex tag JSONL）导出为脱敏快照文档，
// 可直接交给 scripts/t02-metering-compare.mjs 做固定对照。只读、不联网、不调用模型、不估算费用。
// 用法：
//   node scripts/t02-qq-foreground-export.mjs --data-dir <dsh data 目录> --account <平台账号>
//        [--tag <16位hex标签>] [--generation <正整数>]
// 输出 JSON 不包含明文账号、会话、正文或错误文本；缺失/空账本报错而非零记录。
// 行校验复用 overlay 的 parseStoredRow 白名单契约，与 retainedRows/retainedSummary 保持同一口径；
// 布局检查与隔离/缺口元数据同样复用共享实现，导出不遗漏 quarantine 或样本窗口缺口。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readRetainedSnapshot, RETAINED_BOUNDARY } from './t02-retained-snapshot.mjs'
import {
  LEDGER_DIR, LEDGER_MAX_READ, LEDGER_TAG,
  LEDGER_QUARANTINE_MAX_FILES, LEDGER_QUARANTINE_MAX_BYTES,
  inspectLedgerLayout, collectQuarantine, parseStoredRow,
  readLedgerMetadata, computeRetainedGaps, quarantineDiagnostics, inspectLockHealth, deriveRetainedState,
} from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'

const TAG_MESSAGE = '--tag 必须是 16 位小写 hex'
const accountTagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + String(account)).digest('hex').slice(0, 16)
const rowError = (lineNumber, reason) => {
  switch (reason) {
    case 'invalid-at': return Error(`QQ 账本第 ${lineNumber} 行时间字段非法`)
    case 'invalid-duration': return Error(`QQ 账本第 ${lineNumber} 行耗时非法`)
    case 'invalid-cost':
    case 'invalid-cost-status': return Error(`QQ 账本第 ${lineNumber} 行费用状态非法`)
    case 'not-object':
    case 'account-tag-mismatch': return Error(`QQ 账本第 ${lineNumber} 行账号或结构不一致`)
    default: return Error(`QQ 账本第 ${lineNumber} 行计量结构非法`)
  }
}
const checkLedgerFile = file => {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (stat.isSymbolicLink() || !stat.isFile() || Number(stat.nlink) !== 1) throw Error('账本文件不是普通文件或为链接')
  if (Number(stat.size) > LEDGER_MAX_READ) throw Error('日志文件超过读取上限')
  return true
}

export function exportQqForegroundLedger({ dataDir, account, tag, generation } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw Error('缺少 --data-dir')
  let resolvedTag
  if (typeof tag === 'string' && tag) {
    if (!LEDGER_TAG.test(tag)) throw Error(TAG_MESSAGE)
    resolvedTag = tag
  } else if (typeof account === 'string' && account) resolvedTag = accountTagOf(account)
  else throw Error('需要 --account 或 --tag')
  if (generation !== undefined && generation !== null && !(Number.isSafeInteger(generation) && generation > 0)) throw Error('--generation 必须是正整数')

  const layout = inspectLedgerLayout(dataDir, resolvedTag)
  if (layout.state === 'missing') {
    if (layout.reason === 'ledger-dir-missing' || layout.reason === 'unconfigured') throw Error('未找到 QQ 前台保留账本目录')
    throw Error('QQ 前台保留账本目录不可读')
  }
  if (layout.state === 'unsafe') {
    if (layout.reason === 'lock-path-unsafe') throw Error('QQ 前台保留账本锁路径不安全')
    if (layout.reason === 'state-path-unsafe') throw Error('QQ 前台保留账本诊断状态路径不安全')
    throw Error('账本目录不是普通目录')
  }
  const files = [layout.previous, layout.current].filter(checkLedgerFile)
  const snapshots = readRetainedSnapshot(files, LEDGER_MAX_READ)
  const rows = []
  for (const snapshot of snapshots) {
    let lineNumber = 0
    for (const line of snapshot.split('\n')) {
      lineNumber++
      if (!line.trim()) continue
      let row
      try { row = JSON.parse(line) } catch { throw Error(`QQ 账本第 ${lineNumber} 行解析失败`) }
      const parsed = parseStoredRow(row, resolvedTag)
      if (!parsed.ok) throw rowError(lineNumber, parsed.reason)
      if (generation !== undefined && parsed.row.generation !== generation) continue
      // Only whitelist-validated fields are emitted; extra/unknown input fields are dropped.
      rows.push({ ...parsed.row, coverageBoundary: RETAINED_BOUNDARY })
    }
  }
  const diagnostics = readLedgerMetadata(dataDir, resolvedTag)
  const lockHealth = inspectLockHealth(layout)
  if (!snapshots.length || !rows.length) {
    if (lockHealth.maintenanceRequired) throw Error('该账号没有可导出的保留计量记录；锁状态需维护: ' + lockHealth.lockReason)
    throw Error('该账号没有可导出的保留计量记录')
  }
  const quarantine = collectQuarantine(layout.ledgerDir, resolvedTag)
  const gaps = computeRetainedGaps(rows, diagnostics)
  const integrity = {
    readableFiles: snapshots.length,
    damagedFiles: 0,
    damagedLines: 0,
    invalidRows: 0,
    tornTail: false,
    unsafeFiles: 0,
    quarantinedFiles: quarantine.files,
    quarantinedBytes: quarantine.bytes,
    quarantineLimitFiles: LEDGER_QUARANTINE_MAX_FILES,
    quarantineLimitBytes: LEDGER_QUARANTINE_MAX_BYTES,
    pathState: 'ok',
    lockState: lockHealth.lockState,
    lockReason: lockHealth.lockReason,
    maintenanceRequired: lockHealth.maintenanceRequired,
    metadataState: diagnostics.metaState,
    eventsState: diagnostics.eventsState,
    ...quarantineDiagnostics(quarantine, diagnostics),
  }
  const metaDamaged = diagnostics.metaState === 'damaged' || diagnostics.eventsState === 'damaged'
  const metaUnsafe = diagnostics.metaState === 'unsafe' || diagnostics.eventsState === 'unsafe'
  const state = deriveRetainedState({
    unsafe: metaUnsafe, damaged: metaDamaged, quarantined: quarantine.files > 0,
    readableFiles: snapshots.length, rowsCount: rows.length, lockHealth,
    skippedSamples: gaps.skippedSamples,
  })
  return {
    kind: 'qq-foreground-usage',
    schema: 1,
    evidence: 'local-retained-ledger',
    coverageBoundary: RETAINED_BOUNDARY,
    state,
    integrity,
    gaps,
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
