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

const LEDGER_DIR = 'qq-foreground-usage'
const MAX_FILE = 2 * 1024 * 1024
const TAG = /^[a-f0-9]{16}$/
const ALLOWED_KEYS = Object.freeze(['at', 'generation', 'writer', 'sample', 'coverage', 'status', 'outcome', 'durationMs', 'usage', 'cost', 'costStatus'])
const accountTagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + String(account)).digest('hex').slice(0, 16)

function safeFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE) throw Error('不安全的账本文件: ' + path.basename(file))
  return true
}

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
  let filesRead = 0
  for (const filename of [previous, current]) {
    if (!safeFile(filename)) continue
    filesRead += 1
    for (const line of fs.readFileSync(filename, 'utf8').split('\n')) {
      if (!line) continue
      let row
      try { row = JSON.parse(line) } catch { continue }
      if (!row || row.coverage !== 'qq-foreground-projection-delta' || row.accountTag !== resolvedTag) continue
      if (generation !== undefined && row.generation !== generation) continue
      const safe = {}
      for (const key of ALLOWED_KEYS) if (Object.prototype.hasOwnProperty.call(row, key)) safe[key] = row[key]
      rows.push(safe)
    }
  }
  if (!filesRead || !rows.length) throw Error('该账号没有可导出的保留计量记录')
  return {
    kind: 'qq-foreground-usage',
    schema: 1,
    evidence: 'local-retained-ledger',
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
