// Machine-checkable architecture manifests and gates (T01/T13).
// These gates validate inventory consistency and graph facts. They do NOT prove semantic ownership,
// runtime lifecycle correctness, or acceptance of any migration; those still require independent review.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  layerNames, classified as defaultClassified, legacyCycles as approvedLegacyCycles,
  boundLegacyCycles, architectureRegressions, enforceReleaseGraph,
} from './architecture-boundaries.mjs'

const manifestRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), 'architecture-manifests')
const manifestFiles = {
  mixed: 'mixed-responsibilities.json',
  state: 'state-ownership.json',
  config: 'config-sources.json',
  resources: 'runtime-resources.json',
  legacy: 'legacy-and-dynamic.json',
  cycles: 'storage-cycle-boundaries.json',
}

export function loadArchitectureManifests() {
  return Object.fromEntries(Object.entries(manifestFiles).map(([key, file]) => [
    key, JSON.parse(fs.readFileSync(path.join(manifestRoot, file), 'utf8')),
  ]))
}

// Manifest-declared open historical SCCs (excludes status implemented).
// Note: this is manifest input, not final release allowance; allowance must go through
// boundLegacyCycles / enforceReleaseArchitecture so it never exceeds fixed approved legacyCycles.
export function openLegacyCycles(manifests = loadArchitectureManifests()) {
  const entries = manifests?.cycles?.cycles
  if (!Array.isArray(entries)) return null
  return entries
    .filter(entry => entry && typeof entry === 'object' && entry.status !== 'implemented' && Array.isArray(entry.members))
    .map(entry => entry.members)
}

const isModuleRef = (value, nodes) => typeof value === 'string' && (nodes.has(value) || value.startsWith('external:'))
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0
const duplicateIds = values => {
  const seen = new Set(), dup = []
  for (const value of values) { if (seen.has(value)) dup.push(value); seen.add(value) }
  return dup
}
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((value, i) => value === [...b].sort()[i])
const dynamicKey = entry => JSON.stringify([entry.from, entry.kind, entry.operand])

