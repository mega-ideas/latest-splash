/**
 * Marking approved businesses verified on Sui, when the admin right (AdminCap)
 * is held by the governance multisig, as docs/KEY-POLICY.md rule 2 asks.
 *
 * The app holds no key that can do it, so it only PREPARES the transaction:
 * one `verify_business` for each approved business, sent by the governance
 * address. The signers check it, sign it on their own machines and send it.
 * Nothing here signs or sends, and nothing here can move money. When it is on
 * the chain, `finishVerified` reads each account and lets its business go live.
 */
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { Transaction } from '@mysten/sui/transactions';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { riskScoreForTier } from '../compliance/org-kyb.ts';
import { toKybLifecycleState, type KybLifecycleState } from '../compliance/kyb-state.ts';
import { organizations } from '../db/schema.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

/** One transaction stays small enough for people to read it through. */
export const MAX_IN_ONE = 25;

export type WaitingBusiness = { orgId: string; name: string; accountId: string; lifecycle: KybLifecycleState };

export type GovernanceIds = { governance: string; corePackageId: string; adminCapId: string; registryId: string };

export type VerifyDeps = {
  db: DrizzleDb;
  /** The account as the chain has it, or null when there is no such object. */
  readAccount(accountId: string): Promise<{ verified?: boolean } | null>;
  /** Who owns an object that has an owner. Null when nobody does, or it cannot be read. */
  ownerOf(objectId: string): Promise<string | null>;
  /** Resolves inputs and gas, and answers the bytes to sign. */
  build(tx: Transaction): Promise<{ bytes: string; digest: string }>;
};

export type VerifyFailure = { ok: false; status: number; error: string };
const fail = (status: number, error: string): VerifyFailure => ({ ok: false, status, error });

const ID = /^0x[0-9a-fA-F]{64}$/;

/** The four ids, or which settings are missing. */
export function governanceIds(env: NodeJS.ProcessEnv = process.env): { ok: true; ids: GovernanceIds } | VerifyFailure {
  const pick = (name: string) => (env[name] ?? '').trim();
  const found = {
    SPLASH_GOVERNANCE_ADDRESS: pick('SPLASH_GOVERNANCE_ADDRESS'),
    SPLASH_CORE_PACKAGE_ID: pick('SPLASH_CORE_PACKAGE_ID'),
    SPLASH_ADMIN_CAP_ID: pick('SPLASH_ADMIN_CAP_ID'),
    SPLASH_ADDRESS_REGISTRY_ID: pick('SPLASH_ADDRESS_REGISTRY_ID'),
  };
  const missing = Object.entries(found).filter(([, v]) => !ID.test(v)).map(([k]) => k);
  if (missing.length) return fail(503, `This needs ${missing.join(', ')} in the settings of the site.`);
  return {
    ok: true,
    ids: {
      governance: normalizeSuiAddress(found.SPLASH_GOVERNANCE_ADDRESS),
      corePackageId: normalizeSuiAddress(found.SPLASH_CORE_PACKAGE_ID),
      adminCapId: normalizeSuiAddress(found.SPLASH_ADMIN_CAP_ID),
      registryId: normalizeSuiAddress(found.SPLASH_ADDRESS_REGISTRY_ID),
    },
  };
}

/** Approved businesses that have opened their account and are not live yet. */
async function approvedWithAccount(db: DrizzleDb): Promise<WaitingBusiness[]> {
  const rows = await db
    .select({ orgId: organizations.id, name: organizations.name, legalName: organizations.legalName, accountId: organizations.suiBusinessAccountId, lifecycle: organizations.kybLifecycle })
    .from(organizations)
    .where(and(inArray(organizations.kybLifecycle, ['KYB_ADMIN_APPROVED']), isNotNull(organizations.suiBusinessAccountId)))
    .orderBy(asc(organizations.updatedAt))
    .limit(200);
  return rows
    .filter((r) => ID.test((r.accountId ?? '').trim()))
    .map((r) => ({ orgId: r.orgId, name: r.legalName || r.name, accountId: normalizeSuiAddress(r.accountId!.trim()), lifecycle: toKybLifecycleState(r.lifecycle) }));
}

