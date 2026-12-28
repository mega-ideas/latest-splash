/**
 * Saved wallets: the only wallets a business adds money from, and sends its
 * own money out to. The rules are lib/funding/saved-wallets.ts; the rows are
 * funding sources of kind `wallet` (migration 0106).
 *
 *   add       an owner, with their passkey. Refused: the business's own
 *             wallet, an address Splashz controls, a supplier's address, and
 *             one that starts and ends like a known address but is another
 *             (the usual way to trick someone into the wrong wallet).
 *   prove     sign Splashz's message with it. Money in works from then on.
 *   approve   money out, Sui wallets only: one owner asks and a different
 *             owner approves, each with a passkey; a business with one owner
 *             approves alone. It starts 24 hours later.
 *   stop      any owner, at any time, at once. No passkey: it only makes
 *             things tighter, and an owner in a hurry must not be kept out.
 *   remove    at once, by one owner with their passkey. What was still being
 *             signed for that wallet is cancelled.
 *
 * Every change is one line in funding_source_events, and every owner is told.
 * Two owners acting at once: each change is one conditional UPDATE, and the
 * one that came second reads again what stands.
 */
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { ownWalletWithdrawals, suppliers, users, walletSigningRequests } from '../db/schema.ts';
import { asProviderAnswer } from '../compliance/kyt.ts';
import { FundingSourceError, SOURCE_CHAINS, walletIdentity, type SourceChain } from '../funding/wallet-funding.ts';
import { lookAlikeOf, moneyOutState, moneyOutStep, MONEY_OUT_CHAINS, WITHDRAW_WAIT_MS } from '../funding/saved-wallets.ts';
import { confirmWithPasskey, type PasskeyAnswer, type PasskeyRefusal } from './passkey-confirm.ts';
import type { PasskeyVerifier } from './step-up.ts';
import { inTransaction } from './team-admin.ts';
import * as store from './wallet-funding-store.ts';
import { addFundingSource, fundingDestination, revokeFundingSource, sourceView, verifyWalletSource, type FundingDeps, type Refusal } from './wallet-funding.ts';
import { closeSigningRequest, type DrizzleDb } from './wallet-signing-store.ts';

export type OwnersNotice = { subject: string; text: string; path: string; emailLead: string; whatsappTail: string };

export type SavedWalletDeps = FundingDeps & {
  /** Checks a person's enrolled passkey (step-up.ts enrolledPasskeyVerifier). */
  verifyPasskey: PasskeyVerifier;
  /** Tells every owner (owners-notifier.ts tellOwners). A notice that reaches nobody never undoes the change. */
  notifyOwners: (notice: OwnersNotice) => Promise<number>;
};

const refuse = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });

const SAVED_WALLETS_PATH = '/dashboard/wallet#saved-wallets';
const CHAIN_WORDS: Record<string, string> = { SUI: 'Sui', EVM: 'Ethereum and chains like it', TRON: 'Tron', SOLANA: 'Solana' };
const short = (address: string): string => (address.length > 16 ? `${address.slice(0, 8)}...${address.slice(-6)}` : address);
const when = (d: Date): string => `${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} UTC`;

