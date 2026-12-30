/** Trusted, local, scope-bound projection of already verified passive
 * observations. Stores only bounded evidence labels and references: never
 * title, subtitle/ASR text, media, model prose or a delivery receipt.
 * Live and isolated-simulation files are disjoint. No browsing, model call,
 * memory write, candidate approval or transport authority.
 */
import {createHash, randomUUID} from 'node:crypto'
import {lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

export const PASSIVE_OBSERVATION_FILE = 'passive-observations.json'
export const PASSIVE_OBSERVATION_SIMULATION_FILE = 'passive-observations.simulation.json'
const MAX_BYTES = 256_000, MAX_OBSERVATIONS = 64, MAX_AGE_MS = 7 * 24 * 3600_000
const MODES = ['live', 'isolated-simulation']
const ref = value => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,120}$/.test(value)
const labels = value => Array.isArray(value) && value.length <= 12 &&
  value.every(x => typeof x === 'string' && x.length > 0 && x.length <= 100)
const hex = /^[a-f0-9]{64}$/
const integer = n => Number.isSafeInteger(n) && n >= 0
const deny = reason => ({ok:false, reason})
const exact = (obj, keys) => Boolean(obj) && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k => keys.includes(k))
const basisFor = mode => mode === 'isolated-simulation'
  ? {visual:'simulated-frame', audio:'simulated-acoustic'}
  : {visual:'verified-frame', audio:'verified-acoustic'}

function validObservation(o, mode) {
  if (!exact(o, ['id','scope','origin','simulationOnly','source','observedAt','visual','audio'])) return false
  const basis = basisFor(mode)
  if (!ref(o.id) || !hex.test(o.scope || '') || o.origin !== mode ||
      o.simulationOnly !== (mode === 'isolated-simulation') || o.source !== 'passive-encounter' ||
      !integer(o.observedAt)) return false
  const {visual, audio} = o
  return exact(visual, ['basis','evidenceId','subjects']) && visual.basis === basis.visual &&
    ref(visual.evidenceId) && labels(visual.subjects) &&
    exact(audio, ['basis','evidenceId','sounds','musicPresent']) && audio.basis === basis.audio &&
    ref(audio.evidenceId) && labels(audio.sounds) && [true, false, null].includes(audio.musicPresent)
}
const copyObservation = o => JSON.parse(JSON.stringify(o))
const validAgreementRef = value => exact(value, ['agreementId','revision']) &&
  ref(value.agreementId) && Number.isSafeInteger(value.revision) && value.revision > 0
const sameAgreementRef = (a,b) => validAgreementRef(a) && validAgreementRef(b) &&
  a.agreementId === b.agreementId && a.revision === b.revision
// Existing v1 rows without this optional provenance remain readable, but
// cannot be claimed by a later agreement version. It is a receipt, not a
// second source of current agreement state.
function observationFromRow(row) {
  const {agreementRef, ...observation} = row
  return observation
}
function validStoredObservation(row, mode) {
  return Boolean(row) && typeof row === 'object' && !Array.isArray(row) &&
    (row.agreementRef === undefined || validAgreementRef(row.agreementRef)) &&
    validObservation(observationFromRow(row), mode)
}
const sameEvidence = (a, b) => a.scope === b.scope && a.origin === b.origin &&
  a.simulationOnly === b.simulationOnly && a.source === b.source && a.observedAt === b.observedAt &&
  JSON.stringify(a.visual) === JSON.stringify(b.visual) && JSON.stringify(a.audio) === JSON.stringify(b.audio)

export function passiveObservationId({scope, bvid, visualEvidenceId, audioEvidenceId}={}) {
  if (!hex.test(scope || '') || !/^BV[0-9A-Za-z]{10}$/.test(String(bvid || '')) ||
      !ref(visualEvidenceId) || !ref(audioEvidenceId)) return ''
  const digest = createHash('sha256')
    .update(JSON.stringify(['passive-observation-v1', scope, bvid, visualEvidenceId, audioEvidenceId]))
    .digest('hex')
  return 'passive-' + digest.slice(0, 32)
}

