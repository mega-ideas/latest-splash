/**
 * Backup keys (Sky, 28 Dec 2026): the third key every business wallet should
 * have. What each may do is lib/wallet/key-plan.ts; this keeps the list.
 *
 * Making one puts it in no wallet. The owners do that with their own signatures,
 * when the wallet is created or when its keys change, and the contract checks it
 * again. Only the public half ever reaches Splashz. The key must sign once
 * before it is saved, so a key that does not work is found the day it is made.
 *
 * One live key of each kind: the business has one with somebody else, and a sole
 * owner has one spare. A new one retires the one before it. A retired key keeps
 * its row, because the wallet holds it until the change is signed.
 */
import { randomUUID } from 'node:crypto';

import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { suiAddressForPasskey } from '../auth/passkey.ts';
import { memberships, passkeyCredentials, walletBackupKeys } from '../db/schema.ts';
import { HOLDER_NAME_MAX, backupKeyName, isHolderRole } from '../wallet/backup-words.ts';
import type { BackupKind, BackupMember } from '../wallet/key-plan.ts';
import { plainText } from '../approve/plain-text.ts';
import { proveKey } from './key-proof.ts';
import type { PasskeyAnswer, PasskeyRefusal } from './passkey-confirm.ts';
import { inTransaction } from './team-admin.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';
import type { OwnersMessage } from './owners-notifier.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type BackupKeyRow = typeof walletBackupKeys.$inferSelect;
export type BackupKeyDeps = { db: DrizzleDb; rpId: string; now: () => Date; tellOwners: (message: OwnersMessage) => Promise<unknown> };

const refuse = (status: number, code: string, error: string): PasskeyRefusal => ({ ok: false, status, code, error });
class LostTheRace extends Error {}

export const KEYS_PATH = '/dashboard/settings/security#backup-key';

/** Every backup key of this business, retired ones included, newest first. */
export async function listBackupKeys(db: DrizzleDb, orgId: string): Promise<BackupKeyRow[]> {
  const rows = await db.select().from(walletBackupKeys).where(eq(walletBackupKeys.orgId, orgId));
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The live ones, as the wallet's plan takes them. A key made for another site cannot sign here, so it is not offered. */
export async function backupMembers(db: DrizzleDb, orgId: string, rpId: string): Promise<BackupMember[]> {
  const rows = await db.select().from(walletBackupKeys).where(and(eq(walletBackupKeys.orgId, orgId), eq(walletBackupKeys.rpId, rpId), isNull(walletBackupKeys.retiredAt)));
  return rows.map((r) => ({ id: r.id, kind: r.kind, ownerUserId: r.ownerUserId, publicKey: r.publicKey }));
}

/** Names for the backup keys a wallet holds, by id. */
export async function backupKeysById(db: DrizzleDb, orgId: string, ids: readonly string[]): Promise<Map<string, BackupKeyRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(walletBackupKeys).where(and(eq(walletBackupKeys.orgId, orgId), inArray(walletBackupKeys.id, [...ids])));
  return new Map(rows.map((r) => [r.id, r]));
}

export type NewBackupKey = { kind: unknown; holderName: unknown; holderRole: unknown; publicKey: unknown; credentialId: unknown };

