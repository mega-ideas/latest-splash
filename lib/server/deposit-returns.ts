/**
 * A held deposit going back to where it came from (0106).
 *
 * Money from a wallet the business did not save is held: it is in the
 * business's own wallet, and Splashz builds no payment that spends it. An
 * owner can save and prove the wallet it came from, or send it back.
 *
 *   - only an owner asks, and the owners sign it like any payment;
 *   - it goes to the address the chain says it came from, never to one that
 *     somebody typed;
 *   - that address is screened first, now. A blocked one gets nothing: the
 *     deposit becomes blocked, and only Splashz staff look at it;
 *   - an exchange's address is not a customer's own: money sent there without
 *     the exchange's own details can be lost. Splashz never sends it back by
 *     itself, refuses an address the business knows as an exchange's, and the
 *     owner says it is not one;
 *   - what a swap route delivered came from the route's own wallet, not from
 *     the business, so it is not sent "back" to a stranger.
 *
 * The business's payment limits do not apply: this is somebody else's money
 * leaving, and it is never more than the one deposit.
 *
 * The signing request's key is `return:<deposit id>`: one open request per
 * deposit, and one that was sent stops every other. While one is open the
 * deposit cannot be released (wallet-funding-store.ts moveDeposit).
 */
import { and, eq, gte, inArray, lte, notExists, or, sql } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { fundingIntents, kytScreenings, suppliers, walletDeposits, walletSigningRequests } from '../db/schema.ts';
import { formatUsdc } from '../fees/copy.ts';
import { returnProblem } from '../funding/saved-wallets.ts';
import type { HoldReason } from '../funding/wallet-funding.ts';
import { currentWalletMembers, requestTransferOut } from './business-wallet.ts';
import { alreadySent, asSignRefusal, companyProblem, fromCurrentWallet, refuseOut, screenedClear, screenNow, sentBy, type OutRefusal, type SignRefusal, type TransferOutDeps } from './transfer-out-checks.ts';
import * as store from './wallet-funding-store.ts';
import { decideHeldDeposit, depositView, promisedMin, walletFundsWithheld, type FundingDeps } from './wallet-funding.ts';
import { readRequestForSigner, settleInFlightRequest, type RequestView } from './wallet-signing.ts';
import { closeSigningRequest, signingRequestFor, type DrizzleDb, type StoredRequest } from './wallet-signing-store.ts';

export type ReturnDeps = TransferOutDeps & { funding: FundingDeps };

const PURPOSE = 'deposit_return' as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A route delivers within minutes to hours. Two weeks covers one that was stuck. */
const ROUTE_WINDOW_MS = 14 * DAY_MS;

// ─── Is this the delivery of a top-up through a swap route? ─────────────────

/**
 * A route's own wallet delivers on Sui. Until the delivery is matched to its
 * top-up it looks like money from a stranger, and "sending it back" would hand
 * it to the route. So a deposit about the size of a top-up that never arrived,
 * started in the two weeks before it, is not sent back.
 */
async function looksLikeARouteDelivery(db: DrizzleDb, orgId: string, d: store.DepositRow): Promise<boolean> {
  const at = d.arrivedAt ?? d.createdAt;
  const open = await db
    .select()
    .from(fundingIntents)
    .where(and(
      eq(fundingIntents.orgId, orgId),
      eq(fundingIntents.channel, 'swap'),
      sql`${fundingIntents.status} <> 'arrived'`,
      gte(fundingIntents.createdAt, new Date(at.getTime() - ROUTE_WINDOW_MS)),
      lte(fundingIntents.createdAt, at),
      notExists(db.select({ x: sql`1` }).from(walletDeposits).where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.intentId, fundingIntents.id)))),
    ))
    .limit(100);
  return open.some((i) => {
    const promised = promisedMin(i);
    if (promised <= 0n) return true;
    return d.amountMinor * 10n >= promised * 8n && d.amountMinor * 10n <= promised * 13n;
  });
}

/** The business itself recorded this address as an exchange's: saved as a supplier's account there, or screened as one. */
async function knownExchange(db: DrizzleDb, orgId: string, address: string): Promise<boolean> {
  const screened = await db
    .select({ id: kytScreenings.id })
    .from(kytScreenings)
    .where(and(eq(kytScreenings.orgId, orgId), eq(kytScreenings.chain, 'SUI'), eq(kytScreenings.address, address), eq(kytScreenings.subjectKind, 'exchange_recipient')))
    .limit(1);
  if (screened.length > 0) return true;
  const rows = await db
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.orgId, orgId), eq(suppliers.deliveryKind, 'EXCHANGE'), or(sql`lower(${suppliers.walletAddress}) = ${address}`, sql`lower(${suppliers.destinationAddress}) = ${address}`)))
    .limit(1);
  return rows.length > 0;
}

