#!/usr/bin/env node
// 小满 · 基础设施与故障恢复隔离验证探针（基线/修复对照、S15/S16 演练准备）
//
// 证据等级：真实本机文件系统 + 真实 pinned 发行补丁链 + 真实 life 模块；
// 全部在临时目录执行，不触碰生产 profile、记忆、账号、QQ/B站或共用 Host。
// 不把离线/隔离结果写成生产实机通过。
//
// 用法：node scripts/verify-recovery.mjs [--stage <verified-stage-root>] [--upstream <dir>]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const self = fileURLToPath(import.meta.url)
const argv = process.argv.slice(2)
const getArg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback }
const stageArg = getArg('--stage', '')
const upstreamArg = getArg('--upstream', '')

// Without --stage, build a verified isolated DSH staging via prepare_stage.py and re-enter.
if (!stageArg) {
  const upstream = upstreamArg || path.join(path.dirname(repo), 'upstream')
  const py = [
    'import os, subprocess, sys',
    'sys.path.insert(0, sys.argv[1])',
    'from scripts.staging.prepare_stage import prepare_stage',
    'with prepare_stage() as stage:',
    '    sys.exit(subprocess.run([sys.argv[2], sys.argv[3], "--stage", str(stage)]).returncode)',
  ].join('\n')
  const r = spawnSync('python', ['-c', py, repo, process.execPath, self], {
    cwd: repo, stdio: 'inherit', env: { ...process.env, XIAOMAN_UPSTREAM: upstream },
  })
  process.exitCode = r.status ?? 1
} else {
  await main(stageArg)
}