export function validateArchitectureManifests({
  classified, nodes, edges = null, dynamic = null, cycles = null, legacyCycles = null, manifests = null,
} = {}) {
  const errors = []
  if (!classified) throw new Error('classified map is required')
  const m = manifests ?? loadArchitectureManifests()
  const nodeList = nodes ? [...nodes] : Object.keys(classified)
  const nodeSet = new Set(nodeList)
  const layerSet = new Set(layerNames)
  const fail = message => errors.push(message)
  const checkModule = (value, where) => { if (!isModuleRef(value, nodeSet)) fail(`${where}: unknown module ${String(value)}`) }
  const checkModules = (values, where, { allowEmpty = false } = {}) => {
    if (!Array.isArray(values) || (!allowEmpty && !values.length)) { fail(`${where}: missing module list`); return }
    for (const value of values) checkModule(value, where)
    const dup = duplicateIds(values)
    if (dup.length) fail(`${where}: duplicate modules ${dup.join(',')}`)
  }
  const checkUniqueIds = (entries, where) => {
    const dup = duplicateIds(entries.map(entry => entry?.id))
    if (dup.length) fail(`${where}: duplicate ids ${dup.join(',')}`)
  }

  // 1. Module classification completeness and layer names.
  for (const node of nodeList) if (!Object.hasOwn(classified, node)) fail(`classification: unclassified ${node}`)
  for (const [node, layer] of Object.entries(classified)) {
    if (!nodeSet.has(node)) fail(`classification: missing node ${node}`)
    if (!layerSet.has(layer)) fail(`classification: unknown layer ${String(layer)} for ${node}`)
  }

  // 2. Mixed responsibility register.
  {
    const entries = m.mixed?.modules
    if (!Array.isArray(entries) || !entries.length) fail('mixed: modules missing')
    else {
      checkUniqueIds(entries, 'mixed')
      for (const entry of entries) {
        const where = `mixed:${entry.id}`
        if (!Object.hasOwn(classified, entry.id)) fail(`${where}: not classified`)
        if (classified[entry.id] !== entry.primaryLayer) fail(`${where}: primaryLayer mismatch`)
        if (!Array.isArray(entry.responsibilities) || entry.responsibilities.length < 2) fail(`${where}: needs at least two responsibilities`)
        if (!Array.isArray(entry.splitCandidates) || !entry.splitCandidates.length || entry.splitCandidates.some(x => !nonEmptyString(x))) fail(`${where}: splitCandidates required`)
        if (!['open', 'in-progress', 'resolved'].includes(entry.status)) fail(`${where}: invalid status`)
      }
    }
  }

  // 3. Persistent state writer/reader inventory.
  {
    const doc = m.state
    const entries = doc?.states
    if (!Array.isArray(entries) || !entries.length) fail('state: states missing')
    else {
      checkUniqueIds(entries, 'state')
      const statuses = new Set(doc.statuses)
      for (const entry of entries) {
        const where = `state:${entry.id}`
        if (!nonEmptyString(entry.domain)) fail(`${where}: domain missing`)
        if (!Array.isArray(entry.paths) || !entry.paths.length) fail(`${where}: paths missing`)
        checkModules(entry.writerModules, `${where}.writerModules`)
        checkModules(entry.readerModules, `${where}.readerModules`)
        if (!nonEmptyString(entry.mechanism)) fail(`${where}: mechanism missing`)
        if (!nonEmptyString(entry.evidence)) fail(`${where}: evidence missing`)
        if (!statuses.has(entry.status)) fail(`${where}: invalid status ${entry.status}`)
        const writers = entry.writerModules?.length ?? 0
        if (entry.status === 'single-owner' && writers !== 1) fail(`${where}: single-owner requires exactly one writer`)
        if (['partitioned-owners', 'locked-multi-module', 'multi-writer-unproven', 'offline-override', 'coordinated-cutover'].includes(entry.status) && writers < 2) fail(`${where}: ${entry.status} requires multiple writers`)
        if (entry.status === 'locked-multi-module' && !/lock/i.test(entry.mechanism)) fail(`${where}: locked-multi-module must document lock`)
      }
      const multi = entries.filter(entry => (entry.writerModules?.length ?? 0) > 1).map(entry => entry.id)
      if (!Array.isArray(doc.multiWriterStateIds) || !sameSet(doc.multiWriterStateIds, multi)) fail('state: multiWriterStateIds does not match states with more than one writer')
      const unresolved = entries.filter(entry => ['multi-writer-unproven', 'offline-override', 'locked-multi-module', 'coordinated-cutover'].includes(entry.status)).map(entry => entry.id)
      if (!Array.isArray(doc.unresolvedMultiWriterIds) || !sameSet(doc.unresolvedMultiWriterIds, unresolved)) fail('state: unresolvedMultiWriterIds does not match non-single-owner multi-writer states')
      for (const field of ['multiWriterStateIds', 'unresolvedMultiWriterIds']) {
        const dup = duplicateIds(doc[field] ?? [])
        if (dup.length) fail(`state: duplicate ${field} ${dup.join(',')}`)
      }
    }
  }

  // 4. Configuration sources/defaults/consumers and required domains.
  {
    const doc = m.config
    const entries = doc?.sources
    if (!Array.isArray(entries) || !entries.length) fail('config: sources missing')
    else {
      checkUniqueIds(entries, 'config')
      const statuses = new Set(doc.statuses)
      const ids = new Set(entries.map(entry => entry.id))
      for (const entry of entries) {
        const where = `config:${entry.id}`
        if (!nonEmptyString(entry.domain)) fail(`${where}: domain missing`)
        if (!nonEmptyString(entry.schema)) fail(`${where}: schema missing`)
        if (!Array.isArray(entry.sources) || !entry.sources.length) fail(`${where}: sources missing`)
        else for (const source of entry.sources) {
          checkModule(source?.module, `${where}.source`)
          if (!nonEmptyString(source?.symbol)) fail(`${where}: source symbol missing`)
        }
        if (!nonEmptyString(entry.defaults)) fail(`${where}: defaults missing`)
        checkModules(entry.consumers, `${where}.consumers`)
        if (!nonEmptyString(entry.evidence)) fail(`${where}: evidence missing`)
        if (!statuses.has(entry.status)) fail(`${where}: invalid status ${entry.status}`)
        if (typeof entry.duplicateSources !== 'boolean') fail(`${where}: duplicateSources must be boolean`)
      }
      const duplicate = entries.filter(entry => entry.duplicateSources).map(entry => entry.id)
      if (!Array.isArray(doc.knownDuplicateIds) || !sameSet(doc.knownDuplicateIds, duplicate)) fail('config: knownDuplicateIds does not match duplicateSources entries')
      const dup = duplicateIds(doc.knownDuplicateIds ?? [])
      if (dup.length) fail(`config: duplicate knownDuplicateIds ${dup.join(',')}`)
      if (!doc.requiredDomains || typeof doc.requiredDomains !== 'object') fail('config: requiredDomains missing')
      else for (const domain of ['life-decision-quota', 'qq-settings', 'memory-limits', 'model-routing', 'task-limits']) {
        const mapped = doc.requiredDomains[domain]
        if (!Array.isArray(mapped) || !mapped.length) fail(`config: required domain ${domain} missing`)
        else for (const id of mapped) if (!ids.has(id)) fail(`config: required domain ${domain} references unknown ${id}`)
      }
    }
  }

  // 5. Runtime resource registration/release inventory.
  {
    const doc = m.resources
    const entries = doc?.resources
    if (!Array.isArray(entries) || !entries.length) fail('resources: resources missing')
    else {
      checkUniqueIds(entries, 'resources')
      const kinds = new Set(doc.kinds), statuses = new Set(doc.statuses)
      for (const entry of entries) {
        const where = `resources:${entry.id}`
        checkModule(entry.ownerModule, where)
        if (!kinds.has(entry.kind)) fail(`${where}: invalid kind ${entry.kind}`)
        if (!nonEmptyString(entry.registration)) fail(`${where}: registration missing`)
        if (!nonEmptyString(entry.release)) fail(`${where}: release missing`)
        if (!nonEmptyString(entry.evidence)) fail(`${where}: evidence missing`)
        if (!statuses.has(entry.status)) fail(`${where}: invalid status ${entry.status}`)
      }
      const unresolved = entries.filter(entry => entry.status !== 'paired-static').map(entry => entry.id)
      if (!Array.isArray(doc.unresolvedResourceIds) || !sameSet(doc.unresolvedResourceIds, unresolved)) fail('resources: unresolvedResourceIds does not match non-paired entries')
      const dup = duplicateIds(doc.unresolvedResourceIds ?? [])
      if (dup.length) fail(`resources: duplicate unresolvedResourceIds ${dup.join(',')}`)
    }
  }

  // 6. Dynamic dependency and legacy path inventory.
  {
    const doc = m.legacy
    const dynamicEntries = doc?.dynamicLoads
    if (!Array.isArray(dynamicEntries)) fail('legacy: dynamicLoads missing')
    else {
      for (const entry of dynamicEntries) {
        checkModule(entry.from, 'legacy.dynamic.from')
        if (!nonEmptyString(entry.kind) || !nonEmptyString(entry.operand)) fail(`legacy.dynamic:${entry.from}: kind/operand missing`)
        if (!nonEmptyString(entry.fallback) || !nonEmptyString(entry.disposition)) fail(`legacy.dynamic:${entry.from}: fallback/disposition missing`)
      }
      if (dynamic) {
        const expected = dynamic.map(dynamicKey).sort()
        const actual = dynamicEntries.map(dynamicKey).sort()
        if (!sameSet(expected, actual)) fail(`legacy: dynamicLoads differ from AST dynamic sites expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`)
      }
    }
    const legacyEntries = doc?.legacyPaths
    if (!Array.isArray(legacyEntries) || !legacyEntries.length) fail('legacy: legacyPaths missing')
    else {
      checkUniqueIds(legacyEntries, 'legacy')
      const statuses = new Set(doc.legacyStatuses)
      for (const entry of legacyEntries) {
        const where = `legacy:${entry.id}`
        checkModules(entry.modules, `${where}.modules`)
        if (!nonEmptyString(entry.evidence)) fail(`${where}: evidence missing`)
        if (!nonEmptyString(entry.exitCondition)) fail(`${where}: exitCondition missing`)
        if (!statuses.has(entry.status)) fail(`${where}: invalid status ${entry.status}`)
      }
    }
  }

  // 7. Concrete split boundaries for historical cycles.
  // Open entries (planned-not-implemented) must exactly match current SCCs.
  // Completed entries (implemented) are history and are excluded from SCC matching;
  // their removed edges must be absent, new/retained edges must exist, and new modules must
  // already be present (and therefore classified) in the graph.
  // An empty cycles array is a valid proven zero-cycle state only when the current SCC list is
  // explicitly provided and also empty.
  {
    const doc = m.cycles
    const entries = doc?.cycles
    if (!Array.isArray(entries)) fail('cycles: cycles missing')
    else {
      checkUniqueIds(entries, 'cycles')
      const knownCycles = cycles ?? legacyCycles
      const openEntries = entries.filter(entry => entry?.status !== 'implemented')
      if (!entries.length && knownCycles == null) fail('cycles: current SCC list required to confirm zero-cycle state')
      if (entries.some(entry => entry?.status === 'implemented') && !Array.isArray(edges)) fail('cycles: implemented history requires AST edge list')
      // Fixed approved legacyCycles is the non-expandable upper bound. The editable manifest may only
      // shrink or clear open entries; new or enlarged open groups are rejected here as well.
      const openGroupKeys = []
      for (const entry of openEntries) {
        if (!Array.isArray(entry?.members) || !entry.members.length) continue
        openGroupKeys.push(JSON.stringify([...entry.members].sort()))
        if (!approvedLegacyCycles.some(group => entry.members.every(member => group.includes(member)))) {
          fail(`cycles:${entry?.id}: open cycle exceeds approved legacy upper bound`)
        }
      }
      if (duplicateIds(openGroupKeys).length) fail('cycles: duplicate open cycle member groups')
      if (knownCycles) {
        const current = knownCycles.map(group => JSON.stringify([...group].sort())).sort()
        const declared = openEntries.map(entry => JSON.stringify(Array.isArray(entry?.members) ? [...entry.members].sort() : [])).sort()
        if (!sameSet(current, declared)) fail(`cycles: manifest cycles differ from current legacy cycles current=${JSON.stringify(current)} declared=${JSON.stringify(declared)}`)
      }
      const edgeSet = edges ? new Set(edges.map(edge => JSON.stringify([edge.from, edge.to]))) : null
      const statuses = new Set(['planned-not-implemented', 'implemented'])
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') { fail('cycles: invalid entry'); continue }
        const where = `cycles:${entry.id}`
        if (!nonEmptyString(entry.id)) fail('cycles: entry id missing')
        const implemented = entry.status === 'implemented'
        if (!Array.isArray(entry.members) || entry.members.length < 2) fail(`${where}: members missing`)
        else for (const member of entry.members) { checkModule(member, where); if (!classified[member]) fail(`${where}: member unclassified ${member}`) }
        if (!statuses.has(entry.status)) fail(`${where}: invalid status ${entry.status}`)
        if (!Array.isArray(entry.compatibility) || !entry.compatibility.length || entry.compatibility.some(item => !nonEmptyString(item))) fail(`${where}: compatibility required`)
        const newNames = new Set()
        for (const mod of entry.newModules ?? []) {
          if (!nonEmptyString(mod?.name) || !/^dsh-(?:dafeiyu-life|onebot-qq)\/lib\/[a-z0-9-]+\.mjs$/.test(mod.name)) fail(`${where}: invalid new module name ${String(mod?.name)}`)
          else {
            newNames.add(mod.name)
            if (!layerSet.has(mod.layer)) fail(`${where}: invalid layer ${mod.layer}`)
            if (!Array.isArray(mod.exports) || !mod.exports.length) fail(`${where}: new module exports missing`)
            if (!nonEmptyString(mod.purpose)) fail(`${where}: new module purpose missing`)
            if (entry.status === 'planned-not-implemented' && nodeSet.has(mod.name)) fail(`${where}: planned module already present ${mod.name}`)
            if (implemented && !nodeSet.has(mod.name)) fail(`${where}: implemented module missing ${mod.name}`)
          }
        }
        if (!Array.isArray(entry.currentEdges) || !entry.currentEdges.length) fail(`${where}: currentEdges missing`)
        const currentEdgeKeys = new Set()
        for (const edge of entry.currentEdges ?? []) {
          const key = `${edge.from}->${edge.to}`
          if (!entry.members?.includes(edge.from) || !entry.members?.includes(edge.to)) fail(`${where}: current edge not inside members ${key}`)
          if (!Array.isArray(edge.symbols) || !edge.symbols.length) fail(`${where}: edge symbols missing ${key}`)
          if (!implemented && edgeSet && !edgeSet.has(JSON.stringify([edge.from, edge.to]))) fail(`${where}: current edge not in AST graph ${key}`)
          currentEdgeKeys.add(key)
        }
        if (!Array.isArray(entry.removedEdges) || !entry.removedEdges.length) fail(`${where}: removedEdges missing`)
        for (const edge of entry.removedEdges ?? []) {
          const key = `${edge.from}->${edge.to}`
          if (!currentEdgeKeys.has(key)) fail(`${where}: removed edge not in currentEdges ${key}`)
          if (implemented && edgeSet && edgeSet.has(JSON.stringify([edge.from, edge.to]))) fail(`${where}: removed edge still present in AST graph ${key}`)
        }
        if (!Array.isArray(entry.newEdges) || !entry.newEdges.length) fail(`${where}: newEdges missing`)
        for (const edge of entry.newEdges ?? []) {
          const key = `${edge.from}->${edge.to}`
          if (!Array.isArray(edge.symbols) || !edge.symbols.length) fail(`${where}: edge symbols missing ${key}`)
          if (!entry.members?.includes(edge.from) && !newNames.has(edge.from)) fail(`${where}: new edge source ${edge.from} not in members/newModules`)
          if (!entry.members?.includes(edge.to) && !newNames.has(edge.to)) fail(`${where}: new edge target ${edge.to} not in members/newModules`)
          if (implemented && edgeSet && !edgeSet.has(JSON.stringify([edge.from, edge.to]))) fail(`${where}: new edge missing from AST graph ${key}`)
        }
        if (!Array.isArray(entry.retainedEdges)) fail(`${where}: retainedEdges must be array (may be empty)`)
        for (const edge of entry.retainedEdges ?? []) {
          const key = `${edge.from}->${edge.to}`
          if (!currentEdgeKeys.has(key)) fail(`${where}: retained edge not in currentEdges ${key}`)
          if (implemented && edgeSet && !edgeSet.has(JSON.stringify([edge.from, edge.to]))) fail(`${where}: retained edge missing from AST graph ${key}`)
        }
        if (!Array.isArray(entry.invariants) || !entry.invariants.length) fail(`${where}: invariants missing`)
        if (!Array.isArray(entry.acceptance) || !entry.acceptance.length) fail(`${where}: acceptance missing`)
      }
    }
  }

  return { ok: errors.length === 0, errors, stats: {
    classified: Object.keys(classified).length,
    mixed: m.mixed?.modules?.length ?? 0,
    states: m.state?.states?.length ?? 0,
    multiWriterStates: m.state?.states?.filter(entry => (entry.writerModules?.length ?? 0) > 1).length ?? 0,
    configSources: m.config?.sources?.length ?? 0,
    duplicateConfigSources: m.config?.sources?.filter(entry => entry.duplicateSources).length ?? 0,
    resources: m.resources?.resources?.length ?? 0,
    unresolvedResources: m.resources?.resources?.filter(entry => entry.status !== 'paired-static').length ?? 0,
    legacyPaths: m.legacy?.legacyPaths?.length ?? 0,
    dynamicLoads: m.legacy?.dynamicLoads?.length ?? 0,
    cycleBoundaries: m.cycles?.cycles?.length ?? 0,
  } }
}

