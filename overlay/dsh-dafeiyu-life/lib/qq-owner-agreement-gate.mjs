/** Pure fail-closed gate for the QQ -> Life owner-agreement bridge. */
export function createQQOwnerAgreementGate({ isEnabled, isClosed, getOwnerId, isOwnerChat, apply } = {}) {
  const denied = () => ({ ok: false, reason: 'owner-agreement-context-unavailable' });
  return function applyOwnerAgreement(args, ownerTurn, {signal}={}) {
    try {
      if(signal?.aborted)return denied()
      const owner = typeof getOwnerId === 'function' ? String(getOwnerId() || '') : '';
      if (typeof isEnabled !== 'function' || isEnabled() !== true ||
          typeof isClosed !== 'function' || isClosed() === true ||
          typeof apply !== 'function' || typeof isOwnerChat !== 'function' ||
          typeof ownerTurn !== 'function' || ownerTurn.mode !== 'life' ||
          ownerTurn.channel !== 'qq' || !ownerTurn.messageId ||
          typeof ownerTurn.request !== 'string' || !owner || signal?.aborted ||
          String(ownerTurn.ownerId || '') !== owner ||
          isOwnerChat('private:' + owner) !== true || ownerTurn() !== true) return denied();
      return signal?.aborted?denied():apply(args, ownerTurn, {signal});
    } catch { return denied(); }
  };
}
