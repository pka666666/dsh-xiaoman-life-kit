/** Pure descriptor builder for the narrow QQ owner-agreement tool.
 * Kept independent of DSH packages so its contract can be tested offline.
 */
export function buildOwnerAgreementTool({ spec, invoke } = {}) {
  if (!spec || spec.name !== 'dafeiyu_owner_agreement' ||
      typeof spec.description !== 'string' || !spec.parameters ||
      typeof invoke !== 'function') return null;
  return Object.freeze({
    ...spec,
    async execute(args, exec) {
      return invoke(args, exec?.agent, { signal: exec?.signal });
    },
  });
}