/** Everything about the deposit itself. Asked at opening and before every signature. */
async function depositProblem(deps: ReturnDeps, d: store.DepositRow | null): Promise<OutRefusal | null> {
  if (!d) return refuseOut(404, 'not_found', 'No such deposit.');
  const no = returnProblem({ status: d.status, asset: d.asset, channel: d.channel, originChain: d.originChain, originAddress: d.originAddress, amountMinor: d.amountMinor, holdReasons: d.holdReasons as string[] });
  if (no) return refuseOut(no.status, no.code, no.error);
  const to = normalizeSuiAddress(d.originAddress as string);
  if (deps.splashAddresses.some((a) => normalizeSuiAddress(a) === to)) return refuseOut(409, 'splash_address', 'This money came from an address Splashz controls. Contact support.');
  if (await knownExchange(deps.db, deps.orgId, to)) return refuseOut(409, 'exchange_address', 'You saved that address as one at an exchange. Splashz does not send money back to an exchange. Ask the exchange for help, and move money to your own wallet first next time.');
  if (await looksLikeARouteDelivery(deps.db, deps.orgId, d)) return refuseOut(409, 'maybe_route_delivery', 'This may be the money from a top-up you started. It came from the swap service, not from you, so it is not sent back there. Splashz keeps checking it. Contact support if it stays here.');
  return null;
}

/** All the held money must be there: sending one deposit back never uses another one's. */
async function heldMoneyIsThere(deps: ReturnDeps, wallet: string): Promise<OutRefusal | null> {
  const unreadable = () => refuseOut(503, 'balance_unreadable', 'Your balance could not be read, so nothing is sent back yet. Try again shortly.');
  if (!deps.ctx.readUsdc) return unreadable();
  try {
    const b = await deps.ctx.readUsdc(wallet);
    const balance = b.coinMinor + b.addressBalanceMinor;
    const withheld = await walletFundsWithheld(deps.funding, balance, wallet);
    if (!withheld.ok || !withheld.complete) return unreadable();
    if (balance < BigInt(withheld.heldMinor)) return refuseOut(409, 'held_money_short', 'Your wallet holds less than the money that is on hold, so it is not sent back from here. Contact support.');
    return null;
  } catch {
    return unreadable();
  }
}

// ─── Ask ────────────────────────────────────────────────────────────────────

type Made = { ok: true; deposit: ReturnType<typeof depositView>; request: RequestView | null; created: boolean };

async function answer(deps: ReturnDeps, depositId: string, request: StoredRequest | null, userId: string, created: boolean): Promise<Made | OutRefusal> {
  const d = await store.getDeposit(deps.db, deps.orgId, depositId);
  if (!d) return refuseOut(404, 'not_found', 'No such deposit.');
  const read = request ? await readRequestForSigner(deps.ctx.signing, { orgId: deps.orgId, userId, id: request.id }) : null;
  return { ok: true, deposit: depositView(d), request: read?.ok ? read.request : null, created };
}

/** The request that stands for this deposit's return. One on its way is looked up on the chain, and one whose time ran out is closed. */
async function standingReturn(deps: ReturnDeps, depositId: string): Promise<StoredRequest | null> {
  const key = store.depositReturnKey(depositId);
  const request = await signingRequestFor(deps.db, deps.orgId, PURPOSE, key);
  if (!request) return null;
  if (request.status === 'submitting' || request.status === 'unknown') await settleInFlightRequest(deps.ctx.signing, request).catch(() => undefined);
  if (request.status === 'collecting' && request.expiresAt.getTime() <= deps.now().getTime()) {
    await closeSigningRequest(deps.db, { orgId: deps.orgId, id: request.id, status: 'expired', from: ['collecting'], now: deps.now() });
  }
  return signingRequestFor(deps.db, deps.orgId, PURPOSE, key);
}

