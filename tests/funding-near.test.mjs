/**
 * Other coins in by NEAR Intents (lib/server/funding-near.ts): USDT on Tron
 * and USDC or USDT on Solana, delivered as USDC on Sui. PGlite with every
 * migration. The route is a model fed the route's own signed answers, saved
 * from the live service with sample addresses and no money sent. Nothing
 * reaches a network.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { eq } from 'drizzle-orm';
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { savedWallet } from './helpers/saved-wallet.mjs';
import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { fundingSources } from '../lib/db/schema.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { isSolanaAddress, oneClickOriginOf } from '../lib/funding/near-intents.ts';
import { ONE_CLICK_SIGNING_KEY, verifyOneClickQuote } from '../lib/funding/near-intents-signature.ts';
import { nearRouteEnabled, nearRouteFromEnv, nearTopUpStatus, openNearDeposit } from '../lib/server/funding-near.ts';
import { parseRate } from '../lib/money.ts';
import { createFundingIntent, getFundingIntent, fundingOptions, quoteFunding } from '../lib/server/wallet-funding.ts';
import * as store from '../lib/server/wallet-funding-store.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const DRY_TRON = fixture('one-click-dry-quote-tron-usdt');
const DRY_SOL = fixture('one-click-dry-quote-sol-usdc');
const DRY_SOL_USDT = fixture('one-click-dry-quote-sol-usdt');
const FIRM_TRON = fixture('one-click-firm-quote-tron-usdt');
const FIRM_SOL = fixture('one-click-firm-quote-sol-usdc');
const ALL = [DRY_TRON, DRY_SOL, DRY_SOL_USDT, FIRM_TRON, FIRM_SOL];

const WALLET = normalizeSuiAddress(DRY_TRON.quoteRequest.recipient);
const TRON_FROM = DRY_TRON.quoteRequest.refundTo;
const SOL_FROM = DRY_SOL.quoteRequest.refundTo;
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
/** Before the saved addresses close. */
const T0 = new Date(new Date(FIRM_TRON.quote.deadline).getTime() - 20 * 60 * 1000);
const DECLARATION = { sourceOfFunds: 'business_revenue', ownFunds: true };

/** The route, answering with its saved answer for the same coin and kind of request. */
function routeModel(over = {}) {
  const calls = { quote: [], status: [] };
  return {
    calls,
    quote: async (request) => {
      calls.quote.push(request);
      if (over.quote) return over.quote(request);
      return ALL.find((a) => a.quoteRequest.originAsset === request.originAsset && a.quoteRequest.dry === request.dry) ?? null;
    },
    status: async (address) => {
      calls.status.push(address);
      return over.status ? over.status(address) : null;
    },
  };
}

async function world(route = routeModel()) {
  const { db } = await migratedDb();
  let now = T0;
  const deps = (orgId = 'acme', extra = {}) => ({
    db, orgId, env: { NODE_ENV: 'test' }, now: () => now, network: 'mainnet',
    readWallet: async () => WALLET, readTransaction: async () => null,
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => now }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: now.toISOString() }),
    nearRoute: route,
    ...extra,
  });
  const near = (orgId = 'acme', extra = {}) => ({ db, orgId, network: 'mainnet', now: () => now, route, ...extra });
  const TRON = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', amountIn: '1000000000', refundTo: TRON_FROM };
  const SOL = { channel: 'swap', route: 'near_intents', sourceChain: 'SOLANA', fromToken: 'USDC', amountIn: '5000000000', refundTo: SOL_FROM };
  // The wallet unconverted money goes back to is one the business saved and proved first.
  const saved = {};
  for (const orgId of ['acme', 'northwind']) for (const [chain, address] of [['TRON', TRON_FROM], ['SOLANA', SOL_FROM]]) saved[`${orgId}:${chain}`] = await savedWallet(db, { orgId, chain, address });
  const topUp = async (ask = TRON, over = {}) => {
    const q = await quoteFunding(deps(over.orgId), ask);
    assert.equal(q.ok, true, JSON.stringify(q));
    const made = await createFundingIntent(deps(over.orgId), { ...ask, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: DECLARATION, userId: 'u', clientKey: over.key ?? 'k-near-0001' });
    assert.equal(made.ok, true, JSON.stringify(made));
    return made.intent;
  };
  return { db, deps, near, topUp, TRON, SOL, saved, route, at: (d) => { now = d; } };
}

