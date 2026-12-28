// 离线测试：记忆文件备份集成进 life 插件——源列表、到期判定、状态持久化、设置面板/路由接线。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mod = await import(pathToFileURL(path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'memory-files-backup.mjs')).href)
const {
  buildMemoryFilesBackupSources, buildLifeMemoryFilesBackupConfig, isMemoryFilesBackupDue,
  blankMemoryFilesBackupState, loadMemoryFilesBackupState, saveMemoryFilesBackupState, localDay, isValidTime,
} = mod
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-membak-plugin-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ } }

test('life 源列表：动态按 stateDir 生成 24 个 life/DSH 记忆源，人设文件单独附加并归到 workspace/<目录>/<文件>', () => {
  const d = dir()
  try {
    const stateDir = path.join(d, '.dsh', 'bili-duty')
    const personaFile = path.join(d, 'ws', 'xiaoman-profile', 'persona-xiaoman-full.md')
    const without = buildMemoryFilesBackupSources({ stateDir })
    assert.equal(without.length, 24)
    const labels = without.map(s => s.as)
    assert.ok(labels.includes('.dsh/bili-duty/life-memory'))
    assert.ok(labels.includes('.dsh/bili-duty/memory-policy'))
    assert.ok(labels.includes('.dsh/bili-duty/long-term-memory'))
    assert.ok(labels.includes('.dsh/bili-duty/embedding-memory-index'))
    assert.ok(labels.includes('.dsh/persona-memory'))
    assert.ok(labels.includes('.dsh/persona-memory.json'))
    assert.ok(labels.includes('.dsh/storages/dsh-persona-dafeiyu'))
    assert.ok(labels.includes('.dsh/memewiki.json'))
    const personaSrc = without.find(s => s.as === '.dsh/persona-memory')
    assert.deepEqual(personaSrc.exclude, ['backup/**'])
    assert.equal(without.some(s => /xiaoman-full\\.md$/.test(s.as)), false)
    const withPersona = buildMemoryFilesBackupSources({ stateDir, personaFile })
    assert.equal(withPersona.length, 25)
    const p = withPersona.find(s => s.as === 'workspace/xiaoman-profile/persona-xiaoman-full.md')
    assert.ok(p); assert.equal(path.resolve(p.path), path.resolve(personaFile))
  } finally { cleanup(d) }
})

test('buildLifeMemoryFilesBackupConfig：空目录报错（提示去设置填写）；合法设置生成可执行配置（含保留天数）', () => {
  const d = dir()
  try {
    const stateDir = path.join(d, '.dsh', 'bili-duty')
    const personaFile = path.join(d, 'ws', 'xiaoman-profile', 'persona-xiaoman-full.md')
    const destination = path.join(d, 'backups')
    assert.throws(() => buildLifeMemoryFilesBackupConfig({ stateDir, destination: '  ' }), /备份目录/)
    const cfg = buildLifeMemoryFilesBackupConfig({ stateDir, personaFile, time: '03:15', destination, keepDays: 30 })
    assert.equal(cfg.time, '03:15'); assert.equal(cfg.keepDays, 30); assert.equal(cfg.sources.length, 25)
    assert.equal(path.resolve(cfg.destination), path.resolve(destination))
    assert.throws(() => buildLifeMemoryFilesBackupConfig({ stateDir, destination, time: '25:99' }), /HH:MM/)
  } finally { cleanup(d) }
})

test('到期判定：当天设定时间之前不跑，到点后跑一次；同一天已尝试过不重复；次日重新到期；非法时间不跑', () => {
  const at = (h, m) => new Date(2026, 11, 28, h, m, 0)
  const blank = blankMemoryFilesBackupState()
  assert.equal(isMemoryFilesBackupDue({ now: at(3, 59), time: '04:00', state: blank }), false)
  assert.equal(isMemoryFilesBackupDue({ now: at(4, 0), time: '04:00', state: blank }), true)
  assert.equal(isMemoryFilesBackupDue({ now: at(15, 30), time: '04:00', state: blank }), true) // 错过也会在之后首次检查补跑
  assert.equal(isMemoryFilesBackupDue({ now: at(15, 30), time: '04:00', state: { lastAttemptDay: localDay(at(15, 30)) } }), false)
  assert.equal(isMemoryFilesBackupDue({ now: new Date(2026, 11, 29, 4, 0, 0), time: '04:00', state: { lastAttemptDay: '2026-12-28' } }), true)
  assert.equal(isMemoryFilesBackupDue({ now: at(23, 0), time: '23:30', state: blank }), false)
  assert.equal(isMemoryFilesBackupDue({ now: at(23, 59), time: '25:99', state: blank }), false)
  assert.equal(localDay(new Date(2026, 0, 5, 0, 0, 0)), '2026-01-05')
  assert.equal(isValidTime('00:00') && isValidTime('23:59') && !isValidTime('4:00') && !isValidTime('24:00'), true)
})

test('状态文件：首次读取得到空白状态；保存后原子落盘可回读；文件损坏/非对象回退默认状态', () => {
  const d = dir()
  try {
    const file = path.join(d, 'nested', 'state.json')
    assert.deepEqual(loadMemoryFilesBackupState(file), blankMemoryFilesBackupState())
    const next = { ...blankMemoryFilesBackupState(), lastAttemptDay: '2026-12-28', lastAttemptAt: '2026-12-28T04:00:00.000Z', lastStatus: 'ok', lastSuccessAt: '2026-12-28T04:00:01.000Z', lastBackupDir: 'D:/backups/2026-12-28_040000', lastFiles: 195, lastBytes: 9010844, lastDurationMs: 197, lastTrigger: 'timer' }
    saveMemoryFilesBackupState(file, next)
    assert.deepEqual(loadMemoryFilesBackupState(file), next)
    fs.writeFileSync(file, 'not json')
    assert.deepEqual(loadMemoryFilesBackupState(file), blankMemoryFilesBackupState())
    fs.writeFileSync(file, '[1,2]')
    assert.deepEqual(loadMemoryFilesBackupState(file), blankMemoryFilesBackupState())
  } finally { cleanup(d) }
})

