/**
 * What happens to the business wallet if one owner loses a passkey, said on the
 * Wallet page before it happens. Splashz holds no key, so nobody can bring one
 * back: only the keys that are left can put a new one in its place. From three
 * owners on they can by themselves; with one or two owners it takes the backup
 * keys (lib/wallet/key-plan.ts), whose weight is in `totalWeight`.
 */
export type LostPasskey = { safe: boolean; text: string };

export function lostPasskey(signers: { threshold: number; totalWeight: number; members: ReadonlyArray<{ weight: number }>; backups?: readonly unknown[] }): LostPasskey {
  const most = Math.max(0, ...signers.members.map((m) => m.weight));
  const backups = signers.backups?.length ?? 0;
  if (backups > 0) {
    if (signers.totalWeight - most >= signers.threshold) return { safe: true, text: 'If a passkey is lost, say so under Settings, Security, Lost or changed key. The keys that are left put a new one in its place.' };
    return { safe: false, text: 'If your passkey is lost, your backup key alone cannot bring it back. Make a spare key too, under Settings, Security.' };
  }
  if (signers.totalWeight - most >= signers.threshold) {
    return { safe: true, text: 'If one of you loses a passkey, the others can still sign. Replace it the same day: that owner makes a new passkey, then press Change who signs.' };
  }
  const start = signers.members.length === 1 ? 'If your passkey is lost' : 'If one of these passkeys is lost';
  return { safe: false, text: `${start}, no money can leave this wallet again, and Splashz cannot bring the passkey back. With three owners, one lost passkey never locks your money: invite them under Settings, Team, then press Change who signs.` };
}
