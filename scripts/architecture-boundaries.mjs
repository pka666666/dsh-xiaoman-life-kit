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
 'dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/life-passive-observation-source.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs':'channel',
 // T01 2026-12-30 第二批：OneBot 渠道包（模块头/导出接口/AST 调用者核对，见 docs/T01_ARCHITECTURE_AUDIT_20261230.md）
 'dsh-onebot-qq/lib/ask-foreground.js':'channel',
 'dsh-onebot-qq/lib/ask-tool.js':'channel',
 'dsh-onebot-qq/lib/async-task-runner.js':'behavior-application',
 'dsh-onebot-qq/lib/bystander.js':'channel',
 'dsh-onebot-qq/lib/card-relay.js':'channel',
 'dsh-onebot-qq/lib/chat-tails.js':'channel',
 'dsh-onebot-qq/lib/chat.js':'channel',
 'dsh-onebot-qq/lib/commands.js':'channel',
 'dsh-onebot-qq/lib/connection.js':'channel',
 'dsh-onebot-qq/lib/correction-cancel.js':'channel',
 'dsh-onebot-qq/lib/cq.js':'channel',
 'dsh-onebot-qq/lib/deferred.js':'channel',
 'dsh-onebot-qq/lib/errors.js':'infra',
 'dsh-onebot-qq/lib/gif-sheet.js':'channel',
 'dsh-onebot-qq/lib/health.js':'observability',
 'dsh-onebot-qq/lib/image-shrink.js':'channel',
 'dsh-onebot-qq/lib/inbound-queue.js':'channel',
 'dsh-onebot-qq/lib/inject.js':'observability',
 'dsh-onebot-qq/lib/interim.js':'channel',
 'dsh-onebot-qq/lib/media.js':'channel',
 'dsh-onebot-qq/lib/napcat-api.js':'runtime-config',
 'dsh-onebot-qq/lib/notices.js':'channel',
 'dsh-onebot-qq/lib/poke.js':'channel',
 'dsh-onebot-qq/lib/qq-faces.js':'channel',
 'dsh-onebot-qq/lib/question-answer.js':'channel',
 'dsh-onebot-qq/lib/record.js':'observability',
 'dsh-onebot-qq/lib/ref.js':'observability',
 'dsh-onebot-qq/lib/settings-remote.js':'runtime-config',
 'dsh-onebot-qq/lib/split.js':'channel',
 'dsh-onebot-qq/lib/stt.js':'channel',
 'dsh-onebot-qq/lib/t2i/canvas.js':'channel',
 'dsh-onebot-qq/lib/t2i/elements.js':'channel',
 'dsh-onebot-qq/lib/t2i/fonts.js':'channel',
 'dsh-onebot-qq/lib/t2i/index.js':'channel',
 'dsh-onebot-qq/lib/t2i/measure.js':'channel',
 'dsh-onebot-qq/lib/t2i/parser.js':'channel',
 'dsh-onebot-qq/lib/task-profile.js':'behavior-application',
 'dsh-onebot-qq/lib/task-workspace.js':'infra',
 'dsh-onebot-qq/lib/trace.js':'observability',
 // T01 2026-12-30 第二批：Life（含首批提案中复核通过的模块，只使用既有 11 个层名）
 'dsh-dafeiyu-life/lib/durable-file-lock.mjs':'infra',
 'dsh-dafeiyu-life/lib/context-budget.mjs':'infra',
 'dsh-dafeiyu-life/lib/cold-restore-fence.mjs':'infra',
 'dsh-dafeiyu-life/lib/instance-shutdown.mjs':'infra',
 'dsh-dafeiyu-life/lib/storage-layout.mjs':'infra',
 'dsh-dafeiyu-life/lib/state.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/life-action-protocol.mjs':'behavior-kernel',
 'dsh-dafeiyu-life/lib/life-settings-control.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/interaction-privacy.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/claim-provenance.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/model-failure-diagnostics.mjs':'observability',
 'dsh-dafeiyu-life/lib/model-routing.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/model-task-usage.mjs':'observability',
 'dsh-dafeiyu-life/lib/recall-request.mjs':'runtime-contract',
 'dsh-dafeiyu-life/lib/account-memory-boundary.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/owner-contact-policy.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/mentions.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/friend-relationships.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/life-pace-policy.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/backup-directory.mjs':'infra',
 'dsh-dafeiyu-life/lib/http-json-body.mjs':'infra',
 'dsh-dafeiyu-life/lib/uid-labels.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/dm-delta.mjs':'channel',
 'dsh-dafeiyu-life/lib/favorite-style.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/social-tier.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/social-person-identity.mjs':'channel',
 'dsh-dafeiyu-life/lib/life-public-capabilities.mjs':'channel',
 'dsh-dafeiyu-life/lib/life-public-metadata.mjs':'channel',
 'dsh-dafeiyu-life/lib/life-public-read-coalescer.mjs':'infra',
 'dsh-dafeiyu-life/lib/life-home-feed-evidence.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/life-episode-value.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/conversation-topic-state.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/local-life-source.mjs':'channel',
 'dsh-dafeiyu-life/lib/local-owner-contact-scope.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/life-willingness-scope.mjs':'runtime-identity',
 'dsh-dafeiyu-life/lib/todo-lineage.mjs':'behavior-kernel',
 'dsh-dafeiyu-life/lib/video-launch-reason.mjs':'observability',
 'dsh-dafeiyu-life/lib/life-planner-status.mjs':'observability',
 'dsh-dafeiyu-life/lib/vision-production-status.mjs':'observability',
 'dsh-dafeiyu-life/lib/life-management-events.mjs':'observability',
 'dsh-dafeiyu-life/lib/private-conversation-limits.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/active-recall-contract.mjs':'runtime-contract',
 'dsh-dafeiyu-life/lib/owner-dm-preferences.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/bv-to-av.mjs':'channel',
 'dsh-dafeiyu-life/lib/bili-content-ref.mjs':'channel',
 'dsh-dafeiyu-life/lib/life-public-discussion-window.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/social-autonomy-contract.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/video-scene-cues.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/comment-meme-prompt.mjs':'channel',
 'dsh-dafeiyu-life/lib/comment-meme-rules.mjs':'runtime-config',
 'dsh-dafeiyu-life/lib/comment-root-resolver.mjs':'channel',
 'dsh-dafeiyu-life/lib/dm-life-readiness.mjs':'behavior-application',
 'dsh-dafeiyu-life/lib/dm-context-retention.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/dm-detail-singleflight.mjs':'infra',
 'dsh-dafeiyu-life/lib/notification-receive-lifecycle.mjs':'channel',
 'dsh-dafeiyu-life/lib/life-shared-link-policy.mjs':'privacy-policy',
 'dsh-dafeiyu-life/lib/network-poll-backoff.mjs':'infra',
 'dsh-dafeiyu-life/lib/runtime-controls.mjs':'runtime-config',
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
