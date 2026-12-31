// R4-VH08-C 多时区矩阵运行器：每组先验证真实本地偏移，再运行 S11 文件 + 实施者联合文件 + 验收者探针。
// 不修改被验候选；不强制固定 CI 时区；如实记录 Windows Node 的 IANA 限制。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const REPO = process.env.VH08C_REPO || 'D:/WB/Temp/2026-12-31-13-24-20/repo'
const PROBES = 'D:/WB/Temp/2026-12-31-13-24-20/acceptance/probes'
const OUT = 'D:/WB/Temp/2026-12-31-13-24-20/acceptance'
const groups = [
  { tz: 'UTC0', label: 'UTC', expect: 0 },
  { tz: 'GMT+8', label: 'Asia/Shanghai 等效', expect: -480 },
  { tz: 'EST5EDT', label: 'America/New_York 12月 EST 等效', expect: 300 },
  { tz: 'GMT+14', label: 'Pacific/Kiritimati 等效', expect: -840 },
]
const testFiles = [
  path.join(REPO, 'test/s07-s11-s14-missing-counterexamples.test.mjs'),
  path.join(REPO, 'test/t12-h08c-combo-joint.test.mjs'),
  path.join(PROBES, 'vh08c-independent-joint.test.mjs'),
]
const summary = []
for (const g of groups) {
  const env = { ...process.env, TZ: g.tz, VH08C_REPO: REPO }
  const probe = spawnSync(process.execPath, [path.join(PROBES, 'tz-offset-probe.mjs')], { env, encoding: 'utf8' })
  const offsetLine = (probe.stdout || '').split('\n').find(l => l.startsWith('TZ-OFFSET '))
  const offsetOk = probe.status === 0
  console.log(`\n===== TZ=${g.tz} (${g.label}) offsetProbeExit=${probe.status} =====`)
  console.log(offsetLine || probe.stdout || probe.stderr)
  if (!offsetOk) {
    summary.push({ tz: g.tz, offsetOk: false, tests: null, pass: null, fail: null })
    console.error('偏移自检失败，跳过该组测试（不伪造结果）')
    continue
  }
  const run = spawnSync(process.execPath, ['--test', ...testFiles], { env, encoding: 'utf8', cwd: REPO })
  const log = (run.stdout || '') + '\n' + (run.stderr || '')
  fs.writeFileSync(path.join(OUT, `evidence-tz-${g.tz.replace('+', 'plus')}.log`), log)
  const grab = re => { const m = log.match(re); return m ? Number(m[1]) : null }
  const tests = grab(/^# tests (\d+)/m), pass = grab(/^# pass (\d+)/m), fail = grab(/^# fail (\d+)/m)
  console.log(`tests=${tests} pass=${pass} fail=${fail} exit=${run.status}`)
  summary.push({ tz: g.tz, label: g.label, offsetOk: true, actualOffset: JSON.parse(offsetLine.slice('TZ-OFFSET '.length)).actualOffsetMinutes, tests, pass, fail, exit: run.status })
}
fs.writeFileSync(path.join(OUT, 'evidence-tz-matrix-summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log('\nTZ-MATRIX-SUMMARY ' + JSON.stringify(summary))
const allOk = summary.every(s => s.offsetOk && s.fail === 0 && s.exit === 0)
console.log(allOk ? 'TZ MATRIX: ALL PASS' : 'TZ MATRIX: FAILURES PRESENT')
process.exit(allOk ? 0 : 1)