test('接线：life 配置 schema/defaults/clamp、进程内定时调度、设置/状态/立即备份路由、管理中心面板控件', () => {
  const lifeIndex = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/index.js'), 'utf8')
  assert.match(lifeIndex, /import \{runBackup as runMemoryFilesBackupJob,buildLifeMemoryFilesBackupConfig,isMemoryFilesBackupDue,loadMemoryFilesBackupState,saveMemoryFilesBackupState,MEMORY_FILES_BACKUP_STATE_FILE,latestBackupSummary,isValidTime as isValidMemoryBackupTime,localDay as memoryFilesBackupLocalDay,pruneMemoryBackups\} from '\.\/lib\/memory-files-backup\.mjs'/)
  assert.match(lifeIndex, /memoryFilesBackupEnabled: z\.boolean\(\)\.default\(false\)\.extra\('volatile', true\)/)
  assert.match(lifeIndex, /memoryFilesBackupTime: z\.string\(\)\.default\('04:00'\)\.extra\('volatile', true\)/)
  assert.match(lifeIndex, /memoryFilesBackupDirectory: z\.string\(\)\.default\(''\)\.extra\('volatile', true\)/)
  assert.match(lifeIndex, /memoryFilesBackupKeepDays: z\.natural\(\)\.default\(30\)\.extra\('volatile', true\)/)
  assert.match(lifeIndex, /memoryFilesBackupEnabled: false, memoryFilesBackupTime: '04:00', memoryFilesBackupDirectory: '', memoryFilesBackupKeepDays: 30,/)
  assert.match(lifeIndex, /if \('memoryFilesBackupEnabled' in p\) p\.memoryFilesBackupEnabled = p\.memoryFilesBackupEnabled===true/)
  assert.match(lifeIndex, /if \('memoryFilesBackupKeepDays' in p\) \{ const n=Math\.floor\(Number\(p\.memoryFilesBackupKeepDays\)\); p\.memoryFilesBackupKeepDays = Number\.isFinite\(n\)&&n>=1&&n<=3650 \? n : 30 \}/)
  assert.match(lifeIndex, /keepDays:Math\.floor\(Number\(cfg\.memoryFilesBackupKeepDays\)\)\|\|30/)
  assert.match(lifeIndex, /保留天数必须是 1–3650 的整数/)
  assert.match(lifeIndex, /pruned = pruneMemoryBackups\(\{ destination: nextDir, keepDays: memoryFilesBackupView\(\)\.keepDays, now: new Date\(\), log \}\)/)
  assert.match(lifeIndex, /const runMemoryFilesBackup=async\(\{force=false,trigger='timer'\}=\{\}\)=>/)
  assert.match(lifeIndex, /const memoryFilesBackupTimer=setInterval\(\(\)=>\{void runMemoryFilesBackup\(\)\.catch\(\(\)=>\{\}\)\},30_000\)/)
  assert.match(lifeIndex, /const memoryFilesBackupStart=setTimeout\(\(\)=>\{void runMemoryFilesBackup\(\)\.catch\(\(\)=>\{\}\)\},15_000\)/)
  assert.match(lifeIndex, /path === '\/api\/bili-duty\/data-backup\/memory-files'/)
  assert.match(lifeIndex, /path === '\/api\/bili-duty\/data-backup\/memory-files\/settings'/)
  assert.match(lifeIndex, /path === '\/api\/bili-duty\/data-backup\/memory-files\/run'/)
  assert.match(lifeIndex, /await persistCfg\(patch\)/)
  assert.match(lifeIndex, /requireBackupDirectory\(rawDir, \{ create: true \}\)/)
  assert.match(lifeIndex, /'memory-files','settings','run'\]\.includes\(action\)/)

  const html = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/management-console.html'), 'utf8')
  for (const id of ['memory-files-backup-section', 'memory-files-backup-enabled', 'memory-files-backup-time', 'memory-files-backup-keep-days', 'memory-files-backup-directory', 'memory-files-backup-save', 'memory-files-backup-run', 'memory-files-backup-refresh', 'memory-files-backup-status']) {
    assert.match(html, new RegExp('id="' + id + '"'), '缺少控件 ' + id)
  }
  assert.match(html, /type="time" step="60"/)
  assert.match(html, /id="memory-files-backup-keep-days" type="number" min="1" max="3650" step="1"/)
  const js = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/management-console.js'), 'utf8')
  assert.match(js, /const loadMemoryFilesBackup=async/)
  assert.match(js, /request\("\/data-backup\/memory-files\/settings",payload\)/)
  assert.match(js, /request\("\/data-backup\/memory-files\/run",\{\}\)/)
  assert.match(js, /renderBackupFiles\(s\),loadMemoryFilesBackup\(s\)\]\)/)
  assert.match(js, /\$\("memory-files-backup-keep-days"\)\.value=data\.keepDays\|\|30/)
  assert.match(js, /keepDays:Number\(\$\("memory-files-backup-keep-days"\)\.value\)/)
  assert.match(js, /保留最近 "\+\(data\.keepDays\|\|30\)\+" 天/)
})
