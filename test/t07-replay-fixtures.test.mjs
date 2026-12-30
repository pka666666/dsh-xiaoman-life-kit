// T07 测试准备：L0/L1 隔离联合回放夹具与运行器测试（离线、确定性、只用临时目录）。
// 这些测试只证明受控模拟回放与夹具门禁自身有效，不代表真实 Host/QQ/B站/模型验收或 T07 放行。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runReplay, assertOutDirAllowed } from '../scripts/t07-joint-replay.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixturesRoot = path.join(repoRoot, 'docs', 'fixtures', 't07')
const tmpDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanup = dir => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }
const listFiles = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = path.join(dir, e.name)
  return e.isDirectory() ? listFiles(full) : [full]
})

test('T07 L1 isolated replay: S01-S06 fixtures pass, artifacts are simulation-marked, no production store touched', async t => {
  const outDir = tmpDir('xiaoman-t07-test-out-')
  t.after(() => cleanup(outDir))
  const result = await runReplay({ outDir, log: null })
  assert.equal(result.ok, true)
  assert.deepEqual(result.scenarios.map(s => s.id), ['s01', 's02', 's03', 's04', 's05', 's06'])
  assert.ok(result.outDir.startsWith(fs.realpathSync(os.tmpdir())))
  let totalChecks = 0
  for (const s of result.scenarios) {
    assert.equal(s.ok, true, s.id + ' failed: ' + JSON.stringify(s.failures))
    assert.equal(s.evidenceLevel, 'L1')
    assert.equal(s.simulationOnly, true)
    assert.equal(s.origin, 'isolated-simulation')
    assert.equal(s.checks.failed, 0)
    assert.ok(s.checks.passed > 0, s.id + ' has no assertions')
    assert.ok(s.forbidden.length > 0 && s.notCovered.length > 0 && s.existingCoverage.length > 0, s.id + ' must declare forbidden/notCovered/existingCoverage')
    totalChecks += s.checks.total
    const dir = path.join(outDir, s.id)
    const events = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(events.length > 0)
    assert.ok(events.every(e => e.simulationOnly === true && e.scenario === s.id && e.layer === 'L1' && typeof e.simClock === 'string'))
    const hashes = JSON.parse(fs.readFileSync(path.join(dir, 'hashes.json'), 'utf8'))
    assert.equal(hashes.simulationOnly, true)
    assert.ok(hashes.files.length > 0 && hashes.files.every(h => typeof h.label === 'string' && /^[a-f0-9]{64}$/.test(h.sha256 || '')))
    const assertions = JSON.parse(fs.readFileSync(path.join(dir, 'assertions.json'), 'utf8'))
    assert.equal(assertions.simulationOnly, true)
    assert.equal(assertions.evidenceLevel, 'L1')
    assert.equal(assertions.failed, 0)
    assert.equal(assertions.total, s.checks.total)
    assert.equal(fs.readFileSync(path.join(dir, 'assertions.json'), 'utf8').includes('"ok": false'), false)
  }
  assert.ok(totalChecks >= 300, 'expected substantial assertion count, got ' + totalChecks)

  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'run-manifest.json'), 'utf8'))
  assert.equal(manifest.schema, 't07.replay.run-manifest.v1')
  assert.equal(manifest.simulationOnly, true)
  assert.equal(manifest.origin, 'isolated-simulation')
  assert.equal(manifest.realEnvironmentTouched, false)
  assert.match(manifest.evidenceLayer, /^L1/)
  assert.equal(manifest.scenariosTotal, 6)
  assert.equal(manifest.scenariosPassed, 6)
  assert.match(manifest.releaseStatus, /NOT RELEASED/)
  assert.ok(Array.isArray(manifest.testedCandidates) && manifest.testedCandidates.length >= 4)
  assert.ok(manifest.testedCandidates.every(c => /^[a-f0-9]{40}$/.test(c.commit) && typeof c.branch === 'string'))
  assert.ok(manifest.notVerifiedAnywhere.length >= 6)
  assert.ok(manifest.knownBlockers.some(x => /verified-acoustic/.test(x)))
  assert.ok(manifest.knownBlockers.some(x => /D04\/D07/.test(x)))
  assert.equal(typeof manifest.gitCommit, 'string')
  assert.equal(manifest.writesOnlyUnder, outDir)

  // Isolation: only simulation-named agreement stores exist under the temp output; the production filename never appears.
  const all = listFiles(outDir).map(f => path.relative(outDir, f).replaceAll('\\', '/'))
  assert.equal(all.some(f => f.endsWith('/owner-agreements.json')), false)
  assert.ok(all.some(f => f.endsWith('work/s01/life/owner-agreements.simulation.json')))
  assert.ok(all.some(f => f.endsWith('work/s03/life-a/owner-agreements.simulation.json')))
  assert.ok(all.some(f => f.endsWith('work/s04/qq-store/qq-store.simulation.sqlite')))
  // Repository working tree is not written by the run: fixtures are unchanged JSON and out-of-repo artifacts only.
  assert.equal(listFiles(repoRoot).filter(f => f.startsWith(outDir)).length, 0)
  assert.equal(fs.existsSync(path.join(repoRoot, 'owner-agreements.json')), false)
})

