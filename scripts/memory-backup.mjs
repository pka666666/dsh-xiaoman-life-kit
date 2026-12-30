#!/usr/bin/env node
// 小满 · 记忆文件每日备份（独立命令行入口）
//
// 核心逻辑在 life 插件模块 overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs 里，本文件只保留独立 CLI：
// 手动备份、旧的 Windows 计划任务安装/查看/卸载，以及给离线测试复用。
// 日常自动备份已集成进 life 插件本身（在「数据备份」设置里配置时间与位置），通常无需再注册 Windows 任务。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  MEMORY_BACKUP_VERSION, BACKUP_DIR_RE, isValidTime, normalizeBackupConfig, formatBackupStamp,
  runBackup, latestBackupSummary, pruneMemoryBackups, pruneStaleBackupStaging,
} from '../overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs'

export {
  MEMORY_BACKUP_VERSION, BACKUP_DIR_RE, isValidTime, normalizeBackupConfig, formatBackupStamp,
  runBackup, latestBackupSummary, pruneMemoryBackups, pruneStaleBackupStaging, releaseMemoryBackupLock,
  buildMemoryFilesBackupSources, buildLifeMemoryFilesBackupConfig, isMemoryFilesBackupDue,
  blankMemoryFilesBackupState, loadMemoryFilesBackupState, saveMemoryFilesBackupState, localDay,
  MEMORY_FILES_BACKUP_STATE_FILE,
} from '../overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs'

export const DEFAULT_TASK_NAME = 'Xiaoman-Memory-Backup'

function readConfigFile(configPath) {
  let raw
  try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')) } catch (error) {
    throw new Error('读取配置失败 ' + configPath + ': ' + (error?.message || error))
  }
  return raw
}

/** 生成计划任务调用的 wrapper 脚本内容（cmd.exe）。 */
export function buildWrapperContent({ scriptPath, configPath, logFile }) {
  const q = s => '"' + String(s).replaceAll('"', '""') + '"'
  return [
    '@echo off',
    'chcp 65001 >nul',
    `if not exist ${q(path.dirname(logFile))} mkdir ${q(path.dirname(logFile))}`,
    `${q(process.execPath)} ${q(scriptPath)} --config ${q(configPath)} >> ${q(logFile)} 2>&1`,
    '',
  ].join('\r\n')
}

function psQuote(s) { return "'" + String(s).replaceAll("'", "''") + "'" }

export function installScheduledTask({ config, configPath, scriptPath = fileURLToPath(import.meta.url), log = () => {} } = {}) {
  if (process.platform !== 'win32') throw new Error('--install-task 只支持 Windows 任务计划程序')
  const runtimeDir = path.dirname(path.resolve(configPath))
  const logDir = path.join(runtimeDir, 'logs')
  fs.mkdirSync(logDir, { recursive: true })
  const wrapperPath = path.join(runtimeDir, 'run-backup.cmd')
  const logFile = path.join(logDir, 'backup.log')
  const wrapper = buildWrapperContent({ scriptPath: path.resolve(scriptPath), configPath: path.resolve(configPath), logFile })
  fs.writeFileSync(wrapperPath, wrapper, { encoding: 'utf8' })
  const [hh, mm] = config.time.split(':').map(Number)
  const ps = [
    "$ErrorActionPreference='Stop'",
    `$action=New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c "${wrapperPath.replaceAll("'", "''")}"' -WorkingDirectory ${psQuote(runtimeDir)}`,
    `$trigger=New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.AddHours(${hh}).AddMinutes(${mm}))`,
    `$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)`,
    `$existing=Get-ScheduledTask -TaskName ${psQuote(config.taskName)} -ErrorAction SilentlyContinue`,
    `if($existing){ Unregister-ScheduledTask -TaskName ${psQuote(config.taskName)} -Confirm:$false }`,
    `Register-ScheduledTask -TaskName ${psQuote(config.taskName)} -Action $action -Trigger $trigger -Settings $settings -Description ${psQuote('小满记忆文件每日备份 -> ' + config.destination)} | Out-Null`,
    `Write-Output 'TASK-OK'`,
  ].join('\n')
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { encoding: 'utf8', windowsHide: true })
  log(result.stdout?.trim() || '')
  if (result.status !== 0 || !String(result.stdout || '').includes('TASK-OK')) throw new Error('注册计划任务失败: ' + String(result.stderr || result.stdout || result.error || '').slice(0, 500))
  return { taskName: config.taskName, wrapperPath, logFile, time: config.time, destination: config.destination }
}

