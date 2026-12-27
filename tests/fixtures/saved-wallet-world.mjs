/**
 * Saved wallets on top of the wallet world (wallet-world.mjs): a registered
 * business wallet with three owners, a model of what each Sui transaction
 * brought in, the live holds and the live check before every signature, and a
 * passkey each owner confirms with. Nothing reaches a network.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { and, eq, inArray } from 'drizzle-orm';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { PasskeyPublicKey } from '@mysten/sui/keypairs/passkey';
import { fromBase64, normalizeSuiAddress, toBase58, toHex } from '@mysten/sui/utils';

import * as schema from '../../lib/db/schema.ts';
import { kytProviderFromEnv } from '../../lib/compliance/kyt.ts';
import { WITHDRAW_WAIT_MS } from '../../lib/funding/saved-wallets.ts';
import { DEFAULT_LIMITS } from '../../lib/limits/rules.ts';
import { startBusinessWallet } from '../../lib/server/business-wallet.ts';
import { depositReturnBeforeSign, settleReturnedDeposits } from '../../lib/server/deposit-returns.ts';
import { ownWithdrawalBeforeSign } from '../../lib/server/own-wallet-withdrawals.ts';
import { addSavedWallet, allowMoneyOut, proveSavedWallet } from '../../lib/server/saved-wallets.ts';
import { sentBy } from '../../lib/server/transfer-out-checks.ts';
import { signingInbox, submitPartialSignature } from '../../lib/server/wallet-signing.ts';
import { recordDeposit, walletFundsWithheld, walletSourceChallenge } from '../../lib/server/wallet-funding.ts';
import { USDC, world } from './wallet-world.mjs';

export const OPERATOR = normalizeSuiAddress(`0x${'0e'.repeat(32)}`);
const FP_KEY = toHex(randomBytes(24));
export const ENV = { NODE_ENV: 'test', FUNDING_SOURCE_FINGERPRINT_KEY: FP_KEY };
export const HOUR = 60 * 60 * 1000;

/** An address the sandbox screens as clear, a sanctions hit, or needing a look. */
export const clearAddr = () => normalizeSuiAddress(`0x${toHex(randomBytes(30))}c1ea`);
export const deadAddr = () => normalizeSuiAddress(`0x${toHex(randomBytes(30))}dead`);
export const beefAddr = () => normalizeSuiAddress(`0x${toHex(randomBytes(30))}beef`);

const KEY_OF = { 'u-founder': 'founder', 'u-two': 'two', 'u-three': 'three', 'u-north': 'north' };

