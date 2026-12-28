/** Canonical Life model-decision and social-attention quota policy.
 * Keep the two budgets independent: changing one must never widen the other.
 */
export const LIFE_DECISION_QUOTA = Object.freeze({ min: 0, max: 500, default: 24 })
export const SOCIAL_ATTENTION_QUOTA = Object.freeze({ min: 0, max: 288, default: 288, runtimeFallback: 24 })

export function normalizeLifeDecisionQuota(value, fallback = LIFE_DECISION_QUOTA.default) {
  const n = Number(value)
  return Number.isSafeInteger(n)
    ? Math.max(LIFE_DECISION_QUOTA.min, Math.min(LIFE_DECISION_QUOTA.max, n))
    : fallback
}

export function normalizeSocialAttentionQuota(value, fallback = SOCIAL_ATTENTION_QUOTA.default) {
  const n = Number(value)
  return Number.isSafeInteger(n)
    ? Math.max(SOCIAL_ATTENTION_QUOTA.min, Math.min(SOCIAL_ATTENTION_QUOTA.max, n))
    : fallback
}

export function validateLifeDecisionQuota(value, { min = 1 } = {}) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
      value < min || value > LIFE_DECISION_QUOTA.max) {
    throw Error(`每日模型额度必须为 ${min}～${LIFE_DECISION_QUOTA.max} 的整数`)
  }
  return value
}