/** One change to this business's saved wallets at a time: two tabs, or two owners, never both pass a check only one of them should. */
async function lockSavedWallets(tx: DrizzleDb, orgId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`saved-wallets:${orgId}`}))`);
}

async function namesOf(db: DrizzleDb, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((i): i is string => Boolean(i)))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name?.trim() || r.email]));
}

/** The notice never undoes what was done: a mail server that is down must not keep a wallet from being removed. */
async function tell(deps: SavedWalletDeps, subject: string, text: string): Promise<void> {
  try {
    await deps.notifyOwners({ subject, text, path: SAVED_WALLETS_PATH, emailLead: 'Open your saved wallets:', whatsappTail: 'Open Splashz, Wallet, Saved wallets.' });
  } catch {
    // The change stands and is in the business's record either way.
  }
}

// ─── What the screen shows ──────────────────────────────────────────────────

type SourceRow = store.SourceRow;

async function viewsOf(deps: Pick<FundingDeps, 'db' | 'orgId' | 'now'>, rows: SourceRow[], userId: string) {
  const owners = await store.businessOwnerIds(deps.db, deps.orgId);
  const names = await namesOf(deps.db, rows.flatMap((r) => [r.withdrawRequestedBy, r.approvedBy, r.createdBy]));
  const now = deps.now();
  return rows.map((r) => {
    const state = moneyOutState(r, now);
    const step = moneyOutStep(r, userId, owners);
    const askedBy = r.withdrawRequestedBy && owners.includes(r.withdrawRequestedBy) ? r.withdrawRequestedBy : null;
    return {
      ...sourceView(r),
      proofKind: r.proofKind,
      savedBy: names.get(r.createdBy) ?? null,
      moneyOut: r.kind !== 'wallet' ? null : {
        state: state === 'needs_owner' && !askedBy ? ('off' as const) : state,
        from: r.withdrawFrom?.toISOString() ?? null,
        askedBy: askedBy ? names.get(askedBy) ?? 'An owner' : null,
        approvedBy: r.approvedBy ? names.get(r.approvedBy) ?? 'An owner' : null,
        /** What this person's press would do now: ask for it, approve it, or nothing. */
        step: (state === 'off' || state === 'needs_owner') && owners.includes(userId) && (step === 'ask' || step === 'approve') ? step : null,
      },
    };
  });
}

export type SavedWalletView = Awaited<ReturnType<typeof viewsOf>>[number];

/** Every funding source of the business, wallets with where money out stands. */
export async function listSavedWallets(deps: Pick<FundingDeps, 'db' | 'orgId' | 'now'>, userId: string): Promise<SavedWalletView[]> {
  return viewsOf(deps, await store.listSources(deps.db, deps.orgId), userId);
}

const viewOf = async (deps: SavedWalletDeps, row: SourceRow, userId: string) => (await viewsOf(deps, [row], userId))[0];

// ─── Add ────────────────────────────────────────────────────────────────────

type Known = { address: string; what: string };

/** Every address this business already knows, to compare a new one with: its wallets now and before, saved wallets (removed ones too), and its suppliers'. */
async function knownAddresses(deps: FundingDeps, db: DrizzleDb, wallet: string | null): Promise<{ saved: Known[]; suppliers: Known[]; own: Known[] }> {
  const saved = (await store.listSources(db, deps.orgId)).filter((s) => s.kind === 'wallet' && s.address).map((s) => ({ address: s.address as string, what: `your saved wallet ${s.label}` }));
  const rows = await db
    .select({ name: suppliers.name, wallet: suppliers.walletAddress, destination: suppliers.destinationAddress })
    .from(suppliers)
    .where(and(eq(suppliers.orgId, deps.orgId), or(sql`${suppliers.walletAddress} is not null`, sql`${suppliers.destinationAddress} is not null`)));
  const own = [...(wallet ? [wallet] : []), ...((await deps.earlierWallets?.()) ?? []).map((a) => normalizeSuiAddress(a))].map((address) => ({ address, what: 'your Splashz wallet' }));
  return {
    saved,
    own,
    suppliers: rows.flatMap((r) => [r.wallet, r.destination]
      .filter((a): a is string => Boolean(a))
      .map((address) => ({ address, what: `your supplier ${r.name}` }))),
  };
}

const sameAddress = (a: string, b: string): boolean => a === b || (/^0x/i.test(a) && /^0x/i.test(b) && a.toLowerCase() === b.toLowerCase());

async function refuseAddress(deps: FundingDeps, db: DrizzleDb, chain: SourceChain, address: string, wallet: string | null): Promise<Refusal | null> {
  const known = await knownAddresses(deps, db, wallet);
  if (known.own.some((k) => sameAddress(k.address, address))) return refuse(400, 'own_wallet', 'That is your Splashz wallet itself. Save the wallet you send money from.');
  if (chain === 'SUI' && deps.splashAddresses.some((a) => normalizeSuiAddress(a) === address)) return refuse(400, 'splash_address', 'That address is not yours. Splashz controls it.');
  const supplier = known.suppliers.find((k) => sameAddress(k.address, address));
  if (supplier) return refuse(409, 'supplier_address', `That address belongs to ${supplier.what}. A saved wallet must be your own.`);
  const twin = lookAlikeOf(address, [...known.own, ...known.saved, ...known.suppliers]);
  if (twin) {
    return refuse(409, 'look_alike_address', `Careful: this address starts and ends like ${twin.what}, but the middle is different. That is a well-known trick to make you use a thief's wallet. Copy the address again from your own wallet app.`);
  }
  return null;
}