export function assertArchitectureManifests(input) {
  const result = validateArchitectureManifests(input)
  if (!result.ok) throw new Error('architecture manifest regression: ' + JSON.stringify(result.errors.slice(0, 30)) + ` (total ${result.errors.length})`)
  return result
}

// Single release AST architecture gate shared by scripts/verify-patch-apply.mjs and tests.
// Allowance = manifest open cycles intersected with fixed approved legacyCycles (shrink/clear allowed,
// add/expand and completed-cycle recurrence rejected). Both graph and manifest gates must pass.
export function enforceReleaseArchitecture(graph, { classifiedMap = defaultClassified, manifests = loadArchitectureManifests() } = {}) {
  const openCycles = openLegacyCycles(manifests)
  if (!Array.isArray(openCycles)) {
    throw new Error('AST release dependency regression: ' + JSON.stringify({ cycles: ['open cycle manifest missing or invalid'] }))
  }
  const allowedCycles = boundLegacyCycles(openCycles, approvedLegacyCycles)
  const regressions = architectureRegressions(graph, allowedCycles)
  enforceReleaseGraph(graph, allowedCycles)
  const manifestResult = assertArchitectureManifests({
    classified: classifiedMap, nodes: graph.nodes, edges: graph.edges, dynamic: graph.dynamic,
    cycles: graph.cycles, legacyCycles: approvedLegacyCycles, manifests,
  })
  return { openCycles, allowedCycles, regressions, manifests: manifestResult }
}