/** An owner sends one held deposit back. Pressing it twice, or two owners at once, makes one request. */
export async function returnDeposit(deps: ReturnDeps, input: { userId: string; depositId: string; notAnExchange: unknown }): Promise<Made | OutRefusal> {
  const found = await store.getDeposit(deps.db, deps.orgId, input.depositId);
  if (!found) return refuseOut(404, 'not_found', 'No such deposit.');
  const standing = await standingReturn(deps, found.id);
  if (standing && ['collecting', 'submitting', 'unknown', 'executed'].includes(standing.status)) {
    if (standing.status === 'executed') await settleReturnedDeposits(deps.db, { orgId: deps.orgId, now: deps.now() });
    return answer(deps, found.id, standing, input.userId, false);
  }

  const bad = (await depositProblem(deps, found)) ?? (await companyProblem(deps));
  if (bad) return bad;
  if (input.notAnExchange !== true) return refuseOut(400, 'confirm_not_exchange', 'Confirm that this address is not at an exchange. Money sent back to an exchange can be lost.');
  const to = normalizeSuiAddress(found.originAddress as string);

  // What stands now about this money, with the sender screened again.
  const now = await decideHeldDeposit(deps.funding, found, { fresh: true }).catch(() => null);
  if (!now) return refuseOut(503, 'screening_unavailable', 'This money could not be checked again just now, so nothing is sent back yet. Try again shortly.');
  if (now.screening.verdict === 'BLOCK' || now.decision.status !== 'held') {
    const moved = await store.moveDeposit(deps.db, { orgId: deps.orgId, id: found.id, from: ['held'], to: now.decision.status, holdReasons: now.decision.reasons, screening: now.screening, sourceId: now.source?.id ?? null, now: deps.now(), readAs: found });
    if (now.decision.status === 'blocked') return refuseOut(403, 'blocked', 'Screening blocked the wallet this came from. The money is not sent back. Splashz staff look at it.');
    if (moved?.status === 'cleared') return refuseOut(409, 'ready_to_use', 'This money is ready to use now, so there is nothing to send back.');
    return refuseOut(409, 'changed', 'This deposit changed while you were looking at it. Look again.');
  }
  if ((now.decision.reasons as HoldReason[]).includes('not_screened')) return refuseOut(409, 'address_not_screened', 'Screening gave no answer for this wallet yet, so nothing is sent back to it. Try again shortly.');
  if ((now.decision.reasons as HoldReason[]).includes('screening_review')) return refuseOut(409, 'under_review', 'Screening asked for a closer look at this wallet. A person at Splashz checks it before anything is sent back.');
  const screened = await screenNow(deps, to, input.userId);
  if (screened) return screened;

  const wallet = await currentWalletMembers(deps.ctx, deps.db, deps.orgId);
  if (!wallet.ok) return wallet;
  if (wallet.address === to) return refuseOut(400, 'own_wallet', 'This money came from your own Splashz wallet.');
  const short = await heldMoneyIsThere(deps, wallet.address);
  if (short) return short;

  const key = store.depositReturnKey(found.id);
  const opened = await requestTransferOut(deps.ctx, {
    orgId: deps.orgId,
    requestedBy: input.userId,
    wallet: wallet.members,
    purpose: PURPOSE,
    recipient: to,
    amountMinor: found.amountMinor,
    dedupeKey: key,
    summaryText: {
      headline: `Send ${formatUsdc(found.amountMinor)} USDC back to where it came from`,
      lines: [`To ${to}`, `It arrived in transaction ${found.suiDigest}.`, 'Network fee on Sui: paid by Splashz.', 'This cannot be called back once it is sent.'],
    },
  });
  if (!opened.ok && opened.code !== 'request_open') return opened;
  const request = await signingRequestFor(deps.db, deps.orgId, PURPOSE, key);
  const after = await store.getDeposit(deps.db, deps.orgId, found.id);
  // Released, blocked or sent while the request was being made: nobody is asked to sign it.
  if (opened.ok && request && after?.status !== 'held') {
    await closeSigningRequest(deps.db, { orgId: deps.orgId, id: request.id, status: 'cancelled', from: ['collecting'], error: 'The deposit changed while this was being made.', now: deps.now() });
    return refuseOut(409, 'changed', 'This deposit changed while you were looking at it. Look again.');
  }
  return answer(deps, found.id, request, input.userId, opened.ok);
}

// ─── Before every signature, and after ──────────────────────────────────────