test('the route signs its answers, and a changed answer is not its own', () => {
  for (const answer of ALL) assert.equal(verifyOneClickQuote(answer), true, answer._source);
  const address = structuredClone(FIRM_TRON);
  address.quote.depositAddress = TRON_FROM;
  assert.equal(verifyOneClickQuote(address), false, 'another deposit address');
  const least = structuredClone(DRY_SOL);
  least.quote.minAmountOut = '1';
  assert.equal(verifyOneClickQuote(least), false, 'another least amount');
  const wallet = structuredClone(FIRM_SOL);
  wallet.quoteRequest.recipient = `0x${'11'.repeat(32)}`;
  assert.equal(verifyOneClickQuote(wallet), false, 'another wallet');
  assert.equal(verifyOneClickQuote(DRY_TRON, 'ed25519:11111111111111111111111111111111'), false, 'another key');
  assert.equal(verifyOneClickQuote({ ...DRY_TRON, signature: undefined }), false);
  assert.match(ONE_CLICK_SIGNING_KEY, /^ed25519:/);
});

test('the coins it takes, and what an address on each chain looks like', () => {
  assert.equal(oneClickOriginOf('tron', 'usdt'), 'TRON_USDT');
  assert.equal(oneClickOriginOf('SOLANA', 'USDC'), 'SOL_USDC');
  assert.equal(oneClickOriginOf('SOLANA', 'USDT'), 'SOL_USDT');
  assert.equal(oneClickOriginOf('TRON', 'USDC'), null, 'USDC on Tron is not offered');
  assert.equal(oneClickOriginOf('BASE', 'USDT'), null);
  assert.equal(isSolanaAddress(SOL_FROM), true);
  assert.equal(isSolanaAddress(FIRM_SOL.quote.depositAddress), true);
  assert.equal(isSolanaAddress(TRON_FROM), false);
  assert.equal(isSolanaAddress(WALLET), false);
});

test('a price for USDT on Tron and for USDC on Solana, to the business wallet only', async () => {
  const w = await world();
  const tron = await quoteFunding(w.deps(), w.TRON);
  assert.equal(tron.ok, true, JSON.stringify(tron));
  assert.equal(tron.quote.channel, 'swap');
  assert.equal(tron.quote.destination, WALLET);
  assert.equal(tron.quote.asset, 'USDT');
  assert.equal(tron.quote.amountMinor, '1000000000');
  assert.equal(tron.quote.arrivesMinMinor, DRY_TRON.quote.minAmountOut);
  assert.equal(tron.quote.detail.route, 'near_intents');
  assert.equal(tron.quote.detail.refundTo, TRON_FROM);
  assert.deepEqual(tron.quote.lines, [{ payee: 'route', label: 'NEAR Intents route cost (estimate)', amountMinor: String(1000000000n - BigInt(DRY_TRON.quote.amountOut)) }]);
  const sent = w.route.calls.quote[0];
  assert.equal(sent.dry, true, 'a price makes no address');
  assert.equal(sent.recipient, WALLET);
  assert.equal(sent.recipientType, 'DESTINATION_CHAIN');
  assert.equal(sent.refundType, 'ORIGIN_CHAIN');
  assert.equal('appFees' in sent, false, 'Splash adds no fee');

  const sol = await quoteFunding(w.deps(), w.SOL);
  assert.equal(sol.ok, true, JSON.stringify(sol));
  assert.equal(sol.quote.asset, 'USDC');
  assert.equal(sol.quote.arrivesMinMinor, DRY_SOL.quote.minAmountOut);
  assert.equal(sol.quote.detail.origin, 'SOL_USDC');
  assert.equal(sol.quote.detail.timeEstimateSeconds, DRY_SOL.quote.timeEstimate);
});

test('a price is refused for a bad sending address, an unknown coin, or a route that is not set up', async () => {
  const w = await world();
  assert.equal((await quoteFunding(w.deps(), { ...w.TRON, refundTo: SOL_FROM })).code, 'bad_request', 'a Solana address for Tron');
  assert.equal((await quoteFunding(w.deps(), { ...w.SOL, refundTo: TRON_FROM })).code, 'bad_request');
  assert.equal((await quoteFunding(w.deps(), { ...w.TRON, refundTo: undefined })).status, 400);
  assert.equal((await quoteFunding(w.deps(), { ...w.TRON, sourceChain: 'BASE' })).code, 'bad_request');
  assert.equal((await quoteFunding(w.deps(), { ...w.TRON, slippageBps: 301 })).code, 'bad_request');
  const off = await quoteFunding(w.deps('acme', { nearRoute: null }), w.TRON);
  assert.deepEqual([off.status, off.code], [503, 'route_not_configured']);
  assert.equal(w.route.calls.quote.length, 0, 'the route was never asked');
});