async function main(stage) {
  const load = rel => import(pathToFileURL(path.join(repo, 'overlay/dsh-dafeiyu-life/lib', rel)).href)
  const backup = await load('memory-files-backup.mjs')
  const durable = await load('qq-durable-store.mjs')
  const agreement = await load('life-agreement-kernel.mjs')
  const precedence = await load('config-precedence.mjs')
  const lifeLib = path.join(stage, 'profiles/acceptance/node_modules/dsh-dafeiyu-life/lib')
  const dataBackup = await import(pathToFileURL(path.join(lifeLib, 'data-backup.mjs')).href)

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-recovery-'))
  let passed = 0
  const failures = []
  const check = (name, fn) => {
    try {
      fn()
      passed++
      console.log(`[recovery] PASS ${name}`)
    } catch (error) {
      failures.push(`${name}: ${error?.message || error}`)
      console.error(`[recovery] FAIL ${name}: ${error?.stack || error}`)
    }
  }
  const checkAsync = async (name, fn) => {
    try {
      await fn()
      passed++
      console.log(`[recovery] PASS ${name}`)
    } catch (error) {
      failures.push(`${name}: ${error?.message || error}`)
      console.error(`[recovery] FAIL ${name}: ${error?.stack || error}`)
    }
  }
  const sub = name => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return d }
  const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
  const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
  const verifyManifest = backupDir => {
    const m = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'))
    assert(m.format === 'xiaoman-memory-backup' && m.status === 'ok', 'invalid manifest status')
    for (const row of m.files) {
      const p = path.join(backupDir, ...row.path.split('/'))
      assert(fs.existsSync(p), 'missing backed up file ' + row.path)
      assert(sha(p) === row.sha256, 'sha256 mismatch ' + row.path)
      assert(fs.statSync(p).size === row.bytes, 'byte mismatch ' + row.path)
    }
    return m
  }

  try {
    // ---- 1. 同秒备份冲突：命名、原子提交、并发锁、陈旧目录与错误恢复 ----
    const src = sub('src')
    fs.writeFileSync(path.join(src, 'life.json'), JSON.stringify({ mood: 'calm' }))
    fs.writeFileSync(path.join(src, 'nested.txt'), 'memory-detail')

    await checkAsync('同秒连续 11 次备份不覆盖，最新摘要指向最后一个后缀', async () => {
      const dest = sub('same-second')
      const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
      const now = new Date(2026, 11, 28, 4, 0, 5)
      const stamp = backup.formatBackupStamp(now)
      const dirs = []
      for (let i = 1; i <= 11; i++) {
        const r = await backup.runBackup({ config, now })
        assert(r.ok === true, 'run #' + i + ' failed: ' + JSON.stringify(r))
        assert(path.basename(r.backupDir) === (i === 1 ? stamp : `${stamp}-${i}`), 'unexpected name ' + path.basename(r.backupDir))
        verifyManifest(r.backupDir)
        dirs.push(r.backupDir)
      }
      assert(fs.readdirSync(dest).filter(x => backup.BACKUP_DIR_RE.test(x)).length === 11, 'expected 11 date dirs')
      const latest = backup.latestBackupSummary({ destination: dest })
      assert(latest?.name === `${stamp}-11`, 'latestBackupSummary returned ' + latest?.name)
      assert(fs.existsSync(path.join(dest, '.memory-backup.lock')) === false, 'lock not released')
    })

    await checkAsync('真实多进程并发备份互斥，仅一方成功且无半成品目录', async () => {
      const dest = sub('concurrent')
      const syncDir = sub('concurrent-sync')
      // 足够大的载荷让胜出方在锁内停留可观测时间，配合启动栅栏确保三方真正同时竞争。
      const concSrc = sub('concurrent-src')
      fs.writeFileSync(path.join(concSrc, 'payload.bin'), crypto.randomBytes(16 * 1024 * 1024))
      const cfgPath = path.join(syncDir, 'config.json')
      fs.writeFileSync(cfgPath, JSON.stringify({
        time: '04:00', destination: dest, sources: [{ path: concSrc, as: '.dsh/bili-duty/life-memory' }],
      }))
      const cli = path.join(repo, 'scripts/memory-backup.mjs')
      const barrier = path.join(syncDir, 'barrier.go')
      const ready = id => path.join(syncDir, `ready-${id}`)
      // 预加载模块并等待同一栅栏释放后再抢锁，避免“前一方已完成才启动下一方”的假并发。
      const workerPath = path.join(syncDir, 'concurrent-worker.mjs')
      fs.writeFileSync(workerPath, [
        "import fs from 'node:fs'",
        "import { pathToFileURL } from 'node:url'",
        "const [cli, cfg, readyFile, barrierFile] = process.argv.slice(2)",
        "const backup = await import(pathToFileURL(cli).href)",
        "fs.writeFileSync(readyFile, String(process.pid))",
        "const deadline = Date.now() + 15000",
        "while (!fs.existsSync(barrierFile)) { if (Date.now() > deadline) process.exit(2); await new Promise(r => setTimeout(r, 5)) }",
        "const config = backup.normalizeBackupConfig(JSON.parse(fs.readFileSync(cfg, 'utf8')))",
        "const r = await backup.runBackup({ config, log: s => { if (s) console.log(s) } })",
        "if (!r.ok) process.exit(r.exitCode || (r.busy ? 3 : 2))",
        "process.exit(r.exitCode || 0)",
      ].join('\n'))
      const runWorker = id => new Promise(resolve => {
        const p = spawn(process.execPath, [workerPath, cli, cfgPath, ready(id), barrier], { cwd: repo, stdio: 'pipe' })
        let stdout = '', stderr = ''
        p.stdout.on('data', d => { stdout += d })
        p.stderr.on('data', d => { stderr += d })
        p.on('close', code => resolve({ id, status: code, stdout, stderr }))
      })
      const procsPromise = Promise.all([runWorker('a'), runWorker('b'), runWorker('c')])
      const readyDeadline = Date.now() + 15000
      while (!['a', 'b', 'c'].every(id => fs.existsSync(ready(id)))) {
        if (Date.now() > readyDeadline) throw new Error('concurrent workers did not reach start barrier')
        await new Promise(r => setTimeout(r, 5))
      }
      fs.writeFileSync(barrier, 'go')
      const procs = await procsPromise
      const ok = procs.filter(p => p.status === 0).length
      const busy = procs.filter(p => p.status === 3).length
      assert(ok === 1 && busy === 2, 'expected 1 success + 2 busy, got ' + procs.map(p => `${p.status}:${(p.stderr || p.stdout).trim().slice(0, 120)}`).join(' | '))
      const dateDirs = fs.readdirSync(dest, { withFileTypes: true }).filter(e => e.isDirectory() && backup.BACKUP_DIR_RE.test(e.name))
      assert(dateDirs.length === 1, 'expected exactly one backup dir, got ' + dateDirs.length)
      verifyManifest(path.join(dest, dateDirs[0].name))
      assert(fs.existsSync(path.join(dest, '.memory-backup.lock')) === false, 'lock not released')
      assert(fs.readdirSync(dest).every(n => !n.startsWith('.staging-')), 'staging left behind')
    })

    await checkAsync('上次异常残留 .staging-* 不污染新备份，完成后清理干净', async () => {
      const dest = sub('stale-staging')
      const now = new Date(2026, 11, 28, 5, 0, 0)
      const stamp = backup.formatBackupStamp(now)
      const stale = path.join(dest, `.staging-${stamp}-${process.pid}`)
      fs.mkdirSync(path.join(stale, 'files', '.dsh', 'bili-duty', 'life-memory'), { recursive: true })
      fs.writeFileSync(path.join(stale, 'files', '.dsh', 'bili-duty', 'life-memory', 'ghost.json'), '{"stale":true}')
      fs.writeFileSync(path.join(stale, 'MANIFEST-SHOULD-NOT-COMMIT'), 'junk')
      // 模拟数小时前崩溃遗留的暂存目录（超过 6 小时才回收，避免误删活跃备份）
      const old = new Date(Date.now() - 7 * 3600 * 1000)
      fs.utimesSync(stale, old, old)
      const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
      const r = await backup.runBackup({ config, now })
      assert(r.ok === true, 'backup failed: ' + JSON.stringify(r))
      const m = verifyManifest(r.backupDir)
      assert(m.totals.files === 2, 'unexpected file count ' + m.totals.files)
      assert(fs.existsSync(path.join(r.backupDir, 'files/.dsh/bili-duty/life-memory/ghost.json')) === false, 'stale staging file committed')
      assert(r.cleanedStaging?.includes(path.basename(stale)), 'stale staging not pruned: ' + JSON.stringify(r.cleanedStaging))
      assert(fs.existsSync(stale) === false, 'stale staging dir left behind')
      assert(fs.readdirSync(dest).every(n => !n.startsWith('.staging-')), 'active staging dir left behind')
    })

    await checkAsync('空源/失败路径不提交正式目录，锁与临时目录均释放；陈旧锁可回收', async () => {
      const dest = sub('error-recovery')
      const empty = sub('empty-src')
      const config = { time: '04:00', destination: dest, sources: [{ path: empty, as: 'empty' }] }
      const r1 = await backup.runBackup({ config })
      assert(r1.ok === false && r1.reason === 'no-files-backed-up', 'expected no-files-backed-up: ' + JSON.stringify(r1))
      assert(fs.readdirSync(dest).every(n => !n.startsWith('.staging-') && n !== '.memory-backup.lock'), 'leftover after failure')
      // 活跃锁 -> busy，不删除他人锁
      const lock = path.join(dest, '.memory-backup.lock')
      fs.writeFileSync(lock, JSON.stringify({ pid: 1 }))
      const r2 = await backup.runBackup({ config: { ...config, sources: [{ path: src, as: 'ok' }] } })
      assert(r2.ok === false && r2.busy === true, 'expected busy: ' + JSON.stringify(r2))
      assert(fs.existsSync(lock), 'removed someone else lock')
      // 超过 6 小时的陈旧锁 -> 自动回收
      const old = new Date(Date.now() - 7 * 3600 * 1000)
      fs.utimesSync(lock, old, old)
      const r3 = await backup.runBackup({ config: { ...config, sources: [{ path: src, as: 'ok' }] } })
      assert(r3.ok === true, 'stale lock recovery failed: ' + JSON.stringify(r3))
      verifyManifest(r3.backupDir)
      assert(fs.existsSync(lock) === false, 'lock not released after stale recovery')
    })

    await checkAsync('锁 token 写入失败后回收本次创建的锁，重试成功且不删除继任锁', async () => {
      const dest = sub('lock-token-write-failure')
      const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
      const lock = path.join(dest, '.memory-backup.lock')
      const originalWriteSync = fs.writeSync
      let injected = false
      let r1, r2
      try {
        fs.writeSync = (...args) => {
          if (!injected) {
            injected = true
            throw Object.assign(new Error('injected lock token write failure'), { code: 'EIO' })
          }
          return originalWriteSync(...args)
        }
        r1 = await backup.runBackup({ config })
        fs.writeSync = originalWriteSync
        r2 = await backup.runBackup({ config })
      } finally { fs.writeSync = originalWriteSync }
      assert(r1.ok === false && r1.phase === 'lock' && r1.errorCode === 'EIO', 'unexpected first result: ' + JSON.stringify(r1))
      assert(r2.ok === true, 'retry after lock-token write failure failed: ' + JSON.stringify(r2))
      assert(fs.existsSync(lock) === false, 'lock not released after token write failure')
      // Failure cleanup must not delete a successor owner's valid lock.
      const dest2 = sub('lock-token-failure-successor')
      const config2 = { time: '04:00', destination: dest2, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
      const lock2 = path.join(dest2, '.memory-backup.lock')
      let replaced = false
      try {
        fs.writeSync = (fd, data, ...rest) => {
          if (!replaced) {
            replaced = true
            fs.writeFileSync(lock2, JSON.stringify({ pid: 999999, token: 'successor-token' }))
            throw Object.assign(new Error('injected lock token write failure after replacement'), { code: 'EIO' })
          }
          return originalWriteSync(fd, data, ...rest)
        }
        const r3 = await backup.runBackup({ config: config2 })
        assert(r3.ok === false && r3.phase === 'lock' && r3.errorCode === 'EIO', 'unexpected successor case result: ' + JSON.stringify(r3))
      } finally { fs.writeSync = originalWriteSync }
      assert(fs.existsSync(lock2) && JSON.parse(fs.readFileSync(lock2, 'utf8')).token === 'successor-token', 'successor lock deleted by failed old call')
    })

    // ---- 2. 旧数据恢复不得重新引入已删除内容（真实 life 恢复模块） ----
    await checkAsync('旧备份恢复与冷回退均重放当前删除决定与深层遗忘墓碑', async () => {
      const dataDir = sub('life-data')
      fs.mkdirSync(path.join(dataDir, 'long-term-memory'), { recursive: true })
      fs.mkdirSync(path.join(dataDir, 'life-memory', 'details', 'v1'), { recursive: true })
      fs.mkdirSync(path.join(dataDir, 'detail-protection'), { recursive: true })
      fs.writeFileSync(path.join(dataDir, 'life-memory', 'episodic.json'), JSON.stringify({
        version: 1, episodes: [], archiveKeys: ['e-aaaaaaaaaaaaaaaaaa'], updatedAt: 1,
      }, null, 2) + '\n')
      const memoryRow = id => ({ id, text: '隔离测试用长期记忆条目 ' + id, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [] })
      const oldIdentity = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [memoryRow('mem-deleted-1'), memoryRow('mem-keep-1')], traces: [], deleted: [], migration: { legacySessionFiles: [] } }
      const identityPath = path.join(dataDir, 'long-term-memory', 'dafeiyu.json')
      fs.writeFileSync(identityPath, JSON.stringify(oldIdentity, null, 2) + '\n')
      fs.writeFileSync(path.join(dataDir, 'detail-protection', 'revocations-v1.json'), JSON.stringify({ version: 1, ids: [] }) + '\n')
      const oldBundle = dataBackup.createLifeMemoryBackup(dataDir)
      assert(oldBundle.files['long-term-memory/dafeiyu.json'], 'old bundle missing identity memory')

      // 当前状态：用户已删除 mem-deleted-1，且深层详情 e-aaaaaaaaaaaaaaaaaa 已撤销。
      const currentIdentity = {
        ...oldIdentity,
        memories: [memoryRow('mem-keep-1')],
        deleted: [memoryRow('mem-deleted-1')],
      }
      fs.writeFileSync(identityPath, JSON.stringify(currentIdentity, null, 2) + '\n')
      fs.writeFileSync(path.join(dataDir, 'detail-protection', 'revocations-v1.json'), JSON.stringify({ version: 1, ids: ['e-aaaaaaaaaaaaaaaaaa'] }) + '\n')

      const digest = s => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex')
      const wrap = (files, hashes) => ({
        format: dataBackup.FORMAT, schema: dataBackup.SCHEMA,
        files, config: {}, sqlite: {},
        manifest: {
          algorithm: 'sha256',
          files: hashes || Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])),
          config: digest({}), sqlite: digest({}),
        },
      })
      // 普通恢复：深层遗忘墓碑合并（detail-protection/revocations-v1.json）不得被旧备份清空。
      dataBackup.restoreBackupFiles(dataDir, wrap({
        'detail-protection/revocations-v1.json': oldBundle.files['detail-protection/revocations-v1.json'],
      }))
      let ledger = JSON.parse(fs.readFileSync(path.join(dataDir, 'detail-protection', 'revocations-v1.json'), 'utf8'))
      assert(ledger.ids.includes('e-aaaaaaaaaaaaaaaaaa'), 'revocation lost by ordinary restore')

      // 普通人生记忆恢复入口也必须重放当前身份记忆删除账本；只验证撤销账本不足以证明删除不复活。
      dataBackup.restoreLifeMemoryBackup(dataDir, oldBundle)
      const ordinaryIdentity = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
      assert(ordinaryIdentity.memories.some(m => m.id === 'mem-deleted-1') === false, 'deleted identity memory resurrected by ordinary restoreLifeMemoryBackup')
      assert(ordinaryIdentity.deleted.some(m => m.id === 'mem-deleted-1'), 'ordinary restore lost current deletion tombstone')
      assert(ordinaryIdentity.memories.some(m => m.id === 'mem-keep-1'), 'ordinary restore lost kept memory')

      // 冷回退（生产记忆回退路径）：protectMemoryRollbackFiles 把当前删除决定合入旧快照后再落盘。
      const protectedFiles = dataBackup.protectMemoryRollbackFiles(dataDir, { ...oldBundle.files })
      const protectedIdentity = JSON.parse(protectedFiles['long-term-memory/dafeiyu.json'])
      assert(protectedIdentity.memories.some(m => m.id === 'mem-keep-1'), 'kept memory lost')
      assert(protectedIdentity.memories.some(m => m.id === 'mem-deleted-1') === false, 'deleted memory resurrected by cold rollback')
      assert(protectedIdentity.deleted.some(m => m.id === 'mem-deleted-1'), 'cold rollback lost deletion ledger')
      const protectedLedger = JSON.parse(protectedFiles['detail-protection/revocations-v1.json'])
      assert(protectedLedger.ids.includes('e-aaaaaaaaaaaaaaaaaa'), 'cold rollback lost revocation')
      dataBackup.restoreBackupFiles(dataDir, wrap(protectedFiles))
      let restoredIdentity = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
      assert(restoredIdentity.memories.some(m => m.id === 'mem-deleted-1') === false, 'deleted memory resurrected on disk')
      assert(restoredIdentity.deleted.some(m => m.id === 'mem-deleted-1'), 'deletion record lost on disk')
    })

    await checkAsync('同文不同 ID 的未删除身份记忆在普通恢复、冷回退和公开 facade 恢复后保留', async () => {
      const digest = s => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex')
      const wrap = files => ({
        format: dataBackup.FORMAT, schema: dataBackup.SCHEMA, files, config: {}, sqlite: {},
        manifest: {
          algorithm: 'sha256',
          files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])),
          config: digest({}), sqlite: digest({}),
        },
      })
      const row = (id, text) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [] })
      const identity = (memories, deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] } })
      const seed = name => {
        const dataDir = sub(name)
        fs.mkdirSync(path.join(dataDir, 'life-memory'), { recursive: true })
        fs.writeFileSync(path.join(dataDir, 'life-memory', 'episodic.json'), JSON.stringify({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }) + '\n')
        return dataDir
      }
      const sameText = '隔离测试同文不同 ID 的合法未删除记忆'
      const deletedRow = row('mem-deleted-same', sameText)
      const otherRow = row('mem-other-same', sameText)
      const keepRow = row('mem-keep-same', '无关保留项')
      const oldState = identity([deletedRow, otherRow, keepRow])
      const currentState = identity([otherRow, keepRow], [{ ...deletedRow, deletedAt: '2026-12-29T00:00:00.000Z' }])
      const identityPath = dataDir => path.join(dataDir, 'long-term-memory', 'dafeiyu.json')
      const writeIdentity = (dataDir, state) => {
        fs.mkdirSync(path.dirname(identityPath(dataDir)), { recursive: true })
        fs.writeFileSync(identityPath(dataDir), JSON.stringify(state, null, 2) + '\n')
      }
      const assertRestored = (label, state) => {
        const ids = state.memories.map(m => m.id).sort()
        assert(ids.includes('mem-other-same') && ids.includes('mem-keep-same'), label + ' lost undeleted same-text memory: ' + JSON.stringify(ids))
        assert(!ids.includes('mem-deleted-same'), label + ' resurrected deleted memory')
        assert(state.deleted.some(m => m.id === 'mem-deleted-same'), label + ' lost deletion ledger')
      }

      const ordinaryDir = seed('same-text-ordinary')
      writeIdentity(ordinaryDir, oldState)
      const ordinaryBundle = dataBackup.createLifeMemoryBackup(ordinaryDir)
      writeIdentity(ordinaryDir, currentState)
      dataBackup.restoreLifeMemoryBackup(ordinaryDir, ordinaryBundle)
      assertRestored('ordinary restore', JSON.parse(fs.readFileSync(identityPath(ordinaryDir), 'utf8')))

      const coldDir = seed('same-text-cold')
      writeIdentity(coldDir, oldState)
      const coldBundle = dataBackup.createLifeMemoryBackup(coldDir)
      writeIdentity(coldDir, currentState)
      const protectedFiles = dataBackup.protectMemoryRollbackFiles(coldDir, { ...coldBundle.files })
      assertRestored('cold rollback', JSON.parse(protectedFiles['long-term-memory/dafeiyu.json']))
      dataBackup.restoreBackupFiles(coldDir, wrap(protectedFiles))
      assertRestored('cold rollback on disk', JSON.parse(fs.readFileSync(identityPath(coldDir), 'utf8')))

      const { createLongTermMemory } = await import(pathToFileURL(path.join(lifeLib, 'long-term-memory.mjs')).href)
      const facadeDir = sub('same-text-facade')
      const memory = createLongTermMemory({
        dataDir: facadeDir,
        agents: new Map(),
        getConfig: () => ({ mainSessionId: 'session-recovery-probe', dmOwnerUid: '123456' }),
        getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
        getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
        defineTool: s => s,
        logger: { warn() {}, info() {} },
      })
      fs.mkdirSync(memory.storeDir, { recursive: true })
      writeIdentity(facadeDir, oldState)
      const facadeBackup = memory.exportBackup()
      writeIdentity(facadeDir, currentState)
      memory.restoreBackup(facadeBackup)
      assertRestored('facade restoreBackup', JSON.parse(fs.readFileSync(identityPath(facadeDir), 'utf8')))
    })

    await checkAsync('备份自身删除账本在缺当前文件/空账本时仍生效，畸形身份行被统一拒绝', async () => {
      const r = (id, text) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [] })
      const tomb = (id, text) => ({ ...r(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
      const identity = (memories, deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] } })
      const idFile = dir => path.join(dir, 'long-term-memory', 'dafeiyu.json')
      const seed = (name, state, dropIdentity = false) => {
        const dir = sub(name)
        fs.mkdirSync(path.join(dir, 'long-term-memory'), { recursive: true })
        fs.writeFileSync(idFile(dir), JSON.stringify(state, null, 2) + '\n')
        if (dropIdentity) fs.rmSync(idFile(dir))
        return dir
      }
      const ownText = '隔离自有删除账本条目'
      const srcDir = seed('own-ledger-src', identity([r('mem-own', ownText), r('keep-own', '隔离保留条目')], [tomb('mem-own', ownText)]))
      const bundle = dataBackup.createLifeMemoryBackup(srcDir)

      // 普通恢复：当前身份文件不存在时仍重放备份自身删除账本。
      const missingDir = seed('own-ledger-missing', identity([]), true)
      dataBackup.restoreLifeMemoryBackup(missingDir, bundle)
      const afterOrdinary = JSON.parse(fs.readFileSync(idFile(missingDir), 'utf8'))
      assert(afterOrdinary.memories.some(m => m.id === 'mem-own') === false, 'backup own tombstone resurrected by ordinary restore without current identity')
      assert(afterOrdinary.deleted.some(m => m.id === 'mem-own'), 'ordinary restore without current identity lost backup tombstone')
      assert(afterOrdinary.memories.some(m => m.id === 'keep-own'), 'ordinary restore without current identity lost kept memory')

      // 冷回退：当前删除账本为空时仍重放备份自身删除账本。
      const coldDir = seed('own-ledger-cold-empty', identity([r('keep-own', '隔离保留条目')], []))
      const protectedFiles = dataBackup.protectMemoryRollbackFiles(coldDir, { ...bundle.files })
      const protectedIdentity = JSON.parse(protectedFiles['long-term-memory/dafeiyu.json'])
      assert(protectedIdentity.memories.some(m => m.id === 'mem-own') === false, 'backup own tombstone resurrected by cold rollback with empty live ledger')
      assert(protectedIdentity.deleted.some(m => m.id === 'mem-own'), 'cold rollback with empty live ledger lost backup tombstone')
      assert(protectedIdentity.memories.some(m => m.id === 'keep-own'), 'cold rollback lost kept memory')

      // 畸形身份行：inspect、普通恢复、冷回退统一 fail closed，不写活体。
      const badText = JSON.stringify(identity([{ id: 'bad-empty', text: '  ' }, { id: 'bad-missing' }, null, r('keep-bad', '隔离畸形行保留项')]), null, 2) + '\n'
      const rebuild = text => {
        const files = { ...bundle.files, 'long-term-memory/dafeiyu.json': text }
        const hashes = Object.fromEntries(Object.keys(files).map(k => [k, crypto.createHash('sha256').update(files[k]).digest('hex')]))
        return { ...bundle, files, hashes }
      }
      const malformed = rebuild(badText)
      const badDir = seed('malformed-live', identity([r('keep-bad', '隔离畸形行保留项')]))
      const before = fs.readFileSync(idFile(badDir), 'utf8')
      let inspectRejected = false
      try { dataBackup.inspectLifeMemoryBackup(malformed) } catch { inspectRejected = true }
      let ordinaryRejected = false
      try { dataBackup.restoreLifeMemoryBackup(badDir, malformed) } catch { ordinaryRejected = true }
      let coldRejected = false
      try { dataBackup.protectMemoryRollbackFiles(badDir, { ...malformed.files }) } catch { coldRejected = true }
      const leftovers = fs.readdirSync(path.join(badDir, 'long-term-memory')).filter(n => n.includes('.restore-') || n.includes('.tmp'))
      assert(inspectRejected, 'inspectLifeMemoryBackup accepted malformed identity rows')
      assert(ordinaryRejected, 'ordinary restore accepted malformed identity rows')
      assert(coldRejected, 'cold rollback accepted malformed identity rows')
      assert(fs.readFileSync(idFile(badDir), 'utf8') === before, 'malformed restore changed live identity file')
      assert(leftovers.length === 0, 'malformed restore left temp files: ' + leftovers.join(','))
    })

    // ---- 3. 重启前后的任务、约定与通知状态（真实持久化模块） ----
    await checkAsync('通知 outbox 在途租约经重启回收且已发送 ID 不重复', () => {
      const dir = sub('durable')
      const clock = { t: 1_700_000_000_000 }
      const now = () => clock.t
      const s1 = durable.openQqDurableStore({ dir, now, leaseMs: 60_000, retryMs: 60_000 })
      s1.enqueueOutbox({ id: 'n1', text: '待发通知一', at: now() })
      s1.enqueueOutbox({ id: 'n2', text: '待发通知二', at: now() })
      s1.enqueueOutbox({ id: 'n3', text: '待发通知三', at: now() })
      const claimed = s1.claimNextOutbox({ at: now() }) // n1 -> sending（模拟发送途中崩溃）
      assert(claimed?.id === 'n1', 'unexpected claimed id ' + claimed?.id)
      const sent = s1.claimNextOutbox({ at: now() })
      assert(sent?.id === 'n2', 'unexpected second claim ' + sent?.id)
      s1.completeOutbox('n2', { at: now() })
      s1.close()
      // 模拟重启：时钟推进超过租约，但仍在退避窗口内。
      clock.t += 61_000
      const s2 = durable.openQqDurableStore({ dir, now, leaseMs: 60_000, retryMs: 60_000 })
      assert(s2.stats().recoveredOnOpen === 1, 'stale sending not recovered on restart')
      assert(s2.outboxError('n1') === 'recovered-stale-lease', 'recovery marker missing')
      const beforeBackoff = s2.claimNextOutbox({ at: clock.t })
      assert(beforeBackoff?.id === 'n3', 'recovered message n1 resent before backoff: ' + beforeBackoff?.id)
      s2.completeOutbox('n3', { at: clock.t })
      assert(s2.hasSeenOutbox('n2') === true, 'completed notification receipt lost')
      assert(s2.enqueueOutbox({ id: 'n2', text: '待发通知二', at: clock.t }).duplicate === true, 'duplicate notification enqueued')
      clock.t += 120_000
      const again = s2.claimNextOutbox({ at: clock.t })
      assert(again?.id === 'n1' && again.attempts === 2, 'recovered notification attempt count wrong: ' + JSON.stringify(again?.attempts))
      assert(s2.outboxPendingCount() === 1, 'unexpected pending count ' + s2.outboxPendingCount())
      s2.close()
    })

    await checkAsync('主人约定跨重启保留撤回状态，重复事件不复活旧约定', () => {
      const dir = sub('agreement')
      const scope = agreement.agreementScope({ accountTag: '0123456789abcdef', characterId: 'dafeiyu', ownerUid: '10001', ownerQQ: '123456' })
      assert(/^[a-f0-9]{64}$/.test(scope), 'invalid scope')
      const withLock = fn => fn()
      const validateDataPath = d => { if (!d || !fs.existsSync(d)) throw new Error('missing dataDir') }
      const ctx = { scope, isCurrent: () => true, request: '请记住下雨时放雨声不要放音乐，之后我撤回这个约定。', eventId: 'evt-1' }
      const k1 = agreement.createLifeAgreementKernel({ dataDir: dir, withLock, validateDataPath, mode: 'isolated-simulation', now: () => 1_700_000_000_000 })
      const accept = k1.change(ctx, { action: 'accept', expectedRevision: 0, subject: '下雨', sound: '雨声', excludeMusic: true, evidence: '下雨时放雨声不要放音乐' })
      assert(accept.ok === true, 'accept failed: ' + JSON.stringify(accept))
      const revoke = k1.change({ ...ctx, eventId: 'evt-2' }, { action: 'revoke', expectedRevision: accept.revision, evidence: '我撤回这个约定' })
      assert(revoke.ok === true && revoke.status === 'revoked', 'revoke failed: ' + JSON.stringify(revoke))
      // 模拟重启：新 kernel 从磁盘重新加载同一目录。
      const k2 = agreement.createLifeAgreementKernel({ dataDir: dir, withLock, validateDataPath, mode: 'isolated-simulation', now: () => 1_700_000_000_000 })
      const current = k2.current({ scope, isCurrent: () => true })
      assert(current.ok === true && current.agreement?.status === 'revoked', 'revoked agreement lost after restart')
      const replay = k2.change(ctx, { action: 'accept', expectedRevision: 0, subject: '下雨', sound: '雨声', excludeMusic: true, evidence: '下雨时放雨声不要放音乐' })
      assert(replay.ok === true && replay.duplicate === true, 'replayed acceptance not idempotent')
      const afterReplay = k2.current({ scope, isCurrent: () => true })
      assert(afterReplay.agreement?.status === 'revoked', 'replay resurrected revoked agreement')
    })

    check('单一配置来源与回退：单点变更/撤销后不残留旧用户值', () => {
      const keys = ['lifeQuotaDaily', 'memoryFilesBackupTime']
      const host = { lifeQuotaDaily: 10, memoryFilesBackupTime: '04:00' }
      const saved = { lifeQuotaDaily: 12 }
      const touched = new Set(['lifeQuotaDaily'])
      assert(precedence.resolveConfigPrecedence({ keys, host, saved, touchedKeys: touched }).lifeQuotaDaily === 12, 'saved override ignored')
      assert(precedence.resolveConfigPrecedence({ keys, host, saved, touchedKeys: touched }).memoryFilesBackupTime === '04:00', 'host default changed')
      // 回退：撤销单点变化后回到宿主默认值
      const rolled = precedence.resolveConfigPrecedence({ keys, host, saved: {}, touchedKeys: new Set() })
      assert(rolled.lifeQuotaDaily === 10 && rolled.memoryFilesBackupTime === '04:00', 'rollback left stale value')
      assert(precedence.normalizeHostConfig({ lifeQuotaDaily: 99, unknown: 'x' }, host).lifeQuotaDaily === 99, 'host value ignored')
    })

    // ---- 4. 隔离版本切换与回退演练（S16 准备，不触碰生产版本） ----
    await checkAsync('隔离版本切换与回退：只有一方生效，在途通知/删除记录/已完成回执无损', async () => {
      const base = sub('version-switch')
      const versions = { v1: path.join(base, 'v1'), v2: path.join(base, 'v2') }
      const patchChain = ['scripts/patch-order.json', 'scripts/patch-order.mjs']
        .map(rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, rel))).digest('hex')).join(',')
      for (const [name, dir] of Object.entries(versions)) {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'release-manifest.json'), JSON.stringify({ version: name, patchChain }, null, 2) + '\n')
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ lifeQuotaDaily: name === 'v1' ? 10 : 12 }, null, 2) + '\n')
      }
      const dataDir = path.join(base, 'data')
      fs.mkdirSync(dataDir, { recursive: true })
      const store = durable.openQqDurableStore({ dir: dataDir, now: () => 1_700_000_000_000 })
      store.enqueueOutbox({ id: 'in-flight', text: '切换期间在途通知', at: 1_700_000_000_000 })
      store.close()
      fs.writeFileSync(path.join(dataDir, 'deletion-ledger.json'), JSON.stringify({ deleted: ['mem-deleted-1'] }) + '\n')
      fs.writeFileSync(path.join(dataDir, 'completed-receipt.json'), JSON.stringify({ done: ['task-1'] }) + '\n')
      const pointer = path.join(base, 'active-version.json')
      const active = () => JSON.parse(fs.readFileSync(pointer, 'utf8')).active
      const switchTo = v => fs.writeFileSync(pointer, JSON.stringify({ active: v }) + '\n')
      switchTo('v1')
      assert(active() === 'v1', 'v1 not active')
      assert(JSON.parse(fs.readFileSync(path.join(versions[active()], 'config.json'), 'utf8')).lifeQuotaDaily === 10, 'v1 config wrong')
      switchTo('v2')
      assert(active() === 'v2', 'v2 not active')
      assert(JSON.parse(fs.readFileSync(path.join(versions[active()], 'config.json'), 'utf8')).lifeQuotaDaily === 12, 'v2 config wrong')
      // 回退到 v1
      switchTo('v1')
      assert(active() === 'v1' && JSON.parse(fs.readFileSync(path.join(versions[active()], 'config.json'), 'utf8')).lifeQuotaDaily === 10, 'rollback failed')
      const store2 = durable.openQqDurableStore({ dir: dataDir, now: () => 1_700_000_000_000 })
      assert(store2.outboxPendingCount() === 1, 'in-flight notification lost or duplicated')
      const claimed = store2.claimNextOutbox({ at: 1_700_000_000_000 })
      assert(claimed?.id === 'in-flight' && claimed.attempts === 1, 'in-flight notification altered')
      store2.close()
      assert(JSON.parse(fs.readFileSync(path.join(dataDir, 'deletion-ledger.json'), 'utf8')).deleted.includes('mem-deleted-1'), 'deletion record lost')
      assert(JSON.parse(fs.readFileSync(path.join(dataDir, 'completed-receipt.json'), 'utf8')).done.includes('task-1'), 'completed receipt lost')
    })

    // ---- 5. S15/S16 场景准备状态核对（明确不等于生产验收） ----
    check('S15/S16 场景与证据等级已定义且不含生产实机宣称', () => {
      const design = fs.readFileSync(path.join(repo, 'docs/xiaoman/小满-02-整体任务与验收.md'), 'utf8')
      assert(design.includes('S15　能力暂时不可用') && design.includes('S16　升级和回退'), 'locked scenarios missing')
      const code = fs.readFileSync(self, 'utf8')
      assert(code.includes('不把离线/隔离结果写成生产实机通过'), 'evidence-level disclaimer missing')
    })
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
  }

  console.log(`\n[recovery] ${passed} PASSED, ${failures.length} FAILED`)
  if (failures.length) {
    console.error('[recovery] FAILURES:\n - ' + failures.join('\n - '))
    process.exitCode = 1
  }
}
