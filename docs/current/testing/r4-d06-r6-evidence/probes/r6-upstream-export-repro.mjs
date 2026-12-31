// R4-D06-R6 evidence: reproduce the real upstream dsh-dafeiyu-life@2.8.7 historical
// export format from a legacy-only profile, then restore that exact bundle through
// the candidate stage ordinary restore. Synthetic data only; isolated temp dirs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const upstreamPackage = process.argv[2]
const stage = process.argv[3]
if (!upstreamPackage || !stage) throw new Error('usage: node r6-upstream-export-repro.mjs <upstream-life-2.8.7-package> <stage-root>')
const upstream = await import(pathToFileURL(path.join(upstreamPackage, 'lib', 'data-backup.mjs')).href)
const stageLib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const stageBackup = await import(pathToFileURL(path.join(stageLib, 'data-backup.mjs')).href)
const stageStore = await import(pathToFileURL(path.join(stageLib, 'identity-memory-store.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4d06r6-upstream-'))
const legacyOnly = path.join(root, 'legacy-only')
fs.mkdirSync(path.join(legacyOnly, 'long-term-memory'), { recursive: true })
const row = (id, text) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner' })
const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
fs.writeFileSync(path.join(legacyOnly, 'long-term-memory', 'session-old.json'), JSON.stringify({ version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [] }, null, 2) + '\n')

const exported = upstream.createLifeMemoryBackup(legacyOnly)
const keys = Object.keys(exported.files).sort()
const canonicalRaw = exported.files['long-term-memory/dafeiyu.json']
const canonical = JSON.parse(canonicalRaw)
const stagePlaceholder = JSON.parse(stageBackup.emptyIdentityMemorySnapshot())
const storeEmpty = { version: 3, scope: 'dafeiyu-identity', policy: { ...stageStore.DEFAULT_MEMORY_POLICY }, memories: [], traces: [], deleted: [], pendingCandidates: [], migration: { legacySessionFiles: ['session-old.json'] } }
const format = {
  upstreamVersion: JSON.parse(fs.readFileSync(path.join(upstreamPackage, 'package.json'), 'utf8')).version,
  bundleKeys: keys,
  canonicalKeys: Object.keys(canonical).sort(),
  canonicalEqualsStagePlaceholder: JSON.stringify(canonical) === JSON.stringify(stagePlaceholder),
  canonicalPolicyKeys: Object.keys(canonical.policy || {}),
  hasPendingCandidates: Object.hasOwn(canonical, 'pendingCandidates'),
  legacySessionPreserved: Object.hasOwn(exported.files, 'long-term-memory/session-old.json'),
  legacySessionMemories: JSON.parse(exported.files['long-term-memory/session-old.json']).memories.length,
  placeholderIsAuthoritativeLedger: stageStore.isAuthoritativeEmptyIdentityLedger(canonical),
  storeEmptyIsAuthoritativeLedger: stageStore.isAuthoritativeEmptyIdentityLedger(storeEmpty),
  storeEmptyKeys: Object.keys(storeEmpty).sort(),
}
const live = path.join(root, 'live')
fs.mkdirSync(live, { recursive: true })
stageBackup.restoreLifeMemoryBackup(live, exported)
const restored = JSON.parse(fs.readFileSync(path.join(live, 'long-term-memory', 'dafeiyu.json'), 'utf8'))
const restore = {
  canonicalKeys: Object.keys(restored).sort(),
  memories: restored.memories.map(x => ({ id: x.id, text: x.text })).sort((a, b) => a.id < b.id ? -1 : 1),
  deletedCount: restored.deleted.length,
  hasPolicyDefaults: Object.keys(stageStore.DEFAULT_MEMORY_POLICY).every(k => Number.isFinite(restored.policy?.[k])),
  recoveredBothLegitimate: restored.memories.some(x => x.text === LEGIT.text) && restored.memories.some(x => x.text === LEGIT2.text),
}
console.log(JSON.stringify({ label: 'upstream-2.8.7-export-repro', format, restore }))
fs.rmSync(root, { recursive: true, force: true })
process.exitCode = format.canonicalEqualsStagePlaceholder && format.canonicalKeys.length === 7 && format.legacySessionPreserved &&
  format.placeholderIsAuthoritativeLedger === false && format.storeEmptyIsAuthoritativeLedger === true && restore.recoveredBothLegitimate ? 0 : 1