export async function addSavedWallet(
  deps: SavedWalletDeps,
  input: { userId: string; chain: unknown; address: unknown; label?: string; answer: PasskeyAnswer },
): Promise<{ ok: true; source: SavedWalletView; created: boolean } | Refusal | PasskeyRefusal> {
  const chain = String(input.chain ?? '').toUpperCase() as SourceChain;
  if (!(SOURCE_CHAINS as readonly string[]).includes(chain)) return refuse(400, 'bad_chain', 'Choose the network this wallet is on.');
  let id: { address: string; fingerprint: string };
  try {
    id = walletIdentity(chain, String(input.address ?? ''));
  } catch (error) {
    if (error instanceof FundingSourceError) return refuse(400, error.code, error.message);
    throw error;
  }
  const dest = await fundingDestination(deps);
  const wallet = dest.ok ? dest.wallet : null;
  const standing = async (db: DrizzleDb) => {
    const row = await store.sourceByFingerprint(db, deps.orgId, 'wallet', id.fingerprint);
    return row && row.status !== 'revoked' ? row : null;
  };

  const already = await standing(deps.db);
  if (already?.status === 'rejected') return refuse(409, 'source_closed', 'That wallet was not accepted, so it cannot be used.');
  if (already) return { ok: true, source: await viewOf(deps, already, input.userId), created: false };
  const refused = await refuseAddress(deps, deps.db, chain, id.address, wallet);
  if (refused) return refused;

  const moneyOut = MONEY_OUT_CHAINS.includes(chain);
  const confirmed = await confirmWithPasskey(deps, {
    orgId: deps.orgId,
    userId: input.userId,
    subjectId: id.fingerprint.slice(0, 64),
    subject: { action: 'save_wallet', chain, address: id.address, moneyOut },
    summary: `Save the ${CHAIN_WORDS[chain]} wallet ${short(id.address)}`,
    answer: input.answer,
  });
  if (!confirmed.ok) return confirmed;

  // Asked after the passkey, so nobody can use this to look addresses up. No answer does not stop it: the wallet is screened again before any money of it counts.
  const s = await deps.kyt.screen({ chain, address: id.address, direction: 'deposit' }).then((answer) => asProviderAnswer(answer, deps.env)).catch(() => null);
  if (s?.verdict === 'BLOCK') return refuse(403, 'wallet_blocked', 'Screening refused that wallet, so it cannot be saved.');

  // Read now, not inside: these ask the database through the pool, and inside the transaction that would wait for a
  // second connection while the first is held. For ever where there is one (the local database), and under load live.
  const company = await deps.companyName();
  const earlier = (await deps.earlierWallets?.()) ?? [];
  const made = await inTransaction(deps.db, async (tx: DrizzleDb) => {
    const inside = { ...deps, db: tx, companyName: async () => company, earlierWallets: async () => earlier, readWallet: async () => wallet };
    await lockSavedWallets(tx, deps.orgId);
    // What another tab or another owner saved meanwhile counts too.
    const now = await standing(tx);
    if (now) return { ok: true as const, row: now, created: false };
    const late = await refuseAddress(inside, tx, chain, id.address, wallet);
    if (late) return late;
    const added = await addFundingSource(inside, input.userId, { kind: 'wallet', chain, address: id.address, label: input.label });
    if (!added.ok) return added;
    const row = moneyOut && added.created ? await store.askMoneyOutAtAdd(tx, { orgId: deps.orgId, id: added.source.id, userId: input.userId, now: deps.now() }) : await store.getSource(tx, deps.orgId, added.source.id);
    if (!row) return refuse(409, 'changed', 'This wallet changed while it was being saved. Look again.');
    if (moneyOut && added.created) await store.recordSourceEvent(tx, { orgId: deps.orgId, sourceId: row.id, actorUserId: input.userId, action: 'withdraw_requested', detail: { with: 'save_wallet', passkey: true }, at: deps.now() });
    return { ok: true as const, row, created: added.created };
  });
  if (!made.ok) return made;
  if (made.created) {
    const who = (await namesOf(deps.db, [input.userId])).get(input.userId) ?? 'An owner';
    await tell(deps, 'A wallet was saved', `${who} saved the ${CHAIN_WORDS[chain]} wallet ${short(id.address)} for your business. It cannot be used until it is proven with a signature. If you do not know this wallet, remove it now.`);
  }
  return { ok: true, source: await viewOf(deps, made.row, input.userId), created: made.created };
}

