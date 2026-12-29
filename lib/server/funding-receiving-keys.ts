/**
 * Who can move money out of the receiving account: the owners' passkeys
 * (Sky, 19 Dec 2026).
 *
 *   - Every owner adds their own passkey. They ask; an owner whose passkey is
 *     already on the account approves with it. Splash's gas account hands the
 *     signed change to the contract (lib/server/near-relay.ts).
 *   - An owner who loses their passkey signs in, revokes it and sets up a new
 *     one, asks again, and another owner adds the new one. Then the lost one
 *     is removed. The money never moves: the account stays the same.
 *   - Someone who stops being an owner, or leaves, still has a passkey that
 *     can move the money outside Splash until it is removed. The screen says
 *     so until it is.
 *
 * NEAR Intents is the truth. Every key on the account can move the money
 * alone, and the contract lets the last key be removed, which would lock the
 * money for good: Splash never writes that change. After each change Splash
 * reads the contract (has_public_key) before it calls the change done.
 *
 * One key change at a time per account (receiving_accounts.key_change_*):
 * two removals in flight could each see "another key" and together remove
 * every key. Every write to a key's row checks that its change is still the
 * one that was read.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { fromBase64 } from '@mysten/sui/utils';

import { findCredential, relyingPartyId } from '../auth/passkey.ts';
import {
  IntentsAccountError, intentsAccountOfP256, isKeyChangePayload, keyChangePayload, p256KeyText, readPasskeyAssertion, webauthnChallenge, type KeyChange, type PasskeyAssertion, type SignedWebauthnPayload,
} from '../funding/intents-account.ts';
import { NearTxError } from '../funding/near-tx.ts';
import * as store from './wallet-funding-store.ts';
import type { FundingDeps, Refusal } from './wallet-funding.ts';

const refuse = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });
const OFF = () => refuse(503, 'receiving_not_configured', 'The receiving account is not set up on this server.');
const NO_RELAY = () => refuse(503, 'relay_not_configured', 'Adding or removing a passkey needs Splashz\'s NEAR gas account, which is not set up on this server. Nothing was changed.');
/** A change that was sent but not seen on the account is given up this long after its message closed. */
const SENT_GRACE_MS = 2 * 60 * 1000;

export type KeyProblem = 'not_owner' | 'left_team' | 'passkey_replaced';
type StoredChange = {
  action: KeyChange['action'];
  payload: string;
  approverKeyId: string;
  approverUserId: string;
  preparedAt: string;
  sentAt?: string | null;
  txHash?: string | null;
  failure?: string | null;
};

// ─── The person and their passkey ────────────────────────────────────────

/** The passkey this person has on this site now, and the key it is at NEAR Intents. */
export async function passkeyOf(deps: FundingDeps, userId: string) {
  const rpId = relyingPartyId(deps.env);
  const credential = await findCredential(deps.db as never, { userId, rpId });
  if (!credential) return null;
  const publicKey = fromBase64(credential.publicKey);
  return { rpId, credential, publicKey, keyText: p256KeyText(publicKey), accountId: intentsAccountOfP256(publicKey) };
}
export type Passkey = NonNullable<Awaited<ReturnType<typeof passkeyOf>>>;

/**
 * The key that opened the account is on it from the start (an account id
 * made from a key always has that key). Recorded the first time the keys are
 * read, so accounts opened before this table existed have it too.
 */
async function ensureOpenerKey(deps: FundingDeps, account: store.ReceivingAccountRow): Promise<void> {
  const rows = await store.listReceivingKeys(deps.db, deps.orgId, account.accountId);
  if (rows.length > 0) return;
  await store.insertReceivingKey(deps.db, {
    id: `rk_${randomUUID()}`,
    orgId: deps.orgId,
    accountId: account.accountId,
    userId: account.openedBy,
    credentialId: account.credentialId,
    publicKey: account.publicKey,
    keyText: p256KeyText(fromBase64(account.publicKey)),
    status: 'active',
    addedAt: account.createdAt,
    addedBy: account.openedBy,
  });
}