test('T07 replay gate negative control: tampered expected fixture makes the scenario fail', async t => {
  const copy = tmpDir('xiaoman-t07-test-fixtures-')
  const outDir = tmpDir('xiaoman-t07-test-neg-')
  t.after(() => { cleanup(copy); cleanup(outDir) })
  fs.cpSync(fixturesRoot, copy, { recursive: true })
  const expectedFile = path.join(copy, 'expected', 's02-expected.json')
  const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8'))
  expected.order.finalOrder = [...expected.order.finalOrder].reverse()
  expected.task.taskCount = 2
  fs.writeFileSync(expectedFile, JSON.stringify(expected, null, 2))
  const result = await runReplay({ outDir, fixturesDir: copy, scenarioIds: ['s02'], log: null })
  assert.equal(result.ok, false)
  assert.equal(result.scenarios.length, 1)
  const [s02] = result.scenarios
  assert.equal(s02.ok, false)
  assert.ok(s02.checks.failed >= 2)
  const ids = s02.failures.map(f => f.id).join(' ')
  assert.match(ids, /order\.final/)
  assert.match(ids, /task\.countAfterDone|task\.taskCount|result\.containsLatestOrder/)
  const assertions = JSON.parse(fs.readFileSync(path.join(outDir, 's02', 'assertions.json'), 'utf8'))
  assert.ok(assertions.failed >= 2)
  assert.equal(assertions.assertions.filter(a => !a.ok).every(a => a.ok === false), true)

  // Second negative control on a different scenario: claiming S06 partial-write effects as "not-started" must fail.
  const s06File = path.join(copy, 'expected', 's06-expected.json')
  const s06 = JSON.parse(fs.readFileSync(s06File, 'utf8'))
  s06.cancelAfterFirstWrite.effectStatus = 'not-started'
  fs.writeFileSync(s06File, JSON.stringify(s06, null, 2))
  const outDir2 = tmpDir('xiaoman-t07-test-neg2-')
  t.after(() => cleanup(outDir2))
  const result2 = await runReplay({ outDir: outDir2, fixturesDir: copy, scenarioIds: ['s06'], log: null })
  assert.equal(result2.ok, false)
  assert.ok(result2.scenarios[0].failures.some(f => f.id === 'cancelB.effectStatus'))
})