test('an answer that is not the route\'s own, or not for this wallet, is never shown', async () => {
  const changed = structuredClone(DRY_TRON);
  changed.quote.minAmountOut = String(BigInt(changed.quote.minAmountOut) + 1n);
  const tampered = await world(routeModel({ quote: async () => changed }));
  const a = await quoteFunding(tampered.deps(), tampered.TRON);
  assert.deepEqual([a.status, a.code], [502, 'bad_answer']);

  const other = await world(routeModel({ quote: async () => DRY_SOL }));
  const b = await quoteFunding(other.deps(), other.TRON);
  assert.deepEqual([b.status, b.code], [502, 'mismatch'], 'an answer for another coin');

  const elsewhere = await world();
  const c = await quoteFunding({ ...elsewhere.deps(), readWallet: async () => normalizeSuiAddress(`0x${'22'.repeat(32)}`) }, elsewhere.TRON);
  assert.deepEqual([c.status, c.code], [502, 'mismatch'], 'the saved answer pays another wallet than this business has');
});

test('a top-up gets one deposit address, signed by the route, and keeps it', async () => {
  const w = await world();
  const intent = await w.topUp();
  assert.equal(intent.declaration.sourceOfFunds, 'business_revenue');
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'not_opened');

  const opened = await openNearDeposit(w.near(), intent.id);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.opened, true);
  assert.equal(opened.deposit.address, FIRM_TRON.quote.depositAddress);
  assert.equal(opened.deposit.deadline, new Date(FIRM_TRON.quote.deadline).toISOString());
  assert.equal(opened.deposit.chain, 'TRON');
  assert.equal(opened.deposit.amountIn, '1000000000');
  assert.equal(opened.deposit.minOutMinor, FIRM_TRON.quote.minAmountOut);
  const firm = w.route.calls.quote.at(-1);
  assert.deepEqual([firm.dry, firm.recipient, firm.refundTo, firm.amount], [false, WALLET, TRON_FROM, '1000000000']);

  const asked = w.route.calls.quote.length;
  const again = await openNearDeposit(w.near(), intent.id);
  assert.deepEqual([again.opened, again.deposit.address], [false, FIRM_TRON.quote.depositAddress]);
  assert.equal(w.route.calls.quote.length, asked, 'the route is not asked for a second address');

  const row = await store.getIntent(w.db, 'acme', intent.id);
  assert.equal(row.providerRef, `near:${FIRM_TRON.quote.depositAddress}`);
  assert.equal(row.instructions.deposit.signature, FIRM_TRON.signature, 'the route\'s signature is kept with the top-up');
  assert.ok(row.expiresAt.getTime() > new Date(FIRM_TRON.quote.deadline).getTime(), 'the top-up outlives its address');

  assert.equal((await openNearDeposit(w.near('other'), intent.id)).status, 404, 'another business cannot see it');
  assert.equal((await nearTopUpStatus(w.near('other'), intent.id)).status, 404);
});

test('USDC from Solana gets a Solana address', async () => {
  const w = await world();
  const intent = await w.topUp(w.SOL);
  const opened = await openNearDeposit(w.near(), intent.id);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.deposit.address, FIRM_SOL.quote.depositAddress);
  assert.deepEqual([opened.deposit.chain, opened.deposit.token], ['SOLANA', 'USDC']);
});

test('no address is made off mainnet, for a lower price than accepted, or for another kind of top-up', async () => {
  const w = await world();
  const intent = await w.topUp();
  const testnet = await openNearDeposit(w.near('acme', { network: 'testnet' }), intent.id);
  assert.deepEqual([testnet.status, testnet.code], [409, 'route_mainnet_only']);

  const row = await store.getIntent(w.db, 'acme', intent.id);
  await store.patchIntent(w.db, 'acme', intent.id, { quote: { ...row.quote, arrivesMinMinor: String(BigInt(FIRM_TRON.quote.minAmountOut) + 1n) } });
  const moved = await openNearDeposit(w.near(), intent.id);
  assert.deepEqual([moved.status, moved.code], [409, 'quote_changed']);
  assert.equal((await store.getIntent(w.db, 'acme', intent.id)).instructions.deposit, undefined, 'nothing was kept');

  const base = await savedWallet(w.db, { chain: 'EVM', address: `0x${'d1'.repeat(20)}` });
  const cctp = await createFundingIntent(w.deps(), { channel: 'cctp', amount: '50', sourceChain: 'BASE', sourceId: base.id, userId: 'u', clientKey: 'k-near-cctp1' });
  assert.equal(cctp.ok, true, JSON.stringify(cctp));
  assert.equal((await openNearDeposit(w.near(), cctp.intent.id)).code, 'not_near_route');

  const bad = structuredClone(FIRM_TRON);
  bad.quote.depositAddress = TRON_FROM;
  const forged = await world(routeModel({ quote: async (r) => (r.dry ? DRY_TRON : bad) }));
  const fi = await forged.topUp();
  const refused = await openNearDeposit(forged.near(), fi.id);
  assert.deepEqual([refused.status, refused.code], [502, 'bad_answer'], 'an address the route did not sign is never shown');
});