export async function savedWorld({ owners = 3 } = {}) {
  const w = await world();
  await w.db.update(schema.organizations).set({ legalName: 'Acme Trading Sdn. Bhd.' }).where(eq(schema.organizations.id, 'acme'));
  const signTx = async (user, view) => (await w.keys[KEY_OF[user]].keypair.signTransaction(fromBase64(view.transactionBytes))).signature;

  const nominate = await startBusinessWallet(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', founder: { userId: 'u-founder', passkeyPublicKey: w.keys.founder.publicKey }, owners: w.owners });
  assert.equal(nominate.ok, true, JSON.stringify(nominate));
  await submitPartialSignature(w.signing, { orgId: 'acme', userId: 'u-founder', id: nominate.request.id, signature: await signTx('u-founder', nominate.request), digest: nominate.request.digest });
  const [register] = await signingInbox(w.signing, { orgId: 'acme', userId: 'u-two' });
  for (const u of ['u-two', 'u-three']) await submitPartialSignature(w.signing, { orgId: 'acme', userId: u, id: register.id, signature: await signTx(u, register), digest: register.digest });
  const wallet = normalizeSuiAddress((await w.ctx.readAccount()).wallet);
  w.balances.set(wallet, { coinMinor: 0n, addressBalanceMinor: 0n });

  // One owner of the business, or two: the others stay signers of the wallet but may no longer decide.
  const gone = ['u-three', 'u-two'].slice(0, 3 - owners);
  if (gone.length > 0) await w.db.update(schema.memberships).set({ role: 'viewer' }).where(and(eq(schema.memberships.orgId, 'acme'), inArray(schema.memberships.userId, gone)));
  for (const [userId, name] of Object.entries(KEY_OF)) {
    await w.db.insert(schema.passkeyCredentials).values({ id: `cred-${userId}`, userId, publicKey: w.keys[name].publicKey, rpId: 'localhost', credentialId: `raw-${userId}`, suiAddress: w.keys[name].address });
  }

  const txs = new Map();
  const order = [];
  const verdicts = new Map();
  const now = () => w.signing.now();
  const sandbox = kytProviderFromEnv({ NODE_ENV: 'test' }, { now });
  const kyt = {
    ...sandbox,
    screen: async (s) => {
      const forced = verdicts.get(s.address.toLowerCase());
      if (forced === 'down') throw new Error('screening is down');
      const answer = await sandbox.screen(s);
      return forced ? { ...answer, verdict: forced, reference: `${answer.reference}:${forced}` } : answer;
    },
  };
  w.ctx.kyt = kyt;

  const funding = (orgId = 'acme') => ({
    db: w.db,
    orgId,
    env: ENV,
    now,
    network: 'testnet',
    readWallet: async () => (orgId === 'acme' ? (await w.ctx.readAccount()).wallet : null),
    readTransaction: async (d) => txs.get(d) ?? null,
    listWalletDigests: async (_wallet, cursor) => {
      const from = cursor ? order.indexOf(cursor) + 1 : 0;
      const digests = order.slice(from);
      return { digests, cursor: digests.at(-1) ?? cursor, hasMore: false };
    },
    kyt,
    companyName: async () => 'Acme Trading Sdn. Bhd.',
    coinTypes: { USDC, USDT: `0x${'d7'.repeat(32)}::usdt::USDT`, USDSUI: `0x${'d8'.repeat(32)}::usdsui::USDSUI` },
    splashAddresses: [OPERATOR],
    signedPartners: new Set(),
  });

  const notices = [];
  const saved = (orgId = 'acme') => ({
    ...funding(orgId),
    verifyPasskey: async ({ userId, message, signature }) => {
      try {
        const ok = await new PasskeyPublicKey(fromBase64(w.keys[KEY_OF[userId]].publicKey)).verifyPersonalMessage(message, signature);
        return ok ? { ok: true, credentialId: `cred-${userId}` } : { ok: false, reason: 'the signature does not match your enrolled passkey' };
      } catch {
        return { ok: false, reason: 'the signature could not be checked' };
      }
    },
    notifyOwners: async (n) => (notices.push(n), 3),
  });

  w.ctx.heldUsdc = async (address, balance) => {
    const withheld = await walletFundsWithheld(funding(), balance, normalizeSuiAddress(address));
    if (!withheld.ok) throw new Error(withheld.error);
    return BigInt(withheld.withheldMinor);
  };

  const settings = { company: { ok: true }, limits: { ...DEFAULT_LIMITS, per_payment: 5_000_000_000n, daily: 8_000_000_000n, monthly: 20_000_000_000n } };
  const out = (orgId = 'acme') => ({
    db: w.db,
    orgId,
    ctx: w.ctx,
    funding: funding(orgId),
    now,
    kyt,
    company: async () => settings.company,
    limits: async () => settings.limits,
    splashAddresses: [OPERATOR],
  });

  w.signing.beforeSign = async (request) => (request.purpose === 'deposit_return' ? depositReturnBeforeSign(out(), request) : ownWithdrawalBeforeSign(out(), request));
  const steps = w.signing.onExecuted;
  w.signing.onExecuted = async (request) => {
    await steps(request);
    // The model chain moves no balances: what these two requests sent leaves the wallet here.
    if (request.purpose === 'deposit_return' || request.purpose === 'own_wallet_withdrawal') {
      const b = w.balances.get(wallet);
      w.balances.set(wallet, { ...b, addressBalanceMinor: b.addressBalanceMinor - sentBy(request).amountMinor });
    }
    if (request.purpose === 'deposit_return') await settleReturnedDeposits(w.db, { orgId: request.orgId, now: now() });
  };

  /** USDC lands in the business wallet: the chain has it, the balance shows it, and the watcher records it. */
  const deliver = async ({ sender = clearAddr(), amount = 1_000_000n, coinType = USDC, record = true } = {}) => {
    const digest = toBase58(randomBytes(32));
    txs.set(digest, { digest, success: true, sender, timestampMs: now().getTime(), balanceChanges: [{ address: wallet, coinType, amount: String(amount) }, { address: sender, coinType, amount: String(-amount) }], events: [] });
    order.push(digest);
    if (coinType === USDC) {
      const b = w.balances.get(wallet) ?? { coinMinor: 0n, addressBalanceMinor: 0n };
      w.balances.set(wallet, { ...b, addressBalanceMinor: b.addressBalanceMinor + amount });
    }
    if (!record) return { digest, sender };
    const made = await recordDeposit(funding(), { digest });
    assert.equal(made.ok, true, JSON.stringify(made));
    return { digest, sender, deposit: made.deposits[0] };
  };

  /** Ask, read what to sign, sign it with this person's own passkey, and send it again. */
  const withPasskey = async (userId, run) => {
    const asked = await run(null);
    if (asked.ok || asked.code !== 'passkey_required') return asked;
    const { signature } = await w.keys[KEY_OF[userId]].keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
    return run({ id: asked.approval.id, signature });
  };

  const newKey = () => {
    for (;;) {
      const key = new Ed25519Keypair();
      if (!/(dead|beef)$/.test(key.toSuiAddress())) return key;
    }
  };

  const prove = async (userId, sourceId, key) => {
    const ch = await walletSourceChallenge(saved(), sourceId);
    assert.equal(ch.ok, true, JSON.stringify(ch));
    const { signature } = await key.signPersonalMessage(new TextEncoder().encode(ch.challenge.message));
    return proveSavedWallet(saved(), { userId, sourceId, challengeId: ch.challenge.id, signature });
  };

  /** A saved and proven Sui wallet of the business. */
  const saveSui = async (userId = 'u-founder', key = newKey(), label) => {
    const address = key.toSuiAddress();
    const added = await withPasskey(userId, (answer) => addSavedWallet(saved(), { userId, chain: 'SUI', address, label, answer }));
    assert.equal(added.ok, true, JSON.stringify(added));
    const proven = await prove(userId, added.source.id, key);
    assert.equal(proven.ok, true, JSON.stringify(proven));
    return { key, address, id: added.source.id, source: proven.source };
  };

  /** A saved Sui wallet money can go out to now: proven, approved by a second owner, and past its 24 hours. */
  const savedOut = async (label) => {
    const one = await saveSui('u-founder', newKey(), label);
    if (owners > 1) {
      const yes = await withPasskey('u-two', (answer) => allowMoneyOut(saved(), { userId: 'u-two', sourceId: one.id, answer }));
      assert.equal(yes.ok, true, JSON.stringify(yes));
    }
    advance(WITHDRAW_WAIT_MS);
    return one;
  };

  const advance = (ms) => w.setNow(new Date(now().getTime() + ms));
  const sign = async (userId, view) => submitPartialSignature(w.signing, { orgId: 'acme', userId, id: view.id, signature: await signTx(userId, view), digest: view.digest });

  return { ...w, wallet, funding, saved, out, settings, verdicts, ownerNotices: notices, txs, deliver, withPasskey, newKey, prove, saveSui, savedOut, advance, now, sign, signTx };
}