// ─── Prove ──────────────────────────────────────────────────────────────────

/**
 * The signature. Money in works from here. Where the business has one owner,
 * who saved this wallet with a passkey and proves it now, that is also the
 * approval for money out, and the 24 hours start. With more owners it waits
 * for a second one.
 */
export async function proveSavedWallet(deps: SavedWalletDeps, input: { userId: string; sourceId: string; challengeId: string; signature: string }) {
  const proven = await verifyWalletSource(deps, input);
  if (!proven.ok) return proven;
  let row = await store.getSource(deps.db, deps.orgId, input.sourceId);
  if (!row) return refuse(404, 'not_found', 'No such wallet.');
  const owners = await store.businessOwnerIds(deps.db, deps.orgId);
  const alone = owners.length === 1 && owners[0] === input.userId && row.withdrawRequestedBy === input.userId;
  if (alone && MONEY_OUT_CHAINS.includes(row.chain ?? '')) {
    const now = deps.now();
    const approved = await inTransaction(deps.db, async (tx: DrizzleDb) => {
      await lockSavedWallets(tx, deps.orgId);
      const out = await store.approveMoneyOut(tx, { orgId: deps.orgId, id: input.sourceId, userId: input.userId, requestedBy: input.userId, previous: input.userId, from: new Date(now.getTime() + WITHDRAW_WAIT_MS), now });
      if (out) await store.recordSourceEvent(tx, { orgId: deps.orgId, sourceId: out.id, actorUserId: input.userId, action: 'withdraw_approved', detail: { from: out.withdrawFrom?.toISOString(), onlyOwner: true }, at: now });
      return out;
    });
    row = approved ?? row;
  }
  const who = (await namesOf(deps.db, [input.userId])).get(input.userId) ?? 'An owner';
  const out = row.canWithdraw && row.withdrawFrom
    ? ` Money can be sent out to it from ${when(row.withdrawFrom)}. Any owner can stop that before then.`
    : row.withdrawRequestedBy && MONEY_OUT_CHAINS.includes(row.chain ?? '') ? ' Money can be sent out to it only after another owner approves it, and then 24 hours have passed.' : '';
  await tell(deps, 'A saved wallet is ready for money in', `${who} proved the ${CHAIN_WORDS[row.chain ?? 'SUI']} wallet ${short(row.address ?? '')}. Money from it now counts in your Splashz wallet once it is screened.${out} If you do not know this wallet, remove it now.`);
  return { ok: true as const, source: await viewOf(deps, row, input.userId) };
}

// ─── Money out: ask, approve, stop ──────────────────────────────────────────

/**
 * One owner's yes to money out. The first asks, a different one approves; an
 * owner alone approves at once. The same press twice changes nothing twice.
 */
