import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { decimalToMinor, resetTransakTokens, transakAdapter, transakProviderRef } from '../lib/funding/transak.ts';
import { FundingProviderUnavailable, WebhookRejected, fundingProvider } from '../lib/funding/providers.ts';

const WALLET = `0x${'ab'.repeat(32)}`;
const INTENT = 'fi_123e4567-e89b-12d3-a456-426614174000';
const NOW = new Date('2026-12-22T10:00:00Z');
const TOKEN = 'partner-access-token-for-tests';

const env = (extra = {}) => ({
  NODE_ENV: 'test',
  FUNDING_PROVIDER_TRANSAK_ENABLED: 'true',
  TRANSAK_API_KEY: 'test-key',
  TRANSAK_API_SECRET: 'test-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ...extra,
});

/** A fake Transak: records every call, answers by path. */
function fakeTransak(overrides = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ url: u, init, body: init.body ? JSON.parse(init.body) : null });
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/partners/api/v2/refresh-token') return overrides.token ?? reply(200, { data: { accessToken: TOKEN, expiresAt: Math.floor(NOW.getTime() / 1000) + 7 * 86400 } });
    if (u.pathname === '/api/v2/auth/session') return overrides.session ?? reply(200, { data: { widgetUrl: 'https://global-stg.transak.com?apiKey=test-key&sessionId=abc' } });
    if (u.pathname === '/api/v1/pricing/public/quotes') return overrides.price ?? reply(200, { response: { fiatAmount: 102.5, cryptoAmount: 100, totalFee: 2.5, quoteId: 'q_1' } });
    return reply(404, { error: { message: 'unknown path' } });
  };
  return { fetch, calls };
}