/** Record the opening key (called right after the account is opened). */
export async function recordOpeningKey(deps: FundingDeps, account: store.ReceivingAccountRow): Promise<void> {
  await ensureOpenerKey(deps, account);
}

/**
 * May this person sign for the account through Splash? They must be an owner
 * now, and the passkey they have on this site now must be a key on the
 * account. A person whose key is on it but who is no longer an owner is
 * refused here (and shown as a key to remove).
 */
export async function signerFor(deps: FundingDeps, userId: string, account: store.ReceivingAccountRow) {
  const passkey = await passkeyOf(deps, userId);
  if (!passkey) return refuse(409, 'passkey_required', 'Set up your passkey first.');
  if (!(await store.isBusinessOwner(deps.db, deps.orgId, userId))) return refuse(403, 'owner_only', 'Only an owner can move money out of the receiving account.');
  await ensureOpenerKey(deps, account);
  const rows = await store.listReceivingKeys(deps.db, deps.orgId, account.accountId);
  const key = rows.find((r) => r.status === 'active' && r.keyText === passkey.keyText);
  if (!key) return refuse(403, 'not_account_passkey', 'Your passkey is not on the receiving account. Ask an owner whose passkey is on it to add yours.');
  return { ok: true as const, passkey, key };
}

// ─── What the screen shows ───────────────────────────────────────────────

function changeOf(row: store.ReceivingKeyRow): StoredChange | null {
  const c = row.change as StoredChange | null;
  return c && typeof c === 'object' && typeof c.payload === 'string' ? c : null;
}

function deadlineOf(payload: string): number {
  try {
    return new Date((JSON.parse(payload) as { deadline?: string }).deadline ?? '').getTime();
  } catch {
    return Number.NaN;
  }
}

/**
 * Settle a change that was sent: read the contract. Done when the key is (or
 * is no longer) on the account; given up when its message closed and nothing
 * changed. An unreadable contract leaves it as it is.
 */
async function settle(deps: FundingDeps, account: store.ReceivingAccountRow, row: store.ReceivingKeyRow): Promise<store.ReceivingKeyRow> {
  const change = changeOf(row);
  if (!change?.sentAt || !deps.receiving) return row;
  let on: boolean;
  try {
    on = await deps.receiving.ledger.hasKey(account.accountId, row.keyText);
  } catch {
    return row;
  }
  const now = deps.now();
  const expect = { status: row.status, preparedAt: change.preparedAt };
  let done: store.ReceivingKeyRow | null = null;
  if (change.action === 'add' && on) {
    done = await store.patchReceivingKey(deps.db, deps.orgId, row.id, expect, { status: 'active', addedAt: now, addedBy: change.approverUserId, change: null }, now);
  } else if (change.action === 'remove' && !on) {
    done = await store.patchReceivingKey(deps.db, deps.orgId, row.id, expect, { status: 'removed', removedAt: now, removedBy: change.approverUserId, change: null }, now);
  } else if (now.getTime() > deadlineOf(change.payload) + SENT_GRACE_MS) {
    const failure = change.failure ?? 'It did not reach NEAR Intents in time. Nothing changed.';
    done = await store.patchReceivingKey(deps.db, deps.orgId, row.id, expect, { change: { ...change, sentAt: null, failure } }, now);
  }
  if (!done) return row;
  await store.releaseKeyChange(deps.db, deps.orgId, row.id, now);
  return done;
}

/** A change still in flight: sent and not settled, or prepared and not yet closed. */
function isOpen(change: StoredChange | null, now: Date): change is StoredChange {
  if (!change || change.failure && !change.sentAt) return false;
  return Boolean(change.sentAt) || deadlineOf(change.payload) > now.getTime();
}

export type KeyView = {
  id: string;
  name: string;
  title: string | null;
  status: 'active' | 'requested';
  you: boolean;
  /** An owner now, with this key as their working passkey: can sign through Splash. */
  signer: boolean;
  /** Why this key should come off the account, if it should. */
  problem: KeyProblem | null;
  change: { action: KeyChange['action']; byYou: boolean; sent: boolean; failure: string | null } | null;
};