export async function allowMoneyOut(deps: SavedWalletDeps, input: { userId: string; sourceId: string; answer: PasskeyAnswer }) {
  const find = () => store.getSource(deps.db, deps.orgId, input.sourceId);
  let row = await find();
  const problem = (r: SourceRow | null): Refusal | null => {
    if (!r || r.kind !== 'wallet') return refuse(404, 'not_found', 'No such saved wallet.');
    if (r.status !== 'verified') return refuse(409, 'wallet_not_proven', r.status === 'pending' ? 'Prove this wallet first: sign the message with it.' : 'This wallet was removed. Save it again to use it.');
    if (!MONEY_OUT_CHAINS.includes(r.chain ?? '')) return refuse(409, 'network_not_supported', 'Money can be sent out to a saved Sui wallet only.');
    return null;
  };
  const bad = problem(row);
  if (bad) return bad;
  const owners = await store.businessOwnerIds(deps.db, deps.orgId);
  if (!owners.includes(input.userId)) return refuse(403, 'owner_only', 'Only an owner can allow money out to a saved wallet.');
  const step = moneyOutStep(row!, input.userId, owners);
  if (step === 'already_on' || step === 'already_asked') return { ok: true as const, source: await viewOf(deps, row!, input.userId), changed: false };

  const confirmed = await confirmWithPasskey(deps, {
    orgId: deps.orgId,
    userId: input.userId,
    subjectId: input.sourceId,
    subject: { action: 'money_out', sourceId: input.sourceId, chain: row!.chain, address: row!.address },
    summary: `Allow money out to ${short(row!.address ?? '')}`,
    answer: input.answer,
  });
  if (!confirmed.ok) return confirmed;

  const done = await inTransaction(deps.db, async (tx: DrizzleDb) => {
    await lockSavedWallets(tx, deps.orgId);
    // Read again under the lock: another owner may have asked, approved, stopped or removed it since.
    const fresh = await store.getSource(tx, deps.orgId, input.sourceId);
    const late = problem(fresh);
    if (late) return late;
    const people = await store.businessOwnerIds(tx, deps.orgId);
    if (!people.includes(input.userId)) return refuse(403, 'owner_only', 'Only an owner can allow money out to a saved wallet.');
    const now = deps.now();
    const next = moneyOutStep(fresh!, input.userId, people);
    if (next === 'ask') {
      const asked = await store.askMoneyOut(tx, { orgId: deps.orgId, id: input.sourceId, userId: input.userId, previous: fresh!.withdrawRequestedBy, now });
      if (!asked) return refuse(409, 'changed', 'This wallet changed meanwhile. Look again.');
      await store.recordSourceEvent(tx, { orgId: deps.orgId, sourceId: asked.id, actorUserId: input.userId, action: 'withdraw_requested', detail: { passkey: true }, at: now });
      return { ok: true as const, row: asked, did: 'asked' as const };
    }
    if (next === 'approve') {
      const requestedBy = people.length <= 1 ? input.userId : (fresh!.withdrawRequestedBy as string);
      const approved = await store.approveMoneyOut(tx, { orgId: deps.orgId, id: input.sourceId, userId: input.userId, requestedBy, previous: fresh!.withdrawRequestedBy, from: new Date(now.getTime() + WITHDRAW_WAIT_MS), now });
      if (!approved) return refuse(409, 'changed', 'This wallet changed meanwhile. Look again.');
      await store.recordSourceEvent(tx, { orgId: deps.orgId, sourceId: approved.id, actorUserId: input.userId, action: 'withdraw_approved', detail: { requestedBy, from: approved.withdrawFrom?.toISOString(), onlyOwner: people.length <= 1 }, at: now });
      return { ok: true as const, row: approved, did: 'approved' as const };
    }
    return { ok: true as const, row: fresh!, did: null };
  });
  if (!done.ok) return done;
  row = done.row;
  if (done.did) {
    const who = (await namesOf(deps.db, [input.userId])).get(input.userId) ?? 'An owner';
    if (done.did === 'asked') await tell(deps, 'Money out to a saved wallet needs a second owner', `${who} asked to allow money out to your saved wallet ${short(row.address ?? '')}. Another owner approves it. Nothing can be sent there yet.`);
    else await tell(deps, 'Money out to a saved wallet starts in 24 hours', `${who} approved money out to your saved wallet ${short(row.address ?? '')}. It starts at ${when(row.withdrawFrom as Date)}. If this is wrong, any owner can stop it before then.`);
  }
  return { ok: true as const, source: await viewOf(deps, row, input.userId), changed: Boolean(done.did) };
}

/** Cancel every withdrawal to this wallet that is still being signed. One that already went to the network cannot be called back. */
async function cancelUnsigned(deps: Pick<FundingDeps, 'db' | 'orgId' | 'now'>, sourceId: string, why: string): Promise<number> {
  const rows = await deps.db
    .select({ id: walletSigningRequests.id })
    .from(ownWalletWithdrawals)
    .innerJoin(walletSigningRequests, and(eq(walletSigningRequests.orgId, ownWalletWithdrawals.orgId), eq(walletSigningRequests.purpose, 'own_wallet_withdrawal'), sql`${walletSigningRequests.dedupeKey} = 'own:' || ${ownWalletWithdrawals.id}`))
    .where(and(eq(ownWalletWithdrawals.orgId, deps.orgId), eq(ownWalletWithdrawals.sourceId, sourceId), eq(walletSigningRequests.status, 'collecting')));
  let cancelled = 0;
  for (const { id } of rows) if (await closeSigningRequest(deps.db, { orgId: deps.orgId, id, status: 'cancelled', from: ['collecting'], error: why, now: deps.now() })) cancelled += 1;
  return cancelled;
}