/** Null lets the signature through. Anything that cannot be read stops it. */
export async function depositReturnBeforeSign(deps: ReturnDeps, request: StoredRequest): Promise<SignRefusal | null> {
  if (request.purpose !== PURPOSE) return null;
  const id = request.dedupeKey.startsWith('return:') ? request.dedupeKey.slice(7) : '';
  const d = request.orgId === deps.orgId ? await store.getDeposit(deps.db, deps.orgId, id) : null;
  const sent = await alreadySent(deps.db, request);
  if (sent) return sent;
  const problem = await depositProblem(deps, d);
  if (problem) return asSignRefusal(problem);
  const sends = sentBy(request);
  if (!sends || sends.amountMinor !== d!.amountMinor || sends.recipient !== normalizeSuiAddress(d!.originAddress as string)) {
    return { code: 'return_changed', error: 'This does not match the money that came in, so it is not signed.' };
  }
  const moved = await fromCurrentWallet(deps, request);
  if (moved) return moved;
  const late = (await companyProblem(deps)) ?? (await screenedClear(deps, sends.recipient, 'splash:before-sign')) ?? (await heldMoneyIsThere(deps, normalizeSuiAddress(request.senderAddress)));
  return late ? asSignRefusal(late) : null;
}

/**
 * The transaction is on the chain: the deposit is no longer held money. Also
 * run when money is listed and by the held money cron, so a server that
 * stopped between the two never leaves it counted as held.
 */
export async function settleReturnedDeposits(
  db: DrizzleDb,
  input: { orgId?: string; now: Date; onReturned?: (row: store.DepositRow, before: string) => Promise<void> },
): Promise<number> {
  const rows = await db
    .select({ id: walletDeposits.id, orgId: walletDeposits.orgId, before: walletDeposits.status, digest: walletSigningRequests.executedDigest })
    .from(walletSigningRequests)
    .innerJoin(walletDeposits, and(eq(walletDeposits.orgId, walletSigningRequests.orgId), sql`${walletSigningRequests.dedupeKey} = 'return:' || ${walletDeposits.id}`))
    .where(and(eq(walletSigningRequests.purpose, PURPOSE), eq(walletSigningRequests.status, 'executed'), sql`${walletDeposits.status} <> 'returned'`, input.orgId ? eq(walletSigningRequests.orgId, input.orgId) : undefined))
    .limit(200);
  let settled = 0;
  for (const r of rows) {
    if (!r.digest) continue;
    const row = await store.markDepositReturned(db, { orgId: r.orgId, id: r.id, digest: r.digest, now: input.now });
    if (!row) continue;
    settled += 1;
    await input.onReturned?.(row, r.before).catch(() => undefined);
  }
  return settled;
}

// ─── The list ───────────────────────────────────────────────────────────────

export type ReturnView = {
  /** An owner can send it back now. */
  can: boolean;
  /** Why not, in the customer's words; null when they can, or when there is nothing to say. */
  why: string | null;
  /** The request that is open or on its way. */
  open: { id: string; status: 'awaiting_signatures' | 'sending' } | null;
};

/** The business's deposits, each with whether it can be sent back. */
export async function listDepositsWithReturns(deps: Pick<FundingDeps, 'db' | 'orgId' | 'now'>) {
  const now = deps.now();
  await settleReturnedDeposits(deps.db, { orgId: deps.orgId, now });
  const rows = await store.listDeposits(deps.db, deps.orgId);
  const requests = await deps.db
    .select({ id: walletSigningRequests.id, status: walletSigningRequests.status, key: walletSigningRequests.dedupeKey, expiresAt: walletSigningRequests.expiresAt })
    .from(walletSigningRequests)
    .where(and(eq(walletSigningRequests.orgId, deps.orgId), eq(walletSigningRequests.purpose, PURPOSE), inArray(walletSigningRequests.status, ['collecting', 'submitting', 'unknown'])));
  const openFor = new Map(requests.filter((r) => r.status !== 'collecting' || r.expiresAt.getTime() > now.getTime()).map((r) => [r.key, r]));
  return rows.map((d) => {
    const open = openFor.get(store.depositReturnKey(d.id));
    const no = returnProblem({ status: d.status, asset: d.asset, channel: d.channel, originChain: d.originChain, originAddress: d.originAddress, amountMinor: d.amountMinor, holdReasons: d.holdReasons as string[] });
    const back: ReturnView = {
      can: !no && !open,
      why: no && (d.status === 'held' || d.status === 'blocked') ? no.error : null,
      open: open ? { id: open.id, status: open.status === 'collecting' ? 'awaiting_signatures' : 'sending' } : null,
    };
    return { ...depositView(d), back };
  });
}