test('the status follows the route, and a refund ends the top-up', async () => {
  let answer = null;
  const w = await world(routeModel({ status: async () => answer }));
  const intent = await w.topUp();
  await openNearDeposit(w.near(), intent.id);
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'waiting', 'the route has no record yet');
  assert.deepEqual(w.route.calls.status, [FIRM_TRON.quote.depositAddress]);

  answer = { status: 'PENDING_DEPOSIT', updatedAt: T0.toISOString(), swapDetails: {} };
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'waiting');
  answer = { status: 'PROCESSING', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: 'a'.repeat(64) }], depositedAmount: '1000000000' } };
  const converting = await nearTopUpStatus(w.near(), intent.id);
  assert.deepEqual([converting.stage, converting.originTxIds], ['converting', ['a'.repeat(64)]]);

  answer = { status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: 'a'.repeat(64) }], destinationChainTxHashes: [{ hash: 'B'.repeat(44) }], amountOut: '997000000' } };
  const delivered = await nearTopUpStatus(w.near(), intent.id);
  assert.deepEqual([delivered.stage, delivered.destinationTxIds, delivered.deliveredOutMinor], ['delivered', ['B'.repeat(44)], '997000000']);
  assert.equal((await getFundingIntent(w.deps(), intent.id)).intent.status, 'awaiting_funds', 'the route\'s word alone does not make it arrive');

  answer = { status: 'REFUNDED', updatedAt: T0.toISOString(), swapDetails: { refundedAmount: '999495566', refundReason: 'slippage' } };
  const refunded = await nearTopUpStatus(w.near(), intent.id);
  assert.deepEqual([refunded.stage, refunded.refundedIn, refunded.refundCause], ['refunded', '999495566', 'other']);
  assert.equal((await getFundingIntent(w.deps(), intent.id)).intent.status, 'failed');

  answer = { status: 'SOMETHING_NEW' };
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).code, 'bad_answer');
});

test('money that comes after the deadline is said to be late, not that the price moved', async () => {
  let answer = null;
  const w = await world(routeModel({ status: async () => answer }));
  const asked = new Date(FIRM_TRON.quoteRequest.deadline).getTime();
  w.at(new Date(asked - 30 * 60_000));
  const intent = await w.topUp();
  await openNearDeposit(w.near(), intent.id);
  w.at(new Date(asked + 60_000));
  const closed = await nearTopUpStatus(w.near(), intent.id);
  assert.deepEqual([closed.stage, closed.refundCause], ['closed', null], 'nothing went back, so there is no reason yet');
  // The code NEAR gave its own developer for a payment after the deadline, 23 Dec 2026.
  answer = { status: 'REFUNDED', updatedAt: T0.toISOString(), swapDetails: { refundedAmount: '1000000000', refundReason: 'QUOTE_EXPIRED' } };
  const late = await nearTopUpStatus(w.near(), intent.id);
  assert.deepEqual([late.stage, late.refundCause, late.refundedIn], ['refunded', 'late', '1000000000']);
  const kept = (await store.getIntent(w.db, 'acme', intent.id)).failure;
  assert.match(kept, /time for this price ran out/);
  assert.doesNotMatch(kept, /could not convert/);
});

test('after the address closes it is not handed out again', async () => {
  const w = await world();
  const intent = await w.topUp();
  await openNearDeposit(w.near(), intent.id);
  w.at(new Date(new Date(FIRM_TRON.quote.deadline).getTime() + 1000));
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'closed');
  const again = await openNearDeposit(w.near(), intent.id);
  assert.deepEqual([again.status, again.code], [409, 'address_closed']);
});