export function uninstallScheduledTask({ taskName = DEFAULT_TASK_NAME } = {}) {
  if (process.platform !== 'win32') throw new Error('--uninstall-task 只支持 Windows')
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$t=Get-ScheduledTask -TaskName ${psQuote(taskName)} -ErrorAction SilentlyContinue; if($t){ Unregister-ScheduledTask -TaskName ${psQuote(taskName)} -Confirm:$false; Write-Output 'TASK-REMOVED' } else { Write-Output 'TASK-NOT-FOUND' }`], { encoding: 'utf8', windowsHide: true })
  return { ok: r.status === 0, output: String(r.stdout || r.stderr || '').trim() }
}

export function scheduledTaskStatus({ taskName = DEFAULT_TASK_NAME } = {}) {
  if (process.platform !== 'win32') return { available: false }
  const ps = `$t=Get-ScheduledTask -TaskName ${psQuote(taskName)} -ErrorAction SilentlyContinue; if($t){ $i=$t | Get-ScheduledTaskInfo; [pscustomobject]@{taskName=$t.TaskName;state=[string]$t.State;trigger=($t.Triggers | ForEach-Object { $_.StartBoundary + ' ' + [string]$_.CimClass.CimClassName }) -join '; ';nextRun=$i.NextRunTime.ToString('yyyy-MM-dd HH:mm:ss');lastRun=$i.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss');lastResult=$i.LastTaskResult} | ConvertTo-Json -Compress } else { 'null' }`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true })
  try { return JSON.parse(String(r.stdout || 'null').trim()) || { taskName, exists: false } } catch { return { taskName, exists: false, raw: String(r.stdout || r.stderr || '').slice(0, 200) } }
}

async function main() {
  const argv = process.argv.slice(2)
  const getArg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback }
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法（独立 CLI）: node scripts/memory-backup.mjs --config <file> [--install-task|--uninstall-task|--status] [--set-time HH:MM] [--set-dest <dir>] [--keep-days N]\n注意：自动备份已集成进 life 插件，在插件「数据备份」设置里配置时间与位置；本 CLI 仅用于手动备份或旧式 Windows 任务。')
    return 0
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const configPath = path.resolve(getArg('--config', process.env.XIAOMAN_MEMORY_BACKUP_CONFIG || path.join(scriptDir, 'memory-backup.config.json')))
  const log = s => { if (s !== undefined && s !== '') console.log(s) }
  let raw, config
  try { raw = readConfigFile(configPath) } catch (error) { console.error('[memory-backup] ' + (error?.message || error)); return 2 }
  try { config = normalizeBackupConfig(raw) } catch (error) { console.error('[memory-backup] ' + (error?.message || error)); return 2 }
  let dirty = false
  const setTime = getArg('--set-time'), setDest = getArg('--set-dest'), setKeep = getArg('--keep-days')
  if (setTime !== undefined) { if (!isValidTime(setTime)) { console.error('[memory-backup] --set-time 需要 HH:MM'); return 2 } raw.time = setTime.trim(); dirty = true }
  if (setDest !== undefined) { raw.destination = setDest; dirty = true }
  if (setKeep !== undefined) { raw.keepDays = Number(setKeep); dirty = true }
  if (dirty) {
    try { config = normalizeBackupConfig(raw) } catch (error) { console.error('[memory-backup] ' + (error?.message || error)); return 2 }
    fs.writeFileSync(configPath, JSON.stringify(raw, null, 2) + '\n', 'utf8')
    console.log('[memory-backup] 已更新配置: ' + configPath)
  }
  if (argv.includes('--uninstall-task')) { const r = uninstallScheduledTask({ taskName: config.taskName }); console.log('[memory-backup] 计划任务: ' + r.output); return r.ok ? 0 : 2 }
  if (argv.includes('--install-task')) {
    try { const r = installScheduledTask({ config, configPath }); console.log(`[memory-backup] 已注册每日计划任务 ${r.taskName}，每天 ${r.time} 运行；目标 ${r.destination}`); if (!argv.includes('--run-now')) return 0 }
    catch (error) { console.error('[memory-backup] ' + (error?.message || error)); return 2 }
  }
  if (argv.includes('--status')) {
    console.log(JSON.stringify({ configFile: configPath, time: config.time, destination: config.destination, keepDays: config.keepDays, taskName: config.taskName, sources: config.sources.map(s => s.as), task: scheduledTaskStatus({ taskName: config.taskName }), latest: latestBackupSummary(config) }, null, 2))
    return 0
  }
  const r = await runBackup({ config, log, dryRun: argv.includes('--dry-run') })
  if (r?.dryRun) { console.log('[memory-backup] dry-run: 将备份 ' + r.sources.length + ' 个源到 ' + r.backupDir); return 0 }
  if (!r.ok) return r.exitCode || (r.busy ? 3 : 2)
  return r.exitCode || 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code }).catch(error => { console.error('[memory-backup] 未处理异常: ' + (error?.stack || error)); process.exitCode = 2 })
}