/** The keys on the account (and asked for), who they belong to, and what this person may do. */
export async function receivingKeys(deps: FundingDeps, account: store.ReceivingAccountRow, userId: string) {
  await ensureOpenerKey(deps, account);
  let rows = await store.listReceivingKeys(deps.db, deps.orgId, account.accountId);
  rows = await Promise.all(rows.map((r) => settle(deps, account, r)));
  const live = rows.filter((r) => r.status !== 'removed');
  const { people, revoked } = await store.receivingKeyPeople(deps.db, deps.orgId, [...new Set(live.map((r) => r.userId))], live.map((r) => r.credentialId));
  const passkey = await passkeyOf(deps, userId);
  const owner = await store.isBusinessOwner(deps.db, deps.orgId, userId);
  const keys: KeyView[] = live.map((r) => {
    const person = people.get(r.userId);
    const problem: KeyProblem | null = !person?.member ? 'left_team' : !person.owner ? 'not_owner' : revoked.has(r.credentialId) ? 'passkey_replaced' : null;
    const change = changeOf(r);
    return {
      id: r.id,
      name: person?.name ?? 'Someone who has left',
      title: person?.title ?? null,
      status: r.status as 'active' | 'requested',
      you: r.userId === userId,
      signer: r.status === 'active' && problem === null,
      problem,
      // A change prepared and never signed stops showing once its message closes.
      change: change && (change.sentAt || change.failure || deadlineOf(change.payload) > deps.now().getTime()) ? { action: change.action, byYou: change.approverUserId === userId, sent: Boolean(change.sentAt), failure: change.failure ?? null } : null,
    };
  });
  const mine = passkey ? live.find((r) => r.keyText === passkey.keyText) : undefined;
  const youSign = Boolean(owner && mine && mine.status === 'active' && keys.find((k) => k.id === mine.id)?.signer);
  return {
    keys,
    signers: keys.filter((k) => k.signer).length,
    you: {
      owner,
      signer: youSign,
      /** An owner with a passkey that is not on the account and not yet asked for. */
      canAsk: Boolean(owner && passkey && !mine),
      asked: Boolean(mine && mine.status === 'requested'),
    },
    relay: Boolean(deps.receiving?.relay),
  };
}

// ─── Ask, approve, remove ────────────────────────────────────────────────

/** An owner asks for their own passkey to be added. Nothing reaches NEAR Intents until another owner approves. */
export async function requestReceivingKey(deps: FundingDeps, userId: string) {
  if (!deps.receiving) return OFF();
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (!account) return refuse(409, 'no_receiving_account', 'This business has no receiving account yet.');
  if (!(await store.isBusinessOwner(deps.db, deps.orgId, userId))) return refuse(403, 'owner_only', 'Only an owner can have a passkey on the receiving account.');
  const passkey = await passkeyOf(deps, userId);
  if (!passkey) return refuse(409, 'passkey_required', 'Set up your passkey first.');
  await ensureOpenerKey(deps, account);
  const rows = await store.listReceivingKeys(deps.db, deps.orgId, account.accountId);
  const same = rows.find((r) => r.keyText === passkey.keyText);
  if (same?.status === 'active') return refuse(409, 'already_on_account', 'Your passkey is already on the receiving account.');
  // A key that was on the account and was taken off stays off: a lost or retired passkey is not brought back.
  if (same?.status === 'removed' && same.addedAt) return refuse(409, 'key_removed', 'This passkey was removed from the receiving account. Set up a new passkey to be added again.');
  const now = deps.now();
  // An earlier request for a passkey this person no longer has is withdrawn.
  for (const r of rows) {
    if (r.userId === userId && r.status === 'requested' && r.keyText !== passkey.keyText) {
      await store.patchReceivingKey(deps.db, deps.orgId, r.id, { status: 'requested' }, { status: 'removed', removedAt: now, removedBy: userId, change: null }, now);
    }
  }
  if (same?.status === 'removed') {
    // A request that was withdrawn, never on the account: asked for again.
    await store.patchReceivingKey(deps.db, deps.orgId, same.id, { status: 'removed' }, { status: 'requested', requestedAt: now, removedAt: null, removedBy: null, change: null }, now);
  } else if (!same) {
    await store.insertReceivingKey(deps.db, {
      id: `rk_${randomUUID()}`, orgId: deps.orgId, accountId: account.accountId, userId, credentialId: passkey.credential.id,
      publicKey: passkey.credential.publicKey, keyText: passkey.keyText, status: 'requested', requestedAt: now,
    });
  }
  return { ok: true as const, ...(await receivingKeys(deps, account, userId)) };
}

