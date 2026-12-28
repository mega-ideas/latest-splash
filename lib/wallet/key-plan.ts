/**
 * The keys of a business wallet, and what each may do (Sky, 28 Dec 2026).
 *
 * Every business wallet is meant to have three keys:
 *
 *   one owner          the owner's own key, their spare, and a backup key that
 *                      somebody else keeps (their lawyer, CFO or custodian)
 *   two owners or more each owner's key, and the backup key
 *
 * The owners pay without the others. The spare and the backup key are there for
 * one thing: putting a new key in the place of a lost one. The weights say it:
 *
 *   one owner                 owner 2, spare 1, backup 1, limit 2
 *   two owners or more        every owner 1, backup 1, limit = how many owners sign (2 unless they chose more)
 *   any owner may sign alone  every owner 2, backup 1, limit 2
 *
 * So no backup key ever reaches the limit by itself, and the owners always reach
 * it without one. The contract refuses anything else (`business_account::assert_signers`,
 * abort codes 62 and 63); `backupRuleBroken` says the same here first. What the contract cannot
 * see is who holds which key, so this plan never puts in two keys that other
 * people keep: together they could reach the limit.
 *
 * Pure and client-safe.
 */

/** A backup key's id where a signer is named by who they are. No person's id starts like this. */
const BACKUP_PREFIX = 'bk_';
/** The place of a key that is lost, in the wallet that is being left. Nobody is asked to sign with it. */
const REPLACED_PREFIX = 'old_';

export const isBackupSigner = (id: string): boolean => id.startsWith(BACKUP_PREFIX);
export const isReplacedSigner = (id: string): boolean => id.startsWith(REPLACED_PREFIX);
export const isOwnerSigner = (id: string): boolean => !isBackupSigner(id) && !isReplacedSigner(id);
export const replacedSignerId = (userId: string): string => `${REPLACED_PREFIX}${userId}`;

/** `spare`: the owner keeps it, on another device. `holder`: somebody else keeps it. */
export type BackupKind = 'spare' | 'holder';
export type BackupMember = { id: string; kind: BackupKind; ownerUserId: string; publicKey: string };

export type KeyPlan = { ownerWeight: number; threshold: number; backups: BackupMember[] };

/**
 * How much each key counts. `asked` is how many owners must sign (2 unless
 * they chose otherwise, 1 for a business with one owner). A spare goes in only
 * for a business with one owner: with more, an owner and their own spare would
 * be two signatures from one person.
 */
export function planKeys(input: { ownerIds: readonly string[]; asked?: number; backups: readonly BackupMember[] }): KeyPlan {
  const asked = input.asked ?? Math.min(2, input.ownerIds.length);
  const only = input.ownerIds.length === 1 ? input.ownerIds[0] : null;
  const holder = input.backups.find((b) => b.kind === 'holder');
  const spare = only ? input.backups.find((b) => b.kind === 'spare' && b.ownerUserId === only) : undefined;
  const backups = [spare, holder].filter((b): b is BackupMember => b !== undefined);
  if (backups.length === 0) return { ownerWeight: 1, threshold: asked, backups };
  return asked === 1 ? { ownerWeight: 2, threshold: 2, backups } : { ownerWeight: 1, threshold: asked, backups };
}

type Weighted = { userId: string; weight: number };

/** Why the contract would refuse these keys, or null. */
export function backupRuleBroken(members: readonly Weighted[], threshold: number): 'backup_signs_alone' | 'owners_need_backup' | null {
  if (members.some((m) => isBackupSigner(m.userId) && m.weight >= threshold)) return 'backup_signs_alone';
  const owners = members.filter((m) => !isBackupSigner(m.userId)).reduce((sum, m) => sum + m.weight, 0);
  return owners >= threshold ? null : 'owners_need_backup';
}

/** Whether the other keys can still sign when this one is lost. */
export function canReplace(members: readonly Weighted[], threshold: number, lostUserId: string): boolean {
  return members.filter((m) => m.userId !== lostUserId && !isReplacedSigner(m.userId)).reduce((sum, m) => sum + m.weight, 0) >= threshold;
}

/** The limit and the signatures so far, counted in people: an owner whose key weighs 2 is still one signature. */
export function signatureCount(signers: ReadonlyArray<Weighted & { signed: boolean }>, threshold: number): { needed: number; signed: number } {
  const owners = signers.filter((s) => isOwnerSigner(s.userId));
  const weight = owners[0]?.weight ?? 1;
  const each = owners.every((o) => o.weight === weight) ? weight : 1;
  const signed = signers.filter((s) => s.signed).reduce((sum, s) => sum + s.weight, 0);
  const needed = Math.ceil(threshold / each);
  return { needed, signed: signed >= threshold ? needed : Math.min(needed - 1, Math.floor(signed / each)) };
}

/** How many owners must sign, said back from a wallet's own weights (1 when any owner signs alone). */
export function ownersAsked(members: readonly Weighted[], threshold: number): number {
  return signatureCount(members.map((m) => ({ ...m, signed: false })), threshold).needed;
}