export async function makeBackupKey(
  deps: BackupKeyDeps,
  input: { orgId: string; userId: string; userName: string; key: NewBackupKey; answer: PasskeyAnswer },
): Promise<{ ok: true; id: string } | PasskeyRefusal> {
  const { db, rpId } = deps;
  const kind = input.key.kind;
  if (kind !== 'spare' && kind !== 'holder') return refuse(400, 'bad_kind', 'Say which key this is.');
  const holderName = kind === 'holder' ? plainText(String(input.key.holderName ?? ''), HOLDER_NAME_MAX + 1).trim() : null;
  if (kind === 'holder' && (!holderName || holderName.length < 2 || holderName.length > HOLDER_NAME_MAX)) return refuse(400, 'holder_name', 'Write the name of the person who keeps this key.');
  const holderRole = kind === 'holder' ? input.key.holderRole : null;
  if (kind === 'holder' && !isHolderRole(holderRole)) return refuse(400, 'holder_role', 'Choose who this person is.');
  const credentialId = String(input.key.credentialId ?? '');
  if (!/^[A-Za-z0-9_-]{8,1400}$/.test(credentialId)) return refuse(400, 'bad_key', 'That key could not be read. Make it again.');
  const publicKey = String(input.key.publicKey ?? '');
  let suiAddress: string;
  try {
    suiAddress = await suiAddressForPasskey(publicKey);
  } catch {
    return refuse(400, 'bad_key', 'That key could not be read. Make it again.');
  }

  // A backup key is somebody's second key, never a key that already does something else here.
  const [mine] = await db.select({ id: passkeyCredentials.id }).from(passkeyCredentials).where(eq(passkeyCredentials.publicKey, publicKey)).limit(1);
  const [taken] = await db.select({ id: walletBackupKeys.id }).from(walletBackupKeys).where(or(eq(walletBackupKeys.publicKey, publicKey), eq(walletBackupKeys.credentialId, credentialId))).limit(1);
  if (mine || taken) return refuse(409, 'key_in_use', 'That key is already in use on Splashz. Make a new one, on another device.');
  if (kind === 'spare') {
    const owners = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, input.orgId), eq(memberships.role, 'admin')));
    if (owners.length > 1) return refuse(409, 'spare_not_needed', 'With two owners or more you do not need a spare: the other owner and the backup key can put a lost key right.');
  }

  const summary = kind === 'spare' ? 'Make this the spare key.' : `Make this the backup key that ${holderName} keeps.`;
  const proof = await proveKey({ orgId: input.orgId, purpose: 'new_backup_key', subject: { kind, holderName, holderRole, publicKey, credentialId }, summary, publicKey, answer: input.answer, now: deps.now() });
  if (!proof.ok) return proof;

  const now = deps.now();
  const id = `bk_${randomUUID()}`;
  const made: boolean = await inTransaction(db, async (tx) => {
    const live = and(eq(walletBackupKeys.orgId, input.orgId), eq(walletBackupKeys.kind, kind as BackupKind), isNull(walletBackupKeys.retiredAt));
    await tx.update(walletBackupKeys).set({ retiredAt: now }).where(kind === 'spare' ? and(live, eq(walletBackupKeys.ownerUserId, input.userId)) : live);
    const rows = await tx
      .insert(walletBackupKeys)
      .values({ id, orgId: input.orgId, kind, ownerUserId: input.userId, holderName, holderRole: holderRole as string | null, publicKey, suiAddress, credentialId, rpId, checkedAt: now, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: walletBackupKeys.id });
    // Two at once: the one that lost retires nothing.
    if (rows.length !== 1) throw new LostTheRace();
    await recordAuthorityEvent(tx, { orgId: input.orgId, actorUserId: input.userId, action: 'backup_key_made', ref: id, detail: { kind, holderName, holderRole }, now: deps.now });
    return true;
  }).catch((error: unknown) => {
    if (error instanceof LostTheRace) return false;
    throw error;
  });
  if (!made) return refuse(409, 'changed', 'Another backup key was made at the same moment. Reload the page and look.');
  await deps.tellOwners({
    subject: kind === 'spare' ? 'A spare key was made for your business wallet' : `A backup key was made, and ${holderName} keeps it`,
    text: `${input.userName} made ${kind === 'spare' ? 'a spare key' : `a backup key that ${holderName} keeps`} for your business wallet. It cannot move money. It only helps put a new key in the place of a lost one, and it works once your owners have signed it into the wallet.\n\nIf you did not expect this, do not sign it, and write to Support.`,
    path: KEYS_PATH,
    emailLead: 'See your keys:',
    whatsappTail: 'Open Splashz, Settings, Security.',
  });
  return { ok: true, id };
}

/** "Does it still work?": the key signs once, and the day is written down. */
export async function checkBackupKey(
  deps: BackupKeyDeps,
  input: { orgId: string; userId: string; id: string; answer: PasskeyAnswer },
): Promise<{ ok: true; checkedAt: string } | PasskeyRefusal> {
  const row = (await backupKeysById(deps.db, input.orgId, [input.id])).get(input.id);
  if (!row) return refuse(404, 'not_found', 'That key was not found.');
  const now = deps.now();
  const proof = await proveKey({ orgId: input.orgId, purpose: 'check_backup_key', subject: { id: row.id }, summary: `Check that this key still works: ${backupKeyName(row).toLowerCase()}.`, publicKey: row.publicKey, answer: input.answer, now });
  if (!proof.ok) return proof;
  await deps.db.update(walletBackupKeys).set({ checkedAt: now }).where(eq(walletBackupKeys.id, row.id));
  await recordAuthorityEvent(deps.db, { orgId: input.orgId, actorUserId: input.userId, action: 'backup_key_checked', ref: row.id, now: deps.now });
  return { ok: true, checkedAt: now.toISOString() };
}