const LAST_SIGNER = () => refuse(409, 'last_signer', 'This is the last passkey an owner can use. Removing it would lock the money in the receiving account for good. Add another owner\'s passkey first.');

/**
 * Keys an owner can sign with now. A key with a removal in flight does not
 * count: it may already be off the account.
 */
async function workingKeys(deps: FundingDeps, rows: store.ReceivingKeyRow[], now: Date) {
  const { people, revoked } = await store.receivingKeyPeople(deps.db, deps.orgId, [...new Set(rows.map((r) => r.userId))], rows.map((r) => r.credentialId));
  return (r: store.ReceivingKeyRow) => {
    const c = changeOf(r);
    return r.status === 'active' && Boolean(people.get(r.userId)?.owner) && !revoked.has(r.credentialId) && !(c?.action === 'remove' && isOpen(c, now));
  };
}

const signRequest = (payload: string, passkey: Passkey) => ({ payload, challenge: webauthnChallenge(payload), rpId: passkey.rpId, browserId: passkey.credential.browserId ?? null });

/**
 * Write the change for one key and hand it to this owner's passkey:
 * 'add' a requested key, 'remove' a key on the account, or 'withdraw' a
 * request (no signature: nothing is on the account yet).
 */
export async function prepareReceivingKeyChange(deps: FundingDeps, userId: string, keyId: string, action: unknown) {
  if (!deps.receiving) return OFF();
  if (action !== 'add' && action !== 'remove' && action !== 'withdraw') return refuse(400, 'bad_action', 'Say whether to add, remove or withdraw.');
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (!account) return refuse(409, 'no_receiving_account', 'This business has no receiving account yet.');
  await ensureOpenerKey(deps, account);
  const rows = await Promise.all((await store.listReceivingKeys(deps.db, deps.orgId, account.accountId)).map((r) => settle(deps, account, r)));
  const row = rows.find((r) => r.id === keyId);
  if (!row || row.status === 'removed') return refuse(404, 'not_found', 'No such passkey on the receiving account.');
  const now = deps.now();

  if (action === 'withdraw') {
    if (row.status !== 'requested') return refuse(409, 'not_requested', 'Only a passkey that was asked for, and not added, can be withdrawn.');
    const owner = await store.isBusinessOwner(deps.db, deps.orgId, userId);
    if (row.userId !== userId && !owner) return refuse(403, 'owner_only', 'Only the person who asked, or an owner, can withdraw it.');
    // An add already sent may land: it is settled against the contract, never withdrawn under it.
    if (changeOf(row)?.sentAt) return refuse(409, 'change_in_progress', 'This passkey is being added right now. Look again in a minute.');
    const gone = await store.patchReceivingKey(deps.db, deps.orgId, row.id, { status: 'requested', unsent: true }, { status: 'removed', removedAt: now, removedBy: userId, change: null }, now);
    if (!gone) return refuse(409, 'changed', 'This passkey changed while you were looking. Look again.');
    await store.releaseKeyChange(deps.db, deps.orgId, row.id, now);
    return { ok: true as const, withdrawn: true, ...(await receivingKeys(deps, account, userId)) };
  }

  if (!deps.receiving.relay) return NO_RELAY();
  const signer = await signerFor(deps, userId, account);
  if (!signer.ok) return signer;
  const pending = changeOf(row);
  if (pending?.sentAt) return refuse(409, 'change_in_progress', 'A change to this passkey is already on its way. Look again in a minute.');
  if (isOpen(pending, now) && pending.approverUserId !== userId) return refuse(409, 'change_in_progress', 'Another owner is approving a change to this passkey. Look again in a few minutes.');
  if (rows.some((r) => r.id !== row.id && isOpen(changeOf(r), now))) return refuse(409, 'change_in_progress', 'Another passkey change on this account is on its way. One change at a time: look again in a few minutes.');
  const works = await workingKeys(deps, rows, now);

  if (action === 'add') {
    const { people, revoked } = await store.receivingKeyPeople(deps.db, deps.orgId, [row.userId], [row.credentialId]);
    if (row.status !== 'requested') return refuse(409, 'not_requested', 'This passkey is already on the receiving account.');
    if (!people.get(row.userId)?.owner) return refuse(409, 'not_owner', 'Only an owner\'s passkey can be added. This person is not an owner now.');
    if (revoked.has(row.credentialId)) return refuse(409, 'passkey_replaced', 'This person has since replaced that passkey. They need to ask again with the new one.');
  } else {
    if (row.status !== 'active') return refuse(409, 'not_on_account', 'This passkey is not on the receiving account.');
    if (!rows.some((r) => r.id !== row.id && works(r))) return LAST_SIGNER();
  }

  let payload: string;
  try {
    payload = keyChangePayload({ accountId: account.accountId, saltHex: await deps.receiving.ledger.salt(), now, random: randomBytes(7), change: { action, keyText: row.keyText } });
  } catch (error) {
    if (error instanceof IntentsAccountError) return refuse(400, error.code, error.message);
    return refuse(502, 'ledger_unavailable', 'NEAR Intents could not be read just now. Nothing was changed.');
  }
  if (!(await store.claimKeyChange(deps.db, deps.orgId, row.id, new Date(deadlineOf(payload) + SENT_GRACE_MS), now))) {
    return refuse(409, 'change_in_progress', 'Another passkey change on this account is on its way. One change at a time: look again in a few minutes.');
  }
  const change: StoredChange = { action, payload, approverKeyId: signer.key.id, approverUserId: userId, preparedAt: now.toISOString() };
  const saved = await store.patchReceivingKey(deps.db, deps.orgId, row.id, { status: row.status, preparedAt: pending?.preparedAt ?? null, unsent: true }, { change }, now);
  if (!saved) return refuse(409, 'changed', 'This passkey changed while you were looking. Look again.');
  return { ok: true as const, keyId: row.id, action, sign: signRequest(payload, signer.passkey) };
}