/** Any owner stops money out to a wallet: during the 24 hours or after. Turning it on again starts from the beginning. */
export async function stopMoneyOut(deps: SavedWalletDeps, input: { userId: string; sourceId: string }) {
  const row = await store.getSource(deps.db, deps.orgId, input.sourceId);
  if (!row || row.kind !== 'wallet') return refuse(404, 'not_found', 'No such saved wallet.');
  const now = deps.now();
  const stopped = await inTransaction(deps.db, async (tx: DrizzleDb) => {
    await lockSavedWallets(tx, deps.orgId);
    const before = await store.getSource(tx, deps.orgId, input.sourceId);
    const out = await store.stopMoneyOut(tx, { orgId: deps.orgId, id: input.sourceId, now });
    if (out) await store.recordSourceEvent(tx, { orgId: deps.orgId, sourceId: out.id, actorUserId: input.userId, action: 'withdraw_cancelled', detail: { wasApproved: before?.canWithdraw ?? false, from: before?.withdrawFrom?.toISOString() ?? null, requestedBy: before?.withdrawRequestedBy ?? null }, at: now });
    return out;
  });
  const cancelled = await cancelUnsigned(deps, input.sourceId, 'An owner stopped money out to this wallet.');
  if (stopped) {
    const who = (await namesOf(deps.db, [input.userId])).get(input.userId) ?? 'An owner';
    await tell(deps, 'Money out to a saved wallet was stopped', `${who} stopped money out to your saved wallet ${short(row.address ?? '')}.${cancelled ? ` ${cancelled === 1 ? 'One withdrawal' : `${cancelled} withdrawals`} waiting for signatures ${cancelled === 1 ? 'was' : 'were'} cancelled.` : ''} Money from it still counts.`);
  }
  return { ok: true as const, source: await viewOf(deps, stopped ?? row, input.userId), changed: Boolean(stopped), cancelledWithdrawals: cancelled };
}

// ─── Remove ─────────────────────────────────────────────────────────────────

/** Remove a wallet, at once. Money already on its way from it is held when it lands; saving and proving it again releases that. */
export async function removeSavedWallet(deps: SavedWalletDeps, input: { userId: string; sourceId: string; answer: PasskeyAnswer }) {
  const row = await store.getSource(deps.db, deps.orgId, input.sourceId);
  if (!row) return refuse(404, 'not_found', 'No such funding source.');
  // A bank account or a card: only money in, and removing it only stops that.
  if (row.kind !== 'wallet') return revokeFundingSource(deps, input.sourceId, input.userId);
  if (row.status === 'revoked') return { ok: true as const, source: await viewOf(deps, row, input.userId), cancelledWithdrawals: 0 };
  const confirmed = await confirmWithPasskey(deps, {
    orgId: deps.orgId,
    userId: input.userId,
    subjectId: input.sourceId,
    subject: { action: 'remove_wallet', sourceId: input.sourceId, chain: row.chain, address: row.address },
    summary: `Remove the saved wallet ${short(row.address ?? '')}`,
    answer: input.answer,
  });
  if (!confirmed.ok) return confirmed;
  const done = await inTransaction(deps.db, async (tx: DrizzleDb) => {
    await lockSavedWallets(tx, deps.orgId);
    return revokeFundingSource({ ...deps, db: tx }, input.sourceId, input.userId);
  });
  const cancelled = await cancelUnsigned(deps, input.sourceId, 'This saved wallet was removed.');
  const now = await store.getSource(deps.db, deps.orgId, input.sourceId);
  if (done.ok) {
    const who = (await namesOf(deps.db, [input.userId])).get(input.userId) ?? 'An owner';
    await tell(deps, 'A saved wallet was removed', `${who} removed your saved wallet ${short(row.address ?? '')}. Nothing can be sent to it, and money that comes from it is held.${cancelled ? ` ${cancelled === 1 ? 'One withdrawal' : `${cancelled} withdrawals`} waiting for signatures ${cancelled === 1 ? 'was' : 'were'} cancelled.` : ''}`);
  } else if (now?.status !== 'revoked') return done;
  return { ok: true as const, source: await viewOf(deps, now ?? row, input.userId), cancelledWithdrawals: cancelled };
}