test('an address closes at the deadline asked for, not 72 hours later when the route says it goes dead', async () => {
  const w = await world();
  const asked = new Date(FIRM_TRON.quoteRequest.deadline);
  const answered = new Date(FIRM_TRON.quote.deadline);
  assert.equal(answered.getTime() - asked.getTime(), 72 * 3600_000, 'the route answers with its own, later date');
  w.at(new Date(asked.getTime() - 30 * 60 * 1000));
  const intent = await w.topUp();
  const opened = await openNearDeposit(w.near(), intent.id);
  assert.equal(opened.deposit.deadline, asked.toISOString(), 'the time shown to the payer');
  const row = await store.getIntent(w.db, 'acme', intent.id);
  assert.equal(row.instructions.deposit.routeDeadline, answered.toISOString());
  assert.ok(row.expiresAt.getTime() > answered.getTime(), 'the top-up is still followed while a refund can come');

  w.at(new Date(asked.getTime() - 1000));
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'waiting');
  w.at(new Date(asked.getTime() + 1000));
  assert.equal((await nearTopUpStatus(w.near(), intent.id)).stage, 'closed');
  assert.equal((await openNearDeposit(w.near(), intent.id)).code, 'address_closed');
});

test('the route is off unless the server switches it on, and production needs its key', async () => {
  assert.equal(nearRouteEnabled({}), false);
  assert.equal(nearRouteFromEnv({}), null);
  assert.equal(nearRouteFromEnv({ FUNDING_NEAR_INTENTS_ENABLED: 'true', NODE_ENV: 'production', VERCEL_ENV: 'production' }), null, 'no key in production');
  const seen = [];
  const fetcher = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers, method: init.method });
    return new Response(JSON.stringify(String(url).includes('/status') ? { message: 'not found' } : DRY_TRON), { status: String(url).includes('/status') ? 404 : 201 });
  };
  const route = nearRouteFromEnv({ FUNDING_NEAR_INTENTS_ENABLED: 'true', NEAR_INTENTS_API_KEY: 'test-key' }, fetcher);
  assert.equal((await route.quote(DRY_TRON.quoteRequest)).signature, DRY_TRON.signature);
  assert.equal(await route.status('Taddress'), null, 'an address the route does not know yet');
  assert.deepEqual(seen.map((s) => [s.method, s.url]), [['POST', 'https://1click.chaindefuser.com/v0/quote'], ['GET', 'https://1click.chaindefuser.com/v0/status?depositAddress=Taddress']]);
  assert.ok(seen.every((s) => s.headers['X-API-Key'] === 'test-key'), 'the key goes to the route, in a header');

  const w = await world();
  assert.deepEqual((await fundingOptions(w.deps('acme', { nearRoute: null }))).channels.near, { enabled: false, origins: [] });
  // Robinhood Chain is offered only once a node for it is set: without one, its payer could not be read.
  assert.deepEqual((await fundingOptions(w.deps())).channels.near.origins.map((o) => o.label), ['USDT on Tron', 'USDC on Solana', 'USDT on Solana', 'TRX on Tron', 'SOL on Solana', 'USDC on Arbitrum', 'USDT on Arbitrum', 'USDG on Robinhood Chain', 'ETH on Arbitrum', 'WETH on Arbitrum', 'ARB on Arbitrum', 'GMX on Arbitrum', 'SWEAT on Arbitrum', 'ETH on Robinhood Chain', 'WETH on Robinhood Chain']);
});

test('no route address is made without a saved, proven wallet for the money to go back to', async () => {
  const w = await world();
  const q = await quoteFunding(w.deps(), w.TRON);
  const ask = (over = {}) => createFundingIntent(w.deps(), { ...w.TRON, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: DECLARATION, userId: 'u', clientKey: `k-near-saved-${(n += 1)}`, ...over });
  let n = 0;
  const set = (patch) => w.db.update(fundingSources).set(patch).where(eq(fundingSources.id, w.saved['acme:TRON'].id));
  assert.equal((await ask({ sourceId: w.saved['acme:SOLANA'].id })).code, 'source_mismatch', 'the wallet named and the wallet money goes back to are the same one');
  assert.notEqual((await ask({ sourceId: w.saved['northwind:TRON'].id })).ok, true, "another business's wallet is not this one's");
  await set({ status: 'pending' });
  assert.equal((await ask()).code, 'wallet_not_proven');
  await set({ status: 'revoked', revokedAt: T0 });
  assert.equal((await ask()).code, 'saved_wallet_required');
  assert.equal(w.route.calls.quote.filter((r) => !r.dry).length, 0, 'the route was never asked for an address');
  await set({ status: 'verified', revokedAt: null });
  const made = await ask();
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.intent.sourceId, w.saved['acme:TRON'].id, 'the top-up names the saved wallet it comes from');

  // Removed between asking for the top-up and asking for its address: no address.
  await set({ status: 'revoked', revokedAt: T0 });
  const late = await openNearDeposit(w.near(), made.intent.id);
  assert.equal(late.ok, false, JSON.stringify(late));
  assert.equal(late.code, 'saved_wallet_required');
});