function assertionOf(value: unknown): PasskeyAssertion {
  const v = (value ?? {}) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' && x.length <= 8192 ? x : '');
  return { clientDataJSON: s(v.clientDataJSON), authenticatorData: s(v.authenticatorData), signature: s(v.signature) };
}

/**
 * Send the change this owner's passkey signed. The signature is checked here,
 * over the exact message prepared, with the key of the owner who prepared it.
 * Then the contract is read: the change counts as done only once NEAR
 * Intents shows it.
 */
export async function approveReceivingKeyChange(deps: FundingDeps, userId: string, keyId: string, assertion: unknown) {
  if (!deps.receiving) return OFF();
  const relay = deps.receiving.relay;
  if (!relay) return NO_RELAY();
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (!account) return refuse(409, 'no_receiving_account', 'This business has no receiving account yet.');
  const signer = await signerFor(deps, userId, account);
  if (!signer.ok) return signer;
  const row = (await store.listReceivingKeys(deps.db, deps.orgId, account.accountId)).find((r) => r.id === keyId);
  const change = row ? changeOf(row) : null;
  if (!row || !change || change.failure) return refuse(409, 'not_prepared', 'This change has not been prepared. Start it again.');
  if (change.approverUserId !== userId || change.approverKeyId !== signer.key.id) return refuse(403, 'not_your_change', 'This change was prepared for another owner\'s passkey.');
  if (change.sentAt) return { ok: true as const, again: true, ...(await receivingKeys(deps, account, userId)) };
  const now = deps.now();
  if (!isKeyChangePayload(change.payload, { accountId: account.accountId, change: { action: change.action, keyText: row.keyText }, now })) {
    if (await store.patchReceivingKey(deps.db, deps.orgId, row.id, { status: row.status, preparedAt: change.preparedAt, unsent: true }, { change: null }, now)) {
      await store.releaseKeyChange(deps.db, deps.orgId, row.id, now);
    }
    return refuse(409, 'change_closed', 'This change ran out of time before it was approved. Start it again.');
  }
  let signed: SignedWebauthnPayload;
  try {
    signed = readPasskeyAssertion({ payload: change.payload, publicKey: signer.passkey.publicKey, rpId: signer.passkey.rpId, assertion: assertionOf(assertion) });
  } catch (error) {
    if (error instanceof IntentsAccountError) return refuse(400, error.code, error.message);
    throw error;
  }
  // Still this account's one change in flight, and still not the last working key, now, as it is sent.
  if (!(await store.claimKeyChange(deps.db, deps.orgId, row.id, new Date(deadlineOf(change.payload) + SENT_GRACE_MS), now))) {
    return refuse(409, 'change_in_progress', 'Another passkey change on this account is on its way. Look again in a few minutes.');
  }
  if (change.action === 'remove') {
    const rows = await store.listReceivingKeys(deps.db, deps.orgId, account.accountId);
    const works = await workingKeys(deps, rows, now);
    const others = rows.filter((r) => r.id !== row.id && works(r));
    // The contract, not this table, says which keys are on it: one other working key must really be there.
    let onChain = false;
    try {
      for (const r of others) if ((onChain = await deps.receiving.ledger.hasKey(account.accountId, r.keyText))) break;
    } catch {
      return refuse(502, 'ledger_unavailable', 'NEAR Intents could not be read just now. Nothing was changed.');
    }
    if (!onChain) return LAST_SIGNER();
  }
  // Marked as sent before it is sent, only if it is still the change that was read: if the answer is lost, the contract is read to know.
  const sending: StoredChange = { ...change, sentAt: now.toISOString() };
  const marked = await store.patchReceivingKey(deps.db, deps.orgId, row.id, { status: row.status, preparedAt: change.preparedAt, unsent: true }, { change: sending }, now);
  if (!marked) return refuse(409, 'changed', 'This passkey changed while you were approving. Nothing was sent. Look again.');
  const after = { status: row.status, preparedAt: change.preparedAt };
  try {
    const { txHash } = await relay.execute([signed]);
    await store.patchReceivingKey(deps.db, deps.orgId, row.id, after, { change: { ...sending, txHash } }, now);
  } catch (error) {
    if (!(error instanceof NearTxError)) throw error;
    // Refused: read the contract once anyway. If the change holds, it settles as done; if not, it is closed with nothing changed.
    let held = error.code !== 'tx_failed';
    if (!held) {
      try {
        const on = await deps.receiving.ledger.hasKey(account.accountId, row.keyText);
        held = change.action === 'add' ? on : !on;
      } catch {
        held = true; // unreadable: keep it as sent, and the contract is read again later
      }
    }
    if (held) {
      await store.patchReceivingKey(deps.db, deps.orgId, row.id, after, { change: { ...sending, failure: error.message } }, now);
    } else {
      await store.patchReceivingKey(deps.db, deps.orgId, row.id, after, { change: { ...change, sentAt: null, failure: error.message } }, now);
      await store.releaseKeyChange(deps.db, deps.orgId, row.id, now);
      return refuse(502, 'change_refused', 'NEAR Intents did not accept the change. Nothing changed.');
    }
  }
  return { ok: true as const, again: false, ...(await receivingKeys(deps, account, userId)) };
}
