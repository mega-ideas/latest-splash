/**
 * What happens to the business wallet if one owner loses a passkey, said on the
 * Wallet page before it happens. Splashz holds no key, so nobody can bring one
 * back: only the other signers can replace it (business-multisig.ts: two owners
 * sign by default, so from three owners on, one may be lost).
 */
export type LostPasskey = { safe: boolean; text: string };

export function lostPasskey(signers: { threshold: number; totalWeight: number; members: ReadonlyArray<{ weight: number }> }): LostPasskey {
  const most = Math.max(0, ...signers.members.map((m) => m.weight));
  if (signers.totalWeight - most >= signers.threshold) {
    return { safe: true, text: 'If one of you loses a passkey, the others can still sign. Replace it the same day: that owner makes a new passkey, then press Change who signs.' };
  }
  const start = signers.members.length === 1 ? 'If your passkey is lost' : 'If one of these passkeys is lost';
  return { safe: false, text: `${start}, no money can leave this wallet again, and Splashz cannot bring the passkey back. With three owners, one lost passkey never locks your money: invite them under Settings, Team, then press Change who signs.` };
}
