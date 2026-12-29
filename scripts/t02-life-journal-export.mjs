#!/usr/bin/env node
// T02/T14 采样工具：把 Life 脱敏调用日志（<accountTag>.jsonl[.old]）只读导出为
// life-invocation-journal@1 文档，供 scripts/t02-metering-compare.mjs 使用。
// 仅读取指定日志目录，不联网、不调用模型、不估算费用；不输出原始错误、正文或路径。
// 账号作用域来自文件名（16 位小写 hex tag），不落明文账号。
// 未知/损坏/空日志明确报错（退出码 2），不静默解释为零记录。
//
// 用法：
//   node scripts/t02-life-journal-export.mjs --journal-dir <.../bili-duty/model-invocations>
//        [--tag <16位hex>]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const TAG = /^[a-f0-9]{16}$/
const MAX_FILE = 2 * 1024 * 1024
const ALLOWED_KEYS = Object.freeze([
  'at', 'invocationId', 'scene', 'trigger', 'provider', 'model', 'durationMs', 'result',
  'errorKind', 'schemaVersion', 'schedulerWaitMs', 'hostPreparationMs', 'timeToFirstChunkMs',
  'providerStreamMs', 'tokenUsage', 'usageStatus', 'usageSource', 'coverage', 'purpose',
  'admitted', 'reasoningEffort',
])
const FILE_SUFFIXES = ['.jsonl', '.jsonl.old']

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function safeLogFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('日志路径不是普通文件或为符号链接')
  if (stat.size > MAX_FILE) throw Error('日志文件超过读取上限')
  return true
}

function tagsInDirectory(dir) {
  const tags = new Set()
  for (const entry of fs.readdirSync(dir)) {
    const suffix = FILE_SUFFIXES.find(item => entry.endsWith(item))
    if (!suffix) continue
    const tag = entry.slice(0, -suffix.length)
    if (TAG.test(tag)) tags.add(tag)
  }
  return [...tags].sort()
}

export function exportLifeJournal({ journalDir, tag } = {}) {
  if (typeof journalDir !== 'string' || !journalDir) throw Error('缺少 --journal-dir')
  const dirStat = fs.lstatSync(journalDir, { throwIfNoEntry: false })
  if (!dirStat) throw Error('未找到 Life 调用日志目录')
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw Error('Life 调用日志路径不是普通目录')
  let resolvedTag
  if (tag !== undefined && tag !== null && tag !== '') {
    if (typeof tag !== 'string' || !TAG.test(tag)) throw Error('--tag 必须是 16 位小写 hex')
    resolvedTag = tag
  } else {
    const tags = tagsInDirectory(journalDir)
    if (tags.length !== 1) throw Error(tags.length === 0 ? '日志目录中没有可导出的账号日志' : '日志目录含多个账号日志，请用 --tag 指定')
    resolvedTag = tags[0]
  }
  const files = FILE_SUFFIXES.map(suffix => path.join(journalDir, resolvedTag + suffix))
  const rows = []
  let filesRead = 0
  for (const file of files) {
    if (!safeLogFile(file)) continue
    filesRead += 1
    let lineNumber = 0
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      lineNumber += 1
      if (!line.trim()) continue
      let parsed
      try { parsed = JSON.parse(line) } catch { throw Error(`Life 调用日志第 ${lineNumber} 行解析失败`) }
      if (!isPlainObject(parsed)) throw Error(`Life 调用日志第 ${lineNumber} 行不是对象`)
      if (parsed.coverage !== 'host-model-call') throw Error(`Life 调用日志第 ${lineNumber} 行 coverage 不受支持`)
      if (Object.prototype.hasOwnProperty.call(parsed, 'accountTag') && parsed.accountTag !== resolvedTag) {
        throw Error(`Life 调用日志第 ${lineNumber} 行 accountTag 与文件名不一致`)
      }
      const safe = { accountTag: resolvedTag }
      for (const key of ALLOWED_KEYS) {
        if (Object.prototype.hasOwnProperty.call(parsed, key)) safe[key] = parsed[key]
      }
      rows.push(safe)
    }
  }
  if (!filesRead || rows.length === 0) throw Error('该账号日志为空或不存在，不能导出为零记录')
  return {
    kind: 'life-invocation-journal',
    schema: 1,
    evidence: 'local-journal-export',
    note: '来自 Life 脱敏调用日志的只读导出；账号作用域取自文件名 tag，仅含字段白名单；不构成完整账单，费用未知。',
    rows,
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/t02-life-journal-export.mjs --journal-dir <dir> [--tag <16hex>]')
      return 0
    }
    if (arg === '--journal-dir' || arg === '--tag') {
      if (i + 1 >= argv.length) { console.error('缺少参数值: ' + arg); return 2 }
      args[arg.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = argv[++i]
      continue
    }
    console.error('未知参数: ' + arg)
    return 2
  }
  try {
    const doc = exportLifeJournal({ journalDir: args.journalDir, tag: args.tag })
    console.log(JSON.stringify(doc))
    return 0
  } catch (error) {
    console.error('导出失败: ' + String(error?.message || error))
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