test('T07 replay guards: refuses repo/home/non-empty outDir; fixtures are simulation-marked and L0/L1 only', async t => {
  const root = fs.realpathSync(repoRoot)
  assert.throws(() => assertOutDirAllowed(repoRoot, repoRoot), /outside OS temp dir|inside repository/)
  assert.throws(() => assertOutDirAllowed(path.join(repoRoot, 'docs', 'fixtures', 't07'), repoRoot), /outside OS temp dir|inside repository/)
  assert.throws(() => assertOutDirAllowed(path.join(os.homedir(), 'xiaoman-t07-should-not-write'), repoRoot), /outside OS temp dir/)
  assert.throws(() => assertOutDirAllowed('', repoRoot), /outDir required/)
  const okDir = tmpDir('xiaoman-t07-test-guard-')
  t.after(() => cleanup(okDir))
  assert.equal(assertOutDirAllowed(okDir, repoRoot), path.resolve(okDir))

  const nonEmpty = tmpDir('xiaoman-t07-test-nonempty-')
  t.after(() => cleanup(nonEmpty))
  fs.writeFileSync(path.join(nonEmpty, 'occupied.txt'), 'x')
  await assert.rejects(() => runReplay({ outDir: nonEmpty, scenarioIds: ['s01'], log: null }), /outDir must be empty/)
  await assert.rejects(() => runReplay({ outDir: okDir, scenarioIds: ['s99'], log: null }), /unknown scenario id/)

  // Fixture inventory: every fixture is explicitly isolated-simulation and limited to L0/L1.
  const scenarioFiles = fs.readdirSync(path.join(fixturesRoot, 'scenarios')).filter(f => f.endsWith('.json')).sort()
  assert.equal(scenarioFiles.length, 6)
  for (const file of scenarioFiles) {
    const sc = JSON.parse(fs.readFileSync(path.join(fixturesRoot, 'scenarios', file), 'utf8'))
    assert.equal(sc.schema, 't07.replay.scenario.v1')
    assert.equal(sc.simulationOnly, true, file)
    assert.equal(sc.origin, 'isolated-simulation', file)
    assert.ok(['L0', 'L1'].includes(sc.evidenceLevel), file)
    assert.match(sc.notCertification, /不是[\s\S]*T07/, file)
    assert.ok(Array.isArray(sc.forbidden) && sc.forbidden.length > 0, file)
    assert.ok(Array.isArray(sc.notCovered) && sc.notCovered.length > 0, file)
    assert.ok(Array.isArray(sc.existingCoverage) && sc.existingCoverage.length > 0, file)
    // Every reuse reference points at an existing offline test/script in the repo.
    for (const ref of sc.existingCoverage) {
      const filePart = ref.split(':')[0]
      assert.equal(fs.existsSync(path.join(root, filePart)), true, file + ' reuse reference missing: ' + ref)
    }
    const expected = JSON.parse(fs.readFileSync(path.resolve(fixturesRoot, 'scenarios', sc.expected), 'utf8'))
    assert.equal(expected.scenario, sc.id, file)
    assert.equal(expected.simulationOnly, true, file)
  }
  const observationFiles = fs.readdirSync(path.join(fixturesRoot, 'observations')).filter(f => f.endsWith('.json'))
  assert.ok(observationFiles.length >= 8)
  for (const file of observationFiles) {
    const obs = JSON.parse(fs.readFileSync(path.join(fixturesRoot, 'observations', file), 'utf8'))
    assert.equal(obs.simulationOnly, true, file)
    assert.equal(obs.origin, 'isolated-simulation', file)
    assert.equal(obs.source, 'passive-encounter', file)
  }
  const materials = JSON.parse(fs.readFileSync(path.join(fixturesRoot, 'materials', 's01-materials.manifest.json'), 'utf8'))
  assert.equal(materials.simulationOnly, true)
  assert.equal(materials.items.every(i => /\.sim\.wav$/.test(i.name) && /^[a-f0-9]{64}$/.test(i.sha256) && i.size < 1024), true)
})

test('T07 replay CLI: --json emits machine-readable summary and --cleanup removes the temp output', () => {
  const run = spawnSync(process.execPath, ['scripts/t07-joint-replay.mjs', '--scenario', 's01,s06', '--json', '--cleanup'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const parsed = JSON.parse(run.stdout)
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.scenarios.map(s => s.id), ['s01', 's06'])
  assert.equal(parsed.manifest.simulationOnly, true)
  assert.equal(parsed.manifest.realEnvironmentTouched, false)
  assert.equal(fs.existsSync(parsed.outDir), false)
})
