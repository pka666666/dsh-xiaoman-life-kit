// T14 固定体验/性能采样夹具生成器（仅测试/脚本使用）。
// 全部为受控离线合成样本：不调用模型、不访问网络、不含聊天正文或任务机密、不产生真实费用。
export const T14_FIXTURE_NOTE = '受控离线模拟采样夹具：不调用模型、不发网络；不是真实 Host、真实渠道、真实模型或真实账单数据。'

const usage = (i, o, r = 0, w = 0) => ({
  uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w, totalTokens: i + o + r + w,
})
const call = (at, kind, extra = {}) => ({
  at, kind, effectiveAction: false, stateChanged: false, retry: false, retryWithNewInfo: false,
  contextFingerprint: null, planHash: null, repeatedContextTokens: 0,
  usageStatus: 'reported', usage: usage(0, 0), ...extra,
})
const sample = (sampleId, purpose, scenario, receivedAt, extra = {}) => ({
  kind: 't14-request-sample', schema: 1, sampleId, purpose, scenario,
  evidence: 'controlled-simulation', receivedAt, clarificationMs: 0,
  taskCompletedAt: null, deliveredAt: null, quality: 'verified-pass',
  model: { tier: 'standard', reasoningEffort: 'medium' }, calls: [], ...extra,
})

/** 基线/候选固定样本：候选在保持模型档位与多数质量的同时，移除受控注入的重复上下文、重复规划、无效重试、空转并缩短时间；
 * 另注入一个任务质量退化样本（s06），用于验证“质量退化不得计为收益”。 */
export function buildT14SampleDoc(variant = 'baseline') {
  if (!['baseline', 'candidate'].includes(variant)) throw Error('unknown T14 fixture variant: ' + variant)
  const candidate = variant === 'candidate'
  const samples = [
    sample('s01', 'chat', 'daily-chat', 1000, {
      taskCompletedAt: candidate ? 1200 : 1300, deliveredAt: candidate ? 1250 : 1400,
      calls: candidate ? [
        call(1050, 'response', { effectiveAction: true, stateChanged: true, contextFingerprint: 'c01', planHash: 'p01', usage: usage(100, 20) }),
      ] : [
        call(1100, 'planning', { contextFingerprint: 'c01', planHash: 'p01', usage: usage(100, 10) }),
        call(1200, 'response', { effectiveAction: true, stateChanged: true, contextFingerprint: 'c01', planHash: 'p01', repeatedContextTokens: 120, usage: usage(120, 20) }),
      ],
    }),
    sample('s02', 'task', 'make-list', 2000, {
      taskCompletedAt: candidate ? 2600 : 3400, deliveredAt: candidate ? 2800 : 3600,
      calls: candidate ? [
        call(2050, 'task-step', { effectiveAction: true, stateChanged: true, contextFingerprint: 't02', planHash: 'p03', usage: usage(60, 30) }),
        call(2300, 'task-step', { stateChanged: true, contextFingerprint: 't03', planHash: 'p03', usage: usage(40, 20) }),
      ] : [
        call(2100, 'planning', { contextFingerprint: 't01', planHash: 'p02', usage: usage(150, 20) }),
        call(2200, 'planning', { contextFingerprint: 't01', planHash: 'p02', repeatedContextTokens: 150, usage: usage(150, 20) }),
        call(2300, 'task-step', { retry: true, retryWithNewInfo: false, contextFingerprint: 't01', usage: usage(80, 5) }),
        call(2400, 'task-step', { effectiveAction: true, stateChanged: true, contextFingerprint: 't02', planHash: 'p03', usage: usage(60, 30) }),
      ],
    }),
    sample('s03', 'task', 'missing-input', 4000, {
      clarificationMs: 500,
      taskCompletedAt: 5000, deliveredAt: 5100,
      calls: [
        call(4050, 'response', { contextFingerprint: 'a01', usage: usage(40, 10) }),
        call(candidate ? 4550 : 4650, 'task-step', { effectiveAction: true, stateChanged: true, contextFingerprint: 'a02', usage: usage(50, 20) }),
      ],
    }),
    sample('s04', 'memory', 'recall-explicit', 6000, {
      calls: candidate ? [
        call(6030, 'memory', { effectiveAction: true, stateChanged: true, contextFingerprint: 'm02', planHash: 'p05', usage: usage(30, 8) }),
      ] : [
        call(6050, 'memory', { retry: true, retryWithNewInfo: false, contextFingerprint: 'm01', planHash: 'p04', usageStatus: 'not-reported', usage: null }),
        call(6150, 'memory', { effectiveAction: true, stateChanged: true, contextFingerprint: 'm02', planHash: 'p04', usage: usage(30, 8) }),
      ],
    }),
    sample('s05', 'life', 'autonomous-radio', 7000, {
      calls: candidate ? [
        call(7050, 'background', { contextFingerprint: 'b01', planHash: 'l01', usage: usage(120, 30) }),
      ] : [
        call(7050, 'background', { contextFingerprint: 'b01', planHash: 'l01', usage: usage(120, 30) }),
        call(7200, 'background', { contextFingerprint: 'b01', planHash: 'l01', repeatedContextTokens: 120, usage: usage(120, 30) }),
      ],
    }),
    sample('s06', 'task', 'task-edit', 8000, {
      quality: candidate ? 'fail' : 'verified-pass',
      taskCompletedAt: candidate ? 8600 : 8400, deliveredAt: candidate ? 8700 : 8500,
      calls: candidate ? [
        call(8050, 'task-step', { effectiveAction: true, stateChanged: true, contextFingerprint: 'e01', planHash: 'e01', usage: usage(70, 10) }),
        call(8300, 'response', { contextFingerprint: 'e02', usage: usage(20, 5) }),
      ] : [
        call(8100, 'task-step', { effectiveAction: true, stateChanged: true, contextFingerprint: 'e01', planHash: 'e01', usage: usage(70, 15) }),
      ],
    }),
    sample('s07', 'life', 'quiet-no-share', 9000, {
      calls: [
        call(9050, 'background', { contextFingerprint: 'q01', planHash: 'q01', usage: usage(50, 5) }),
      ],
    }),
  ]
  return {
    kind: 't14-experience-samples',
    schema: 1,
    evidence: 'controlled-simulation',
    note: T14_FIXTURE_NOTE,
    variant,
    samples,
  }
}

/** 隐藏方案名称的配对体验判断（每维 2 对，留一对证据不足的示例）。 */
export function buildT14JudgmentDoc() {
  return {
    kind: 't14-experience-judgments',
    schema: 1,
    label: 'hidden-paired',
    judgments: [
      { pairId: 'pair-01', dimension: 'continuity', preferred: 'tie', blinded: true },
      { pairId: 'pair-02', dimension: 'continuity', preferred: 'right', blinded: true },
      { pairId: 'pair-01', dimension: 'subjectivity', preferred: 'left', blinded: true },
      { pairId: 'pair-02', dimension: 'subjectivity', preferred: 'insufficient', blinded: true },
      { pairId: 'pair-01', dimension: 'tact', preferred: 'tie', blinded: true },
      { pairId: 'pair-02', dimension: 'tact', preferred: 'tie', blinded: true },
      { pairId: 'pair-01', dimension: 'identity', preferred: 'right', blinded: true },
      { pairId: 'pair-02', dimension: 'identity', preferred: 'right', blinded: true },
      { pairId: 'pair-01', dimension: 'task-presence', preferred: 'tie', blinded: true },
      { pairId: 'pair-02', dimension: 'task-presence', preferred: 'insufficient', blinded: true },
    ],
  }
}
