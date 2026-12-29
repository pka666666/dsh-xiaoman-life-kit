// Narrow, explicitly classified boundaries from design book 04 §1.2.
// Unclassified legacy modules remain pending review; never infer their layer by name.
export const classified = Object.freeze({
 'dsh-onebot-qq/lib/prompt-paths.js':'infra',
 'dsh-onebot-qq/lib/prompt-setup.js':'channel',
 'dsh-onebot-qq/lib/prompt.js':'channel',
 'dsh-onebot-qq/lib/group-availability.js':'channel',
 'dsh-onebot-qq/lib/group-followup.js':'channel',
 'dsh-onebot-qq/lib/group-vision.js':'channel',
 'dsh-onebot-qq/lib/group-send-recovery.js':'channel',
 'dsh-onebot-qq/lib/group-sticker.js':'channel',
 'dsh-onebot-qq/lib/group-topic.js':'channel',
 'dsh-onebot-qq/lib/reload-doctor.js':'infra',
 'dsh-onebot-qq/lib/stream-first-reply.js':'channel',
 'dsh-dafeiyu-life/lib/life-evidence-contrast.mjs':'behavior-application',
 'dsh-onebot-qq/lib/foreground-usage.js':'observability',
 'shared/qq-bridge-channel.mjs':'bridge-protocol',
 'shared/runtime-context.mjs':'runtime-contract',
 'dsh-onebot-qq/lib/qq-bridge-channel.mjs':'bridge-protocol',
 'dsh-dafeiyu-life/lib/qq-bridge-channel.mjs':'bridge-protocol',
 'dsh-onebot-qq/lib/qq-agreement-owner-turn.js':'channel',
 'dsh-onebot-qq/lib/qq-owner-agreement-tool.js':'channel',
 'dsh-onebot-qq/lib/xiaoman-qq-authority.js':'runtime-identity',
 'dsh-dafeiyu-life/lib/config-precedence.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/life-quota-policy.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/life-settings-projection.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/life-private-policy.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/identity-memory-store.mjs':'memory-kernel',
 'dsh-dafeiyu-life/lib/life-agreement-kernel.mjs':'behavior-kernel',
 'dsh-dafeiyu-life/lib/life-agreement-application.mjs':'behavior-application',
 'dsh-onebot-qq/lib/bridge.js':'channel',
 'dsh-onebot-qq/lib/inbound.js':'channel',
 'dsh-onebot-qq/lib/outbound.js':'channel',
 'dsh-dafeiyu-life/lib/autonomous-planner.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/owner-dm-agent.mjs':'behavior-application',
 'dsh-onebot-qq/lib/tools.js':'channel',
 'dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs':'channel',
})
export function boundaryViolations(graph, layers=classified) {
 return graph.edges.filter(({from,to})=>{
   const a=layers[from], b=layers[to]
   return (from.startsWith('shared/') && !to.startsWith('shared/'))
     || (a==='channel' && b==='memory-kernel')
     || (['behavior-kernel','memory-kernel'].includes(a) && b==='bridge-protocol')
     || (a==='memory-kernel' && ['channel','behavior-application','behavior-kernel'].includes(b))
     || (a==='behavior-kernel' && ['channel','memory-kernel','behavior-application'].includes(b))
 })
}
export function addedCyclePairs(before,after) {
 const pairs=groups=>new Set(groups.flatMap(g=>g.flatMap((a,i)=>g.slice(i).map(b=>JSON.stringify([a,b].sort())))))
 const old=pairs(before)
 return [...pairs(after)].filter(p=>!old.has(p)).map(p=>JSON.parse(p))
}

 // Observed in Windows CI #856, not an approval of legacy cycles.
export const legacyCycles = Object.freeze([
 ['dsh-dafeiyu-life/lib/cold-state-snapshot.mjs','dsh-dafeiyu-life/lib/portable-disaster-queue.mjs','dsh-dafeiyu-life/lib/storage-migration-queue.mjs'],
 ['dsh-dafeiyu-life/lib/storage-location.mjs','dsh-dafeiyu-life/lib/storage-vision-cache-access.mjs'],
].map(Object.freeze))
export function architectureRegressions(graph) {
 return { forbidden: boundaryViolations(graph), expandedCycles: addedCyclePairs(legacyCycles, graph.cycles) }
}

// Classification is coverage evidence, not approval of unknown modules.
export function classificationCoverage(nodes, layers=classified) {
 const present=new Set(nodes)
 return {
  classified:nodes.filter(node=>Object.hasOwn(layers,node)).map(node=>({node,layer:layers[node]})),
  unclassified:nodes.filter(node=>!Object.hasOwn(layers,node)),
  missingClassified:Object.keys(layers).filter(node=>!present.has(node)),
 }
}

// Observed sites, not approvals. Permit removal but no additional computed loads.
const observedLoads = [
 ['dsh-dafeiyu-life/lib/hostdeps.mjs','import','url'],
 ['dsh-dafeiyu-life/selfcheck.mjs','import','TemplateLiteral'],
 ['dsh-onebot-qq/lib/client.js','require','HOST_PRIMITIVES_ID'],
 ['dsh-onebot-qq/lib/gif-sheet.js','require','name'],
]
export function enforceReleaseGraph(graph) {
 const remaining = new Set(observedLoads.map(pair=>JSON.stringify(pair)))
 const unexpectedLoads = graph.dynamic.filter(({from,kind,operand})=>!remaining.delete(JSON.stringify([from,kind,operand])))
 const {missingClassified} = classificationCoverage(graph.nodes)
 const failures = {...architectureRegressions(graph), unresolved:graph.unresolved, missingClassified, unexpectedLoads}
 if (Object.values(failures).some(items=>items.length))
   throw new Error('AST release dependency regression: '+JSON.stringify(failures))
}