function jwt(payload, secret = TOKEN) {
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

const order = (over = {}) => ({ webhookData: { id: 'tk-order-1', status: 'COMPLETED', partnerOrderId: INTENT, network: 'sui', cryptoCurrency: 'USDC', transactionHash: '5x9DigestDigestDigestDigest', walletAddress: WALLET, ...over }, eventID: 'ORDER_COMPLETED' });

test.beforeEach(() => resetTransakTokens());

test('decimalToMinor converts without floating point drift', () => {
  assert.equal(decimalToMinor('100.123456789', 6), 100_123_456n);
  assert.equal(decimalToMinor(0.1, 6), 100_000n);
  assert.equal(decimalToMinor('12', 2), 1_200n);
  assert.equal(decimalToMinor('-1', 6), null);
  assert.equal(decimalToMinor('abc', 6), null);
});

test('Transak is off by default and refuses without credentials', () => {
  assert.throws(() => fundingProvider('transak', { NODE_ENV: 'test' }), (e) => e instanceof FundingProviderUnavailable && e.code === 'provider_disabled');
  const a = transakAdapter(env({ TRANSAK_API_KEY: '' }));
  return assert.rejects(a.createOrder({ intentId: INTENT, method: 'card', deliverMinor: 1n, walletAddress: WALLET, quoteRef: '', now: NOW }), (e) => e instanceof FundingProviderUnavailable && e.code === 'provider_not_configured');
});

test('a production server never uses Transak, even with keys, URLs and the flag on', () => {
  const prod = env({ NODE_ENV: 'production', TRANSAK_API_BASE_URL: 'https://api.example.test', TRANSAK_GATEWAY_BASE_URL: 'https://gw.example.test' });
  assert.throws(() => transakAdapter(prod), (e) => e instanceof FundingProviderUnavailable && e.code === 'provider_not_connected');
  assert.throws(() => fundingProvider('transak', prod), (e) => e.code === 'provider_not_connected');
});

test('the widget is locked to USDC on Sui and the business wallet', async () => {
  const fake = fakeTransak();
  const a = transakAdapter(env(), { fetch: fake.fetch });
  const result = await a.createOrder({ intentId: INTENT, method: 'card', deliverMinor: 100_000_000n, walletAddress: WALLET, quoteRef: 'q_1', now: NOW, userIp: '203.0.113.7' });
  assert.equal(result.providerRef, transakProviderRef(INTENT));
  assert.deepEqual(result.next, { kind: 'redirect', url: 'https://global-stg.transak.com?apiKey=test-key&sessionId=abc' });
  const session = fake.calls.find((c) => c.url.pathname === '/api/v2/auth/session');
  assert.equal(session.url.origin, 'https://api-gateway-stg.transak.com');
  assert.equal(session.init.headers['access-token'], TOKEN);
  assert.equal(session.init.headers['x-user-ip'], '203.0.113.7');
  const p = session.body.widgetParams;
  assert.equal(p.network, 'sui');
  assert.equal(p.cryptoCurrencyCode, 'USDC');
  // The window opens on the amount the business was quoted.
  assert.equal(p.defaultCryptoAmount, 100, '100_000_000 minor units of USDC is 100');
  assert.equal(p.cryptoAmount, undefined, 'cryptoAmount is a selling parameter');
  assert.equal(p.walletAddress, WALLET);
  assert.equal(p.disableWalletAddressForm, true);
  assert.equal(p.partnerOrderId, INTENT);
  assert.equal(p.productsAvailed, 'BUY');
  assert.equal(p.referrerDomain, 'app.example.test');
  assert.equal(p.redirectURL, `https://app.example.test/dashboard/wallet?topup=${INTENT}`);
  // The API secret goes only to the token endpoint, never into the widget call.
  assert.ok(!JSON.stringify(session).includes('test-secret'));
});

test('a widget link for another site is refused', async () => {
  const fake = fakeTransak({ session: new Response(JSON.stringify({ data: { widgetUrl: 'https://evil.example/?x' } }), { status: 200 }) });
  const a = transakAdapter(env(), { fetch: fake.fetch });
  await assert.rejects(a.createOrder({ intentId: INTENT, method: 'card', deliverMinor: 1n, walletAddress: WALLET, quoteRef: '', now: NOW }), /unexpected site/);
});

test('the access token is fetched once and reused', async () => {
  const fake = fakeTransak();
  const a = transakAdapter(env(), { fetch: fake.fetch });
  for (let i = 0; i < 3; i += 1) await a.createOrder({ intentId: INTENT, method: 'bank', deliverMinor: 1n, walletAddress: WALLET, quoteRef: '', now: NOW });
  assert.equal(fake.calls.filter((c) => c.url.pathname === '/partners/api/v2/refresh-token').length, 1);
});

test('the quote reads Transak prices as minor units, fee on its own line', async () => {
  const fake = fakeTransak();
  const a = transakAdapter(env(), { fetch: fake.fetch });
  const q = await a.quote({ method: 'card', deliverMinor: 100_000_000n, walletAddress: WALLET, now: NOW });
  assert.equal(q.deliverMinor, 100_000_000n);
  assert.equal(q.payUsdCents, 10_250n);
  assert.deepEqual(q.lines.map((l) => [l.payee, l.amountMinor]), [['provider', 2_500_000n]]);
  // Staging: a test quote.
  assert.equal(q.sandbox, true);
  const price = fake.calls[0];
  assert.equal(price.url.searchParams.get('network'), 'sui');
  assert.equal(price.url.searchParams.get('cryptoCurrency'), 'USDC');
  assert.equal(price.url.searchParams.get('cryptoAmount'), '100.000000');
});

test('a signed COMPLETED webhook becomes a delivery naming the Sui transaction', async () => {
  const fake = fakeTransak();
  const a = transakAdapter(env(), { fetch: fake.fetch });
  const event = await a.verifyWebhook({ rawBody: JSON.stringify({ data: jwt(order()) }), signature: null, now: NOW });
  assert.equal(event.status, 'delivered');
  assert.equal(event.intentId, INTENT);
  assert.equal(event.providerRef, transakProviderRef(INTENT));
  assert.equal(event.suiDigest, '5x9DigestDigestDigestDigest');
  assert.equal(event.eventId, 'tk-order-1:COMPLETED');
});

test('other statuses map to pending or failed, without a digest', async () => {
  const a = transakAdapter(env(), { fetch: fakeTransak().fetch });
  const statusOf = async (status) => (await a.verifyWebhook({ rawBody: JSON.stringify({ data: jwt(order({ status })) }), signature: null, now: NOW }));
  assert.equal((await statusOf('PROCESSING')).status, 'pending');
  assert.equal((await statusOf('AWAITING_PAYMENT_FROM_USER')).status, 'pending');
  for (const s of ['FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED']) {
    const e = await statusOf(s);
    assert.equal(e.status, 'failed');
    assert.equal(e.suiDigest, undefined);
  }
});

test('webhooks with a wrong signature, wrong asset or foreign order are refused', async () => {
  const a = transakAdapter(env(), { fetch: fakeTransak().fetch });
  const send = (data) => a.verifyWebhook({ rawBody: JSON.stringify({ data }), signature: null, now: NOW });
  await assert.rejects(send(jwt(order(), 'someone-else')), (e) => e instanceof WebhookRejected && e.code === 'bad_signature');
  await assert.rejects(send(jwt(order({ network: 'ethereum' }))), (e) => e.code === 'wrong_asset');
  await assert.rejects(send(jwt(order({ cryptoCurrency: 'USDT' }))), (e) => e.code === 'wrong_asset');
  await assert.rejects(send(jwt(order({ partnerOrderId: 'not-ours' }))), (e) => e.code === 'bad_body');
  await assert.rejects(a.verifyWebhook({ rawBody: 'not json', signature: null, now: NOW }), (e) => e.code === 'bad_body');
  const none = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
  await assert.rejects(send(`${none}.${Buffer.from(JSON.stringify(order())).toString('base64url')}.`), (e) => e instanceof WebhookRejected);
});