export type Waiting = {
  /** Approved, open on Sui, and not verified there: these need the signers. */
  toSign: WaitingBusiness[];
  /** Verified on Sui already: only our own record is behind. */
  toFinish: WaitingBusiness[];
  /** Their account could not be read just now. */
  unread: WaitingBusiness[];
};

export async function businessesWaiting(deps: Pick<VerifyDeps, 'db' | 'readAccount'>): Promise<Waiting> {
  const out: Waiting = { toSign: [], toFinish: [], unread: [] };
  for (const business of await approvedWithAccount(deps.db)) {
    let account: { verified?: boolean } | null = null;
    try {
      account = await deps.readAccount(business.accountId);
    } catch {
      account = null;
    }
    if (!account || account.verified === undefined) out.unread.push(business);
    else (account.verified ? out.toFinish : out.toSign).push(business);
  }
  return out;
}

export type Prepared = { ok: true; bytes: string; digest: string; from: string; businesses: WaitingBusiness[] };

/** One transaction for the signers. Refused unless the multisig really holds the admin right. */
export async function prepareVerification(deps: VerifyDeps, ids: GovernanceIds, orgIds: readonly string[]): Promise<Prepared | VerifyFailure> {
  const asked = [...new Set(orgIds)];
  if (asked.length === 0) return fail(400, 'Choose at least one business.');
  if (asked.length > MAX_IN_ONE) return fail(400, `Choose ${MAX_IN_ONE} businesses at most, so the signers can read them all.`);
  const { toSign } = await businessesWaiting(deps);
  const businesses = asked.map((id) => toSign.find((b) => b.orgId === id));
  if (businesses.some((b) => !b)) return fail(409, 'One of these businesses is not waiting any more. Load the list again.');
  const chosen = businesses as WaitingBusiness[];

  const holder = await deps.ownerOf(ids.adminCapId);
  if (!holder) return fail(502, 'The admin right (AdminCap) could not be read on Sui. Try again shortly.');
  if (normalizeSuiAddress(holder) !== ids.governance) return fail(409, 'The admin right (AdminCap) is not held by the governance multisig, so its signers could not send this.');

  const tx = new Transaction();
  tx.setSender(ids.governance);
  for (const business of chosen) {
    tx.moveCall({
      target: `${ids.corePackageId}::business_account::verify_business`,
      arguments: [tx.object(ids.adminCapId), tx.object(business.accountId), tx.object(ids.registryId), tx.pure.u8(riskScoreForTier(null))],
    });
  }
  try {
    const built = await deps.build(tx);
    return { ok: true, ...built, from: ids.governance, businesses: chosen };
  } catch (error) {
    const said = error instanceof Error ? error.message : '';
    if (/gas/i.test(said)) return fail(409, 'The governance multisig has no SUI to pay the network fee. Send it a little SUI first.');
    return fail(502, 'Sui did not accept this when it was tried. Nothing was sent. Load the list again and retry.');
  }
}

/** Every business Sui says is verified goes live. finish moves one business; a business it refuses is left for next time. */
export async function finishVerified(deps: Pick<VerifyDeps, 'db' | 'readAccount'>, finish: (orgId: string) => Promise<boolean>): Promise<{ live: string[]; still: number }> {
  const { toFinish, toSign, unread } = await businessesWaiting(deps);
  const live: string[] = [];
  for (const business of toFinish) if (await finish(business.orgId)) live.push(business.name);
  return { live, still: toSign.length + unread.length + (toFinish.length - live.length) };
}

/** Whether a business is still approved and waiting: read again right before it is moved. */
export async function stillWaiting(db: DrizzleDb, orgId: string): Promise<boolean> {
  const [row] = await db.select({ lifecycle: organizations.kybLifecycle }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  return toKybLifecycleState(row?.lifecycle) === 'KYB_ADMIN_APPROVED';
}