export function createPassiveObservationLedger({dataDir, withLock, validateDataPath, now=Date.now, mode='live'}={}) {
  if (typeof withLock !== 'function' || typeof validateDataPath !== 'function') throw TypeError('observation storage unavailable')
  if (!MODES.includes(mode)) throw TypeError('observation mode invalid')
  // A simulation never opens the production observation filename.
  const file = join(dataDir, mode === 'live' ? PASSIVE_OBSERVATION_FILE : PASSIVE_OBSERVATION_SIMULATION_FILE)
  function load() {
    validateDataPath(dataDir, {allowMissing:true})
    let st
    try { st = lstatSync(file) } catch (e) { if (e.code === 'ENOENT') return []; throw e }
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_BYTES) throw Error('observation storage unsafe')
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!exact(data, ['version','observations']) || data.version !== 1 || !Array.isArray(data.observations) ||
        data.observations.length > MAX_OBSERVATIONS || data.observations.some(o => !validStoredObservation(o, mode)) ||
        new Set(data.observations.map(o => o.scope + '\n' + o.id)).size !== data.observations.length) {
      throw Error('observation storage invalid')
    }
    return data.observations
  }
  function save(observations, isCurrent) {
    validateDataPath(dataDir, {allowMissing:true})
    mkdirSync(dataDir, {recursive:true, mode:0o700})
    validateDataPath(dataDir)
    const contents = JSON.stringify({version:1, observations}) + '\n'
    if (Buffer.byteLength(contents) > MAX_BYTES) throw Error('observation store full')
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(tmp, contents, {flag:'wx', mode:0o600})
      if (isCurrent() !== true) return false
      renameSync(tmp, file)
      return true
    } finally { rmSync(tmp, {force:true}) }
  }
  const fresh = o => o.observedAt <= now() && now() - o.observedAt <= MAX_AGE_MS
  /** Internal trusted entry only, after the live/simulation gate has run. */
  function record(observation, {agreementRef, isCurrent=()=>true}={}) {
    try {
      if (typeof isCurrent !== 'function' || isCurrent() !== true) return deny('owner-context-changed')
      if (agreementRef !== undefined && !validAgreementRef(agreementRef)) return deny('observation-agreement-invalid')
      if (!validObservation(observation, mode)) return deny('observation-evidence-invalid')
      if (!fresh(observation)) return deny('observation-time-invalid')
      return withLock(() => {
        validateDataPath(dataDir, {allowMissing:true})
        if (isCurrent() !== true) return deny('owner-context-changed')
        const all = load()
        const rows = all.filter(fresh)
        const prior = all.find(o => o.id === observation.id && o.scope === observation.scope)
        if (prior) {
          if (!sameEvidence(prior, observation)) return deny('observation-id-conflict')
          if (agreementRef !== undefined && !sameAgreementRef(prior.agreementRef, agreementRef)) return deny('observation-agreement-stale')
          if (isCurrent() !== true) return deny('owner-context-changed')
          return {ok:true, id:prior.id, duplicate:true}
        }
        if (rows.length >= MAX_OBSERVATIONS) return deny('observation-capacity-reached')
        rows.push({...copyObservation(observation), ...(agreementRef ? {agreementRef:{...agreementRef}} : {})})
        if (!save(rows, isCurrent)) return deny('owner-context-changed')
        return {ok:true, id:observation.id}
      })
    } catch { return deny('observation-storage-unavailable') }
  }
  /** Read-only projection used by passive evidence. Scope and currentness are
   * mandatory; stale, foreign or unavailable records read as missing. */
  function read(observationId, {scope, isCurrent}={}) {
    try {
      if (!ref(observationId) || !hex.test(scope || '') || typeof isCurrent !== 'function' || isCurrent() !== true) return null
      const found = load().find(o => o.id === observationId && o.scope === scope)
      return found && fresh(found) ? copyObservation(observationFromRow(found)) : null
    } catch { return null }
  }
  return Object.freeze({mode, record, read})
}
