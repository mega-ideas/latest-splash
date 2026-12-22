/**
 * The confidential check (lib/server/confidential-check.ts), a developer tool.
 *
 * NEAR is a fake fetch that answers in the documented shapes and signs its
 * quotes with a key made here. Passkeys are P-256 keys made in the test,
 * signing the way an authenticator does, and thrown away. Nothing reaches a
 * network and no money moves.
 */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { toBase58 } from '@mysten/sui/utils';

import { resultMarkdown, STEP_ORDER, unitsText } from '../lib/confidential-check/result.ts';
import { confidentialQuoteRequest, isConfidentialMovePayload } from '../lib/funding/confidential-move.ts';
import { intentsAccountOfP256, webauthnChallenge } from '../lib/funding/intents-account.ts';
import { buildOneClickQuoteRequest, ONE_CLICK_ASSETS } from '../lib/funding/near-intents.ts';
import { oneClickSignedText } from '../lib/funding/near-intents-signature.ts';
import { isHiddenDevPage } from '../lib/security/dev-pages.ts';
import { allowedEmails, amountWithinCap, checkAllowed, practiceOutcome, confidentialCheckGet, confidentialCheckPost, newMemory, pageAllowed } from '../lib/server/confidential-check.ts';

const API_KEY = 'partner-key-must-never-leak-1234567890';
const ACCESS = 'user-access-token-must-never-leak-abcdef';
const REFRESH = 'user-refresh-token-must-never-leak-ghijkl';
const NOW = new Date('2026-12-23T10:00:00.000Z');
const USDT = ONE_CLICK_ASSETS.BSC_USDT.assetId;
const USDC = ONE_CLICK_ASSETS.SUI_USDC.assetId;
const BNB = `0x${'11'.repeat(20)}`;
const SUI = `0x${'22'.repeat(32)}`;
const DEPOSIT_BNB = `0x${'33'.repeat(20)}`;
const DEPOSIT_FAR = 'a'.repeat(64);
const TREASURY = '51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe';
const TX_BNB = `0x${'44'.repeat(32)}`;
const TX_SUI = '8BphmDYiRVMuPzcz7yw8tkVDkgh6ShhqodHvpinPCzfS';
const EMPTY = 'Insufficient balance for transfer';
const sha = (b) => createHash('sha256').update(b).digest();

const routeKey = generateKeyPairSync('ed25519');
const SIGNING_KEY = `ed25519:${toBase58(Buffer.from(routeKey.publicKey.export({ format: 'jwk' }).x, 'base64url'))}`;
const signQuote = (body) => ({ ...body, signature: `ed25519:${toBase58(sign(null, Buffer.from(oneClickSignedText(body)), routeKey.privateKey))}` });

function passkey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  const assertion = (payload) => {
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: webauthnChallenge(payload), origin: 'http://localhost:3000', crossOrigin: false }));
    const authData = Buffer.concat([sha('localhost'), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign('sha256', Buffer.concat([authData, sha(client)]), { key: privateKey, dsaEncoding: 'der' });
    return { clientDataJSON: client.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') };
  };
  return { raw, accountId: intentsAccountOfP256(raw), assertion };
}

const TOKENS = [
  { assetId: USDT, decimals: 18, blockchain: 'bsc', symbol: 'USDT', contractAddress: ONE_CLICK_ASSETS.BSC_USDT.contract },
  { assetId: ONE_CLICK_ASSETS.BSC_USDC.assetId, decimals: 18, blockchain: 'bsc', symbol: 'USDC', contractAddress: ONE_CLICK_ASSETS.BSC_USDC.contract },
  { assetId: USDC, decimals: 6, blockchain: 'sui', symbol: 'USDC', contractAddress: '0xdba3::usdc::USDC' },
];

/**
 * A fake NEAR. `on[path]` may answer instead: it gets the request and the
 * normal answer, and returns [status, body] or null for the normal one.
 */
function fakeNear(accountId, on = {}) {
  const calls = [];
  const state = { balance: 0n, quotes: new Map(), status: 'SUCCESS' };
  const answer = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const usual = (path, u, body) => {
    if (u.hostname === 'rpc.test') return [200, { result: { result: [...Buffer.from(JSON.stringify('252812b3'))] } }];
    if (path === '/v0/tokens') return [200, TOKENS];
    if (path === '/v0/auth/authenticate') return [200, { accessToken: ACCESS, refreshToken: REFRESH, expiresIn: 900, refreshExpiresIn: 604800 }];
    if (path === '/v0/account/balances') return [200, { balances: state.balance > 0n ? [{ tokenId: USDC, available: state.balance.toString(), source: 'private' }] : [] }];
    if (path === '/v0/quote') {
      const units = BigInt(body.amount);
      const out = body.originAsset === body.destinationAsset ? units - 10_000n : body.originAsset === USDT ? units / 10n ** 12n - 20_000n : units * 10n ** 12n - 10n ** 16n;
      const deposit = body.depositType === 'ORIGIN_CHAIN' ? DEPOSIT_BNB : DEPOSIT_FAR;
      const made = signQuote({
        correlationId: 'c-1', timestamp: NOW.toISOString(), quoteRequest: body,
        quote: { amountIn: body.amount, amountOut: (out > 0n ? out : 1n).toString(), minAmountOut: '1', timeEstimate: 30, ...(body.dry ? {} : { depositAddress: deposit, deadline: new Date(new Date(body.deadline).getTime() + 72 * 3600_000).toISOString() }) },
      });
      if (!body.dry) state.quotes.set(deposit, made);
      return [200, made];
    }
    if (path === '/v0/generate-intent') {
      const q = state.quotes.get(body.depositAddress);
      return [200, { intent: { standard: 'webauthn', payload: movePayload({ accountId, amount: q.quoteRequest.amount }) }, correlationId: 'c-2' }];
    }
    if (path === '/v0/submit-intent') return state.balance === 0n ? [400, { message: EMPTY }] : [200, { intentHash: 'hash-1', correlationId: 'c-3' }];
    if (path === '/v0/status') {
      const q = state.quotes.get(u.searchParams.get('depositAddress'));
      if (!q) return [404, { message: 'Deposit address not found' }];
      const r = q.quoteRequest;
      if (state.status === 'SUCCESS' && !q.done) {
        q.done = true;
        state.balance += r.recipientType === 'CONFIDENTIAL_INTENTS' ? BigInt(q.quote.amountOut) : -BigInt(r.amount);
      }
      const done = state.status === 'SUCCESS';
      return [200, {
        correlationId: 'c-4', quoteResponse: q, status: state.status, updatedAt: NOW.toISOString(),
        swapDetails: { intentHashes: [], nearTxHashes: [], originChainTxHashes: done && r.depositType === 'ORIGIN_CHAIN' ? [{ hash: TX_BNB }] : [], destinationChainTxHashes: done && r.recipientType === 'DESTINATION_CHAIN' ? [{ hash: r.destinationAsset === USDT ? TX_BNB : TX_SUI }] : [], ...(done ? { amountOut: q.quote.amountOut } : {}) },
      }];
    }
    return [404, { message: 'unknown' }];
  };
  const fetcher = async (url, init = {}) => {
    const u = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const path = u.hostname === 'rpc.test' ? 'rpc' : u.pathname;
    calls.push({ path, url: String(url), headers: init.headers ?? {}, body });
    const normal = () => usual(path, u, body);
    const [status, value] = on[path]?.({ body, normal, state, headers: init.headers ?? {} }) ?? normal();
    return answer(status, value);
  };
  return { fetcher, calls, state };
}

function movePayload({ accountId, amount, ...change }) {
  return JSON.stringify({
    verifying_contract: change.contract ?? 'intents.far', signer_id: change.signer ?? accountId,
    deadline: (change.deadline ?? new Date(NOW.getTime() + 5 * 60_000)).toISOString(), nonce: Buffer.alloc(32, 7).toString('base64'),
    intents: change.intents ?? [{ intent: 'transfer', receiver_id: change.receiver ?? DEPOSIT_FAR, tokens: { [change.token ?? `imt:${TREASURY}:${USDC}`]: amount } }],
  });
}

function setup({ env = {}, email = 'dev@example.com', on } = {}) {
  const pk = passkey();
  const near = fakeNear(pk.accountId, on);
  const clock = { now: NOW };
  let userReads = 0;
  const deps = {
    env: { NODE_ENV: 'development', CONFIDENTIAL_CHECK_ALLOWED_EMAILS: 'dev@example.com', NEAR_INTENTS_API_KEY: API_KEY, ...env },
    fetcher: near.fetcher,
    now: () => clock.now,
    random: (n) => randomBytes(n),
    rpcUrl: 'https://rpc.test/',
    user: async () => { userReads += 1; return email ? { email, userId: 'u-1' } : null; },
    passkey: async () => ({ publicKey: pk.raw, rpId: 'localhost' }),
    memory: newMemory(),
    signingKey: SIGNING_KEY,
  };
  const texts = [];
  const post = async (body) => {
    const res = await confidentialCheckPost(new Request('http://localhost:3000/api/dev/confidential-check', { method: 'POST', body: JSON.stringify(body) }), deps);
    const text = await res.text();
    texts.push(text);
    return { status: res.status, ...JSON.parse(text) };
  };
  const confirmOf = (r) => ({ amount: r.run.confirm.amount, asset: r.run.confirm.asset, recipient: r.run.confirm.recipient });
  const signed = (step, r) => post({ action: 'signed', step, confirm: confirmOf(r), assertion: pk.assertion(r.sign.payload) });
  const start = (more = {}) => post({ action: 'start', bnbAddress: BNB, suiAddress: SUI, amountIn: '5000000000000000000', ...more });
  const signIn = async () => signed('sign-in', await post({ action: 'sign-in' }));
  const begin = (step) => post({ action: 'begin', step });
  const at = {
    S2: async () => { await start(); await signIn(); await begin('S1'); return begin('S2'); },
    // The practice, with the usual answer: refused for the balance.
    P2: async () => { await at.S2(); await begin('P1'); const q = await post({ action: 'confirm', step: 'P2', confirm: confirmOf(await begin('P2')) }); return q.sign ? signed('P2', q) : q; },
    R2: async () => { await at.P2(); const d = await begin('R2'); await post({ action: 'confirm', step: 'R2', confirm: confirmOf(d) }); return post({ action: 'status', step: 'R2' }); },
    R3: async () => { await at.R2(); return signed('R3', await begin('R3')); },
  };
  return { pk, near, deps, clock, texts, post, confirmOf, signed, start, signIn, begin, at, get userReads() { return userReads; }, quotes: () => near.calls.filter((c) => c.path === '/v0/quote'), real: () => near.calls.filter((c) => c.path === '/v0/quote' && c.body.dry !== true) };
}

const statuses = (run) => STEP_ORDER.map((s) => run.steps[s].status);

// ─── Who may use it ─────────────────────────────────────────────────────────

test('production answers 404 to the page, GET and POST, before the person is read or NEAR is called', async () => {
  const t = setup({ env: { NODE_ENV: 'production' } });
  assert.equal((await confidentialCheckGet(t.deps)).status, 404);
  assert.equal((await t.start()).status, 404);
  let read = 0;
  assert.equal(await pageAllowed(t.deps.env, async () => { read += 1; return 'dev@example.com'; }), false);
  assert.equal(t.userReads + read + t.near.calls.length, 0);
  assert.equal(checkAllowed(t.deps.env, 'dev@example.com'), false);
  // The page asks exactly this, and is not found otherwise.
  const page = readFileSync(new URL('../app/dev/confidential-check/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /if \(!\(await pageAllowed\(process\.env,[\s\S]*?\)\)\) notFound\(\);\s+return <ConfidentialCheck \/>;/);
});

test('in production the page answers a real 404 before anything is rendered', () => {
  for (const path of ['/dev', '/dev/confidential-check', '/dev/anything/else', '/DEV/confidential-check']) {
    assert.equal(isHiddenDevPage({ NODE_ENV: 'production' }, path), true, path);
    assert.equal(isHiddenDevPage({ NODE_ENV: 'development' }, path), false, path);
  }
  for (const path of ['/', '/developers', '/dashboard', '/dashboard/dev']) assert.equal(isHiddenDevPage({ NODE_ENV: 'production' }, path), false, path);
  // The proxy cannot be loaded outside Next, so its use of the rule is read.
  const proxy = readFileSync(new URL('../proxy.ts', import.meta.url), 'utf8');
  const [before, after] = proxy.split('if (isHiddenDevPage(process.env, pathname)) {');
  assert.match(after ?? '', /^\s+return new NextResponse\('Not found', \{ status: 404/);
  assert.doesNotMatch(before, /NextResponse\.(next|rewrite)\(/, 'nothing is let through before it');
});

test('someone not on the list, and a signed-out visitor, are refused', async () => {
  for (const email of ['someone@example.com', null]) {
    const t = setup({ email });
    assert.equal((await confidentialCheckGet(t.deps)).status, 404);
    assert.equal((await t.start()).status, 404);
    assert.equal(await pageAllowed(t.deps.env, async () => email), false);
    assert.equal(t.near.calls.length, 0);
  }
  assert.equal(await pageAllowed({ NODE_ENV: 'development', CONFIDENTIAL_CHECK_ALLOWED_EMAILS: ' Dev@Example.com , b@example.com' }, async () => 'dev@example.com'), true);
  assert.equal(checkAllowed({ NODE_ENV: 'development', CONFIDENTIAL_CHECK_ALLOWED_EMAILS: 'dev@example.com' }, 'dev@example.co'), false);
});

test('an empty or missing list refuses everyone', async () => {
  for (const list of ['', '   ', ',, ,', undefined]) {
    const env = { NODE_ENV: 'development', ...(list === undefined ? {} : { CONFIDENTIAL_CHECK_ALLOWED_EMAILS: list }) };
    assert.deepEqual(allowedEmails(env), []);
    for (const email of ['dev@example.com', '', null]) assert.equal(checkAllowed(env, email), false);
  }
  const t = setup({ env: { CONFIDENTIAL_CHECK_ALLOWED_EMAILS: '' } });
  assert.equal((await t.start()).status, 404);
});

// ─── The requests ───────────────────────────────────────────────────────────

test('S1 and S2 send the dry quotes the task names, with the key and the session', async () => {
  const t = setup();
  const r = await t.at.S2();
  assert.deepEqual(statuses(r.run).slice(0, 3), ['passed', 'passed', 'passed'], JSON.stringify(r.run.steps));
  const [q1, q2] = t.quotes();
  const deadline = new Date(NOW.getTime() + 30 * 60_000).toISOString();
  assert.deepEqual(q1.body, { dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, amount: '5000000000000000000', deadline, originAsset: USDT, depositType: 'ORIGIN_CHAIN', destinationAsset: USDC, refundTo: BNB, refundType: 'ORIGIN_CHAIN', recipient: t.pk.accountId, recipientType: 'CONFIDENTIAL_INTENTS' });
  assert.deepEqual(q2.body, { dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, amount: '2000000', deadline: new Date(NOW.getTime() + 20 * 60_000).toISOString(), originAsset: USDC, depositType: 'CONFIDENTIAL_INTENTS', destinationAsset: USDT, refundTo: t.pk.accountId, refundType: 'CONFIDENTIAL_INTENTS', recipient: BNB, recipientType: 'DESTINATION_CHAIN' });
  for (const q of [q1, q2]) assert.deepEqual([q.url, q.headers['X-API-Key'], q.headers.Authorization], ['https://1click.chaindefuser.com/v0/quote', API_KEY, `Bearer ${ACCESS}`]);
  assert.ok(t.near.calls.findIndex((c) => c.path === '/v0/tokens') < t.near.calls.indexOf(q1), 'the token list is read first');
});

test('the field names are the ones the funding quote builder uses', () => {
  const funding = buildOneClickQuoteRequest({ dry: true, origin: 'BSC_USDT', amountIn: 1n, recipient: SUI, refundTo: BNB, slippageBps: 100, deadline: new Date(NOW.getTime() + 60_000), now: NOW });
  const accountId = `0x${'55'.repeat(20)}`;
  for (const lane of [{ lane: 'in', accountId, bnbAddress: BNB }, { lane: 'out_bnb', accountId, bnbAddress: BNB }, { lane: 'out_sui', accountId, suiAddress: SUI }]) {
    const mine = confidentialQuoteRequest({ ...lane, dry: true, amount: 1n, slippageBps: 100, deadline: new Date(NOW.getTime() + 60_000) });
    assert.deepEqual(Object.keys(mine).sort(), Object.keys(funding).sort());
  }
});

test('S1 stops when an asset id is missing or marked deprecated, and asks for no quote', async () => {
  for (const tokens of [TOKENS.filter((x) => x.assetId !== USDC), TOKENS.map((x) => (x.assetId === USDC ? { ...x, symbol: 'USDC(DEPRECATED)' } : x)), TOKENS.map((x) => (x.assetId === USDT ? { ...x, symbol: 'USDT(DEPRECATED)' } : x))]) {
    const t = setup({ on: { '/v0/tokens': () => [200, tokens] } });
    await t.start();
    await t.signIn();
    const r = await t.begin('S1');
    assert.equal(r.run.stoppedAt, 'S1');
    assert.equal(t.quotes().length, 0);
  }
});

test('a Confidential quote is not sent without the key or a session, and that fails no step', async () => {
  const t = setup();
  await t.start();
  const r = await t.begin('S1');
  assert.deepEqual([r.code, r.run.stoppedAt, r.run.steps.S1.status], ['sign_in_first', null, 'not_run']);
  const bare = setup({ env: { NEAR_INTENTS_API_KEY: ' ' } });
  await bare.start();
  await bare.signIn();
  assert.equal((await bare.begin('S1')).code, 'no_partner_key');
  assert.equal(t.quotes().length + bare.quotes().length, 0);
  // A session ends with NEAR's 15 minutes.
  await t.signIn();
  t.clock.now = new Date(NOW.getTime() + 15 * 60_000);
  assert.equal((await t.begin('S1')).code, 'sign_in_first');
});

// ─── The cap ────────────────────────────────────────────────────────────────

test('more than 5 USDT or 5 USDC is refused before any request, and so is anything but whole units', async () => {
  const t = setup();
  for (const more of [{ amountIn: '5000000000000000001' }, { amountOut: '5000001' }]) assert.equal((await t.start(more)).code, 'over_cap');
  for (const more of [{ amountIn: '5.0' }, { amountIn: '0' }, { amountIn: '-1' }, { amountIn: 5 }, { amountOut: '2e6' }, { amountOut: '' }]) assert.equal((await t.start(more)).code, 'bad_amount');
  assert.equal(t.near.calls.length, 0);
  assert.equal(amountWithinCap('5000000000000000000', 'USDT'), 5n * 10n ** 18n);
  assert.throws(() => amountWithinCap('5000001', 'USDC'), /at most 5 USDC/);
});

test('an amount raised in memory after the start is still refused before a request', async () => {
  const t = setup();
  await t.start();
  await t.signIn();
  [...t.deps.memory.runs.values()][0].view.amountIn = '6000000000000000000';
  assert.equal((await t.begin('S1')).code, 'over_cap');
  assert.equal(t.quotes().length, 0);
});

test('R5 never sends more than the cap in one go', async () => {
  const t = setup();
  await t.at.R3();
  t.near.state.balance = 9_000_000n;
  [...t.deps.memory.runs.values()][0].view.steps.R4.status = 'passed';
  const r = await t.begin('R5');
  assert.equal(r.run.confirm.amount, '5000000');
});

// ─── Confirming ─────────────────────────────────────────────────────────────

test('a real quote needs the confirm click for exactly this amount, coin and recipient; until then every quote is dry', async () => {
  const t = setup();
  await t.at.P2();
  const real = t.real().length;
  assert.equal((await t.post({ action: 'confirm', step: 'R2', confirm: {} })).code, 'nothing_pending');
  const d = await t.begin('R2');
  assert.equal(d.run.steps.R2.status, 'needs_confirm');
  assert.equal(d.run.deposit, null);
  const right = t.confirmOf(d);
  assert.deepEqual(right, { amount: '5000000000000000000', asset: USDT, recipient: t.pk.accountId });
  for (const confirm of [undefined, true, {}, { ...right, amount: '1' }, { ...right, asset: USDC }, { ...right, recipient: BNB }]) assert.equal((await t.post({ action: 'confirm', step: 'R2', confirm })).code, 'not_confirmed');
  assert.equal(t.real().length, real);
  const r = await t.post({ action: 'confirm', step: 'R2', confirm: right });
  assert.equal(t.real().length, real + 1);
  assert.equal(r.run.deposit.address, DEPOSIT_BNB);
  // Our own 30 minutes, not the 72 hours later NEAR answers with.
  assert.equal(r.run.deposit.sendBefore, new Date(NOW.getTime() + 30 * 60_000).toISOString());
  // One click, one quote.
  assert.equal((await t.post({ action: 'confirm', step: 'R2', confirm: right })).code, 'waiting');
  assert.equal(t.real().length, real + 1);
});

test('the passkey signs R4 only after its own confirm, and the signed message goes out once', async () => {
  const t = setup();
  await t.at.R3();
  const d = await t.begin('R4');
  assert.equal(d.sign, null, 'nothing to sign before the real quote');
  const q = await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(d) });
  assert.equal(JSON.parse(q.sign.payload).verifying_contract, 'intents.far');
  const assertion = t.pk.assertion(q.sign.payload);
  assert.equal((await t.post({ action: 'signed', step: 'R4', assertion })).code, 'not_confirmed');
  const other = passkey().assertion(q.sign.payload);
  assert.equal((await t.post({ action: 'signed', step: 'R4', confirm: t.confirmOf(q), assertion: other })).code, 'bad_assertion');
  const submits = () => t.near.calls.filter((c) => c.path === '/v0/submit-intent').length;
  assert.equal(submits(), 1, 'only the practice');
  const s = await t.signed('R4', q);
  assert.equal(s.run.steps.R4.status, 'waiting');
  const sent = t.near.calls.findLast((c) => c.path === '/v0/submit-intent').body;
  assert.equal(sent.type, 'swap_transfer');
  assert.deepEqual([sent.signedData.standard, sent.signedData.payload, sent.signedData.signature.slice(0, 5)], ['webauthn', q.sign.payload, 'p256:']);
  assert.deepEqual(t.near.calls.find((c) => c.path === '/v0/generate-intent').body, { type: 'swap_transfer', standard: 'webauthn', signerId: t.pk.accountId, depositAddress: DEPOSIT_FAR });
  await t.signed('R4', q);
  assert.equal(submits(), 2);
});

// ─── The whole run ──────────────────────────────────────────────────────────

test('S1 to R5 pass end to end, and the result file carries the answers and no full account', async () => {
  const t = setup();
  let r = await t.at.R2();
  assert.equal(r.run.steps.R2.status, 'passed');
  assert.equal(r.run.steps.R2.txs[0].url, `https://bscscan.com/tx/${TX_BNB}`);
  r = await t.signed('R3', await t.begin('R3'));
  assert.equal(r.run.steps.R3.status, 'passed', JSON.stringify(r.run.steps.R3));
  assert.equal(r.run.privateBalance, '4980000');
  for (const step of ['R4', 'R5']) {
    const q = await t.post({ action: 'confirm', step, confirm: t.confirmOf(await t.begin(step)) });
    await t.signed(step, q);
    r = await t.post({ action: 'status', step });
  }
  assert.deepEqual(statuses(r.run), Array(9).fill('passed'), JSON.stringify(r.run.steps));
  assert.equal(r.run.privateBalance, '0');
  assert.deepEqual(t.real().map((c) => [c.body.amount, c.body.recipient]), [['2000000', BNB], ['5000000000000000000', t.pk.accountId], ['2000000', BNB], ['2980000', SUI]]);
  assert.equal(r.run.steps.R4.txs[0].url, `https://bscscan.com/tx/${TX_BNB}`);
  assert.equal(r.run.steps.R5.txs[0].hash, TX_SUI);
  const m = await t.post({ action: 'minimum' });
  assert.equal(m.run.minimums.length, 2);

  const text = resultMarkdown(m.run, { R4: true, R5: false, BACK: false });
  for (const whole of [t.pk.accountId, BNB, SUI, API_KEY, ACCESS, REFRESH, 'dev@example.com']) assert.ok(!text.includes(whole), whole);
  for (const has of ['| R4 |', 'U1.', 'U2.', 'U3.', 'U4.', TX_BNB, TX_SUI, 'No step failed.', 'R4 checked on the explorer by eye: yes', 'R5 checked on the explorer by eye: no', '0.02 USDT was quoted']) assert.ok(text.includes(has), has);
});

test('R4 does not pass on SUCCESS alone: it waits for the BNB Chain transaction', async () => {
  const t = setup();
  await t.at.R3();
  const q = await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(await t.begin('R4')) });
  await t.signed('R4', q);
  const real = t.near.fetcher;
  t.deps.fetcher = async (url, init) => {
    const res = await real(url, init);
    if (!String(url).includes('/v0/status')) return res;
    const b = await res.json();
    return Response.json({ ...b, swapDetails: { ...b.swapDetails, destinationChainTxHashes: [] } });
  };
  assert.equal((await t.post({ action: 'status', step: 'R4' })).run.steps.R4.status, 'waiting');
  t.deps.fetcher = real;
  assert.equal((await t.post({ action: 'status', step: 'R4' })).run.steps.R4.status, 'passed');
});

// ─── The practice, before any money ─────────────────────────────────────────

test('the default is 3 USDT in and 2 USDC out, under the same 5 USDT cap', async () => {
  const t = setup();
  const r = await t.start({ amountIn: undefined });
  assert.deepEqual([r.run.amountIn, r.run.amountOut], ['3000000000000000000', '2000000']);
  assert.deepEqual((await (await confidentialCheckGet(t.deps)).json()).defaults, { amountIn: '3000000000000000000', amountOut: '2000000' });
});

test('P1 reads the empty balance and P2 submits a signed payout from it: a refusal for the balance opens R2', async () => {
  const t = setup();
  await t.at.S2();
  assert.equal((await t.begin('R2')).code, 'out_of_order');
  const p1 = await t.begin('P1');
  assert.deepEqual([p1.run.steps.P1.status, p1.run.privateBalance], ['passed', '0']);
  const d = await t.begin('P2');
  assert.deepEqual([d.sign, t.real().length], [null, 0], 'still dry before the click');
  const q = await t.post({ action: 'confirm', step: 'P2', confirm: t.confirmOf(d) });
  assert.match(q.run.confirm.heading, /^Practice/);
  const r = await t.signed('P2', q);
  assert.deepEqual([r.run.steps.P2.status, r.run.practice, r.run.steps.P2.nearError, r.run.stoppedAt], ['passed', 'balance', `HTTP 400: ${EMPTY}`, null]);
  assert.equal(t.near.calls.filter((c) => c.path === '/v0/submit-intent').length, 1);
  assert.equal((await t.begin('R2')).run.steps.R2.status, 'needs_confirm');
  const text = resultMarkdown(r.run, { R4: false, R5: false, BACK: false });
  assert.ok(text.includes(EMPTY) && text.includes('Only R4 proves it'));
});

test('a refusal for the signature in P2 stops the run before any deposit address exists', async () => {
  const t = setup({ on: { '/v0/submit-intent': () => [400, { message: 'Invalid signature: webauthn standard is not supported' }] } });
  const r = await t.at.P2();
  assert.deepEqual([r.run.stoppedAt, r.run.practice, r.run.steps.P2.nearError], ['P2', 'signature', 'HTTP 400: Invalid signature: webauthn standard is not supported']);
  assert.equal((await t.begin('R2')).code, 'stopped');
  assert.deepEqual([r.run.deposit, t.real().filter((c) => c.body.depositType === 'ORIGIN_CHAIN').length], [null, 0]);
});

test('NEAR taking the practice message shows the signature is taken', async () => {
  const t = setup({ on: { '/v0/submit-intent': () => [200, { intentHash: 'h', correlationId: 'c' }] } });
  const r = await t.at.P2();
  assert.deepEqual([r.run.steps.P2.status, r.run.practice], ['passed', 'accepted']);
});

test('an unclear P2 waits for a click, and is never written down as a pass', async () => {
  const refuse = { message: 'Balance is too low' };
  const cases = {
    'other words': { '/v0/submit-intent': () => [400, { message: 'Bad request' }] },
    'both words': { '/v0/submit-intent': () => [400, { message: 'signature or balance invalid' }] },
    'no answer': { '/v0/submit-intent': () => [502, { message: 'balance service down' }] },
    'not signed in': { '/v0/submit-intent': () => [401, { message: 'Invalid signature on token' }] },
    'taken without a hash': { '/v0/submit-intent': () => [200, {}] },
    'refused at the real quote': { '/v0/quote': ({ body, normal }) => (body.dry || body.depositType === 'ORIGIN_CHAIN' ? normal() : [400, refuse]) },
    'refused before the message': { '/v0/generate-intent': () => [400, refuse] },
  };
  for (const [name, on] of Object.entries(cases)) {
    const t = setup({ on });
    const r = await t.at.P2();
    assert.deepEqual([r.run.steps.P2.status, r.run.practice, r.run.confirm?.action, r.sign, r.run.stoppedAt], ['needs_confirm', 'unclear', 'accept', null, null], name);
    assert.ok(r.run.steps.P2.nearError.startsWith('HTTP '), name);
    assert.equal((await t.begin('R2')).code, 'out_of_order', name);
    assert.equal((await t.post({ action: 'confirm', step: 'P2', confirm: { amount: '1' } })).code, 'not_confirmed', name);
    const on2 = await t.post({ action: 'confirm', step: 'P2', confirm: t.confirmOf(r) });
    assert.equal(on2.run.steps.P2.status, 'noted', name);
    assert.ok(resultMarkdown(on2.run, { R4: false, R5: false, BACK: false }).includes('| no answer |'), name);
    assert.equal((await t.begin('R2')).run.steps.R2.status, 'needs_confirm', name);
  }
  assert.deepEqual(['insufficient funds', 'not enough tokens', 'invalid signature', 'unknown standard', 'verifying_contract mismatch'].map(practiceOutcome), ['balance', 'balance', 'signature', 'signature', 'unclear']);
});

// ─── Sending it back ────────────────────────────────────────────────────────

test('after R4 fails, the money can be sent back to the Sui address, with the same confirms and checks', async () => {
  let refuse = true;
  const t = setup({ on: { '/v0/submit-intent': ({ normal, state }) => (state.balance > 0n && refuse ? [400, { message: 'Route is closed' }] : normal()) } });
  await t.at.R3();
  const stopped = await t.signed('R4', await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(await t.begin('R4')) }));
  assert.equal(stopped.run.stoppedAt, 'R4');
  assert.equal((await t.begin('R5')).code, 'stopped');

  // It can fail too, and be tried again by hand.
  const back = async () => {
    const d = await t.begin('BACK');
    assert.deepEqual(t.confirmOf(d), { amount: '4980000', asset: USDC, recipient: SUI });
    assert.equal((await t.post({ action: 'confirm', step: 'BACK', confirm: { ...t.confirmOf(d), recipient: BNB } })).code, 'not_confirmed');
    return t.signed('BACK', await t.post({ action: 'confirm', step: 'BACK', confirm: t.confirmOf(d) }));
  };
  assert.deepEqual([(await back()).run.steps.BACK.status], ['failed']);
  refuse = false;
  // The session may have ended by now: signing in again is open after a stop.
  t.clock.now = new Date(NOW.getTime() + 60 * 60_000);
  assert.equal((await t.begin('BACK')).code, 'sign_in_first');
  t.clock.now = NOW;
  await t.signIn();
  assert.equal((await back()).run.steps.BACK.status, 'waiting');
  assert.equal((await t.begin('BACK')).code, 'waiting');
  const r = await t.post({ action: 'status', step: 'BACK' });
  assert.deepEqual([r.run.steps.BACK.status, r.run.stoppedAt, r.run.privateBalance, r.run.steps.BACK.txs[0].hash], ['passed', 'R4', '0', TX_SUI]);
  assert.equal(t.real().at(-1).body.recipient, SUI);
  assert.ok(resultMarkdown(r.run, { R4: false, R5: false, BACK: true }).includes('BACK checked on the explorer by eye: yes'));
});

test('sending back works from a new run too, asks for nothing when the balance is empty, keeps the cap, and waits for a step in flight', async () => {
  const t = setup();
  await t.start();
  await t.signIn();
  assert.equal((await t.begin('BACK')).code, 'nothing_there');
  assert.equal(t.quotes().length, 0);
  t.near.state.balance = 9_000_000n;
  const d = await t.begin('BACK');
  assert.equal(d.run.confirm.amount, '5000000');
  await t.signed('BACK', await t.post({ action: 'confirm', step: 'BACK', confirm: t.confirmOf(d) }));
  const part = await t.post({ action: 'status', step: 'BACK' });
  assert.deepEqual([part.run.steps.BACK.status, part.run.privateBalance, part.run.stoppedAt], ['not_run', '4000000', 'BACK']);
  assert.equal((await t.begin('BACK')).run.confirm.amount, '4000000');

  const busy = setup();
  await busy.at.P2();
  await busy.post({ action: 'confirm', step: 'R2', confirm: busy.confirmOf(await busy.begin('R2')) });
  assert.equal((await busy.begin('BACK')).code, 'waiting');
});

// ─── Stopping ───────────────────────────────────────────────────────────────

test('the run stops at the first failure, keeps NEAR\'s exact words, and sends nothing after it', async () => {
  const words = 'Quote amount is too low: minimum is 7 USDC';
  const t = setup({ on: { '/v0/quote': ({ body, normal }) => (body.depositType === 'CONFIDENTIAL_INTENTS' ? [400, { message: words }] : normal()) } });
  const r = await t.at.S2();
  assert.equal(r.run.stoppedAt, 'S2');
  assert.equal(r.run.steps.S2.nearError, `HTTP 400: ${words}`);
  const before = t.near.calls.length;
  for (const step of ['S2', 'R2', 'R3', 'R4', 'R5']) assert.equal((await t.begin(step)).code, 'stopped');
  assert.equal((await t.post({ action: 'resume', depositAddress: DEPOSIT_BNB })).code, 'stopped');
  assert.equal(t.near.calls.length, before);
  assert.ok(resultMarkdown(r.run, { R4: false, R5: false, BACK: false }).includes(words));
});

test('no step runs before the one above it has passed', async () => {
  const t = setup();
  await t.start();
  await t.signIn();
  for (const step of ['S2', 'P1', 'P2', 'R2', 'R3', 'R4', 'R5']) assert.equal((await t.begin(step)).code, 'out_of_order');
  assert.equal(t.quotes().length, 0);
});

test('a refund, a refused sign-in at R3, and a refused webauthn submit each stop the run', async () => {
  const refund = setup();
  await refund.at.P2();
  refund.near.state.status = 'REFUNDED';
  await refund.post({ action: 'confirm', step: 'R2', confirm: refund.confirmOf(await refund.begin('R2')) });
  assert.equal((await refund.post({ action: 'status', step: 'R2' })).run.stoppedAt, 'R2');

  let signIns = 0;
  const closed = setup({ on: { '/v0/auth/authenticate': ({ normal }) => ((signIns += 1) > 1 ? [401, { message: 'Signature verification failed' }] : normal()) } });
  const r3 = await closed.at.R3();
  assert.deepEqual([r3.run.stoppedAt, r3.run.steps.R3.nearError], ['R3', 'HTTP 401: Signature verification failed']);

  const refused = setup({ on: { '/v0/submit-intent': ({ normal, state }) => (state.balance > 0n ? [400, { message: 'webauthn is not accepted' }] : normal()) } });
  await refused.at.R3();
  const q = await refused.post({ action: 'confirm', step: 'R4', confirm: refused.confirmOf(await refused.begin('R4')) });
  const r4 = await refused.signed('R4', q);
  assert.deepEqual([r4.run.stoppedAt, r4.run.steps.R4.nearError], ['R4', 'HTTP 400: webauthn is not accepted']);
});

test('no clear answer to a signed message is not a failure and is not sent again: its status decides', async () => {
  const t = setup({ on: { '/v0/submit-intent': ({ normal, state }) => (state.balance > 0n ? [502, { message: 'bad gateway' }] : normal()) } });
  await t.at.R3();
  const q = await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(await t.begin('R4')) });
  const r = await t.signed('R4', q);
  assert.equal(r.run.steps.R4.status, 'waiting');
  assert.match(r.run.steps.R4.notes.at(-1), /not sent again/);
  assert.equal((await t.post({ action: 'status', step: 'R4' })).run.steps.R4.status, 'passed');
  assert.equal(t.near.calls.filter((c) => c.path === '/v0/submit-intent').length, 2, 'the practice, and this one once');
});

test('a real quote whose signature does not check gives no deposit address', async () => {
  const t = setup({ on: { '/v0/quote': ({ body, normal }) => { const [s, b] = normal(); return body.dry || body.depositType === 'CONFIDENTIAL_INTENTS' ? [s, b] : [s, { ...b, quote: { ...b.quote, depositAddress: `0x${'66'.repeat(20)}` } }]; } } });
  await t.at.P2();
  const r = await t.post({ action: 'confirm', step: 'R2', confirm: t.confirmOf(await t.begin('R2')) });
  assert.deepEqual([r.run.stoppedAt, r.run.deposit], ['R2', null]);
});

test('money already sent in a forgotten run is picked up, only for this account, without a new quote', async () => {
  const t = setup();
  await t.at.R2();
  t.near.state.quotes.get(DEPOSIT_BNB).done = true;
  t.deps.memory.runs.clear();
  // The balance is not empty now, so the practice is not tried: it would be a real payment.
  await t.at.S2();
  await t.begin('P1');
  const p2 = await t.begin('P2');
  assert.deepEqual([p2.run.steps.P2.status, p2.run.confirm, p2.run.practice], ['noted', null, null]);
  const real = t.real().length;
  const r = await t.post({ action: 'resume', depositAddress: DEPOSIT_BNB });
  assert.equal(r.run.steps.R2.status, 'passed');
  assert.equal(t.real().length, real);

  const other = setup();
  other.near.state.quotes.set(DEPOSIT_BNB, t.near.state.quotes.get(DEPOSIT_BNB));
  await other.at.P2();
  assert.equal((await other.post({ action: 'resume', depositAddress: DEPOSIT_BNB })).code, 'other_account');
});

// ─── A deposit NEAR does not show ───────────────────────────────────────────

const NOT_FOUND = [404, { message: `Deposit address ${DEPOSIT_BNB} not found` }];
const deposit = async (t) => { await t.at.P2(); return t.post({ action: 'confirm', step: 'R2', confirm: t.confirmOf(await t.begin('R2')) }); };

test('the status is asked with the session the quote was asked with, and a sign-in that ran out is asked for again', async () => {
  const t = setup({ on: { '/v0/status': ({ headers, normal }) => (headers.Authorization === `Bearer ${ACCESS}` ? normal() : NOT_FOUND) } });
  await deposit(t);
  t.clock.now = new Date(NOW.getTime() + 16 * 60_000);
  const out = await t.post({ action: 'status', step: 'R2' });
  assert.deepEqual([out.code, out.run.steps.R2.status, out.run.stoppedAt], ['sign_in_first', 'waiting', null]);
  assert.match(out.error, /Do not send anything twice/);
  await t.signIn();
  assert.equal((await t.post({ action: 'status', step: 'R2' })).run.steps.R2.status, 'passed');
});

test('when NEAR never shows the deposit, only a private balance that grew moves R2 on', async () => {
  const t = setup({ on: { '/v0/status': () => NOT_FOUND } });
  await deposit(t);
  const look = () => t.post({ action: 'status', step: 'R2' });
  const first = await look();
  assert.deepEqual([first.run.steps.R2.status, first.run.steps.R2.nearStatus, first.run.stoppedAt], ['waiting', 'HTTP 404', null]);
  await look();
  assert.equal((await look()).run.log.length, first.run.log.length, 'the same answers are kept once');
  t.near.state.balance = 2_996_340n;
  const r = await look();
  assert.deepEqual([r.run.steps.R2.status, r.run.deposit, r.run.stoppedAt], ['noted', null, null]);
  assert.match(r.run.steps.R2.notes.at(-1), /from 0 to 2\.99634 USDC/);
  const read = await t.signed('R3', await t.begin('R3'));
  assert.equal(read.run.steps.R3.status, 'passed');
  assert.match(resultMarkdown(read.run, { R4: false, R5: false, BACK: false }), /U1\. .*Yes\. R2 delivered/);
});

test('a balance that cannot be read, or was there before, does not move R2 on or stop the run', async () => {
  let broken = false;
  const t = setup({ on: { '/v0/status': () => NOT_FOUND, '/v0/account/balances': ({ normal }) => (broken ? [500, { message: 'down' }] : normal()) } });
  t.near.state.balance = 1_000_000n;
  await t.at.S2();
  await t.begin('P1');
  await t.begin('P2');
  await t.post({ action: 'confirm', step: 'R2', confirm: t.confirmOf(await t.begin('R2')) });
  const look = async () => { const { run } = await t.post({ action: 'status', step: 'R2' }); return [run.steps.R2.status, run.stoppedAt]; };
  assert.deepEqual(await look(), ['waiting', null]);
  broken = true;
  assert.deepEqual(await look(), ['waiting', null]);
});

test('a new run is refused while money may be on its way, and on a temporary site address', async () => {
  const t = setup();
  await t.at.P2();
  await t.post({ action: 'confirm', step: 'R2', confirm: t.confirmOf(await t.begin('R2')) });
  assert.equal((await t.start()).code, 'still_waiting');
  assert.equal((await t.start({ discard: true })).status, 200);
  t.deps.passkey = async () => ({ publicKey: t.pk.raw, rpId: 'some-words.trycloudflare.com' });
  assert.equal((await t.start()).code, 'temporary_site');
});

// ─── What the passkey may be shown ──────────────────────────────────────────

test('only one transfer of this amount to the quote\'s account on intents.far is shown to the passkey', async () => {
  const accountId = `0x${'55'.repeat(20)}`;
  const expect = { accountId, depositAccount: DEPOSIT_FAR, assetId: USDC, amount: 2_000_000n, notAfter: new Date(NOW.getTime() + 3600_000), now: NOW };
  const good = { accountId, amount: '2000000' };
  assert.equal(isConfidentialMovePayload(movePayload(good), expect), true);
  const transfer = JSON.parse(movePayload(good)).intents[0];
  const bad = {
    contract: { contract: 'intents.near' }, signer: { signer: `0x${'56'.repeat(20)}` }, receiver: { receiver: 'b'.repeat(64) }, amount: { amount: '2000001' },
    'public id': { token: USDC }, 'other coin': { token: `imt:${TREASURY}:${USDT}` }, late: { deadline: new Date(NOW.getTime() + 2 * 3600_000) }, past: { deadline: NOW },
    'two intents': { intents: [transfer, transfer] }, 'another action': { intents: [{ intent: 'add_public_key', public_key: 'p256:x' }] }, 'extra field': { intents: [{ ...transfer, msg: 'x' }] },
  };
  for (const [name, change] of Object.entries(bad)) assert.equal(isConfidentialMovePayload(movePayload({ ...good, ...change }), expect), false, name);
  assert.equal(isConfidentialMovePayload(movePayload(good).replace('"signer_id"', '"signer_id":"x","signer_id"'), expect), false, 'a repeated key');

  const t = setup({ on: { '/v0/generate-intent': ({ normal, state }) => state.balance === 0n ? normal() : [200, { intent: { standard: 'webauthn', payload: movePayload({ accountId: 'x', amount: '9' }) } }] } });
  await t.at.R3();
  const r = await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(await t.begin('R4')) });
  assert.deepEqual([r.run.stoppedAt, r.sign], ['R4', null]);
});

// ─── Secrets ────────────────────────────────────────────────────────────────

test('the key and the session never appear in an answer, an error, a log line or a thrown message, even when NEAR repeats them', async () => {
  const lines = [];
  const kept = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) { kept[m] = console[m]; console[m] = (...a) => lines.push(a.map(String).join(' ')); }
  try {
    const echo = { message: `bad key ${API_KEY} and token ${ACCESS} and ${encodeURIComponent(API_KEY)}`, note: { deep: [API_KEY, REFRESH] } };
    const runs = [
      setup(),
      setup({ on: { '/v0/quote': () => [400, echo] } }),
      setup({ on: { '/v0/quote': () => [401, echo] } }),
      setup({ on: { '/v0/quote': ({ body, normal }) => (body.dry ? normal() : [500, echo]) } }),
      setup({ on: { '/v0/submit-intent': () => [502, echo] } }),
      setup({ on: { '/v0/submit-intent': () => [400, echo] } }),
      setup({ on: { '/v0/account/balances': () => [403, echo] } }),
      setup({ on: { '/v0/status': () => [401, echo] } }),
      // No session was given here, so only the key can be repeated.
      setup({ on: { '/v0/auth/authenticate': () => [400, { message: `bad key ${API_KEY}` }] } }),
      setup({ on: { '/v0/quote': () => { throw new Error(`socket ${API_KEY}`); } } }),
    ];
    for (const t of runs) {
      await t.at.S2();
      await t.at.R2().catch(() => null);
      await t.at.R3().catch(() => null);
      const d = await t.begin('R4');
      if (d.run?.confirm) {
        const q = await t.post({ action: 'confirm', step: 'R4', confirm: t.confirmOf(d) });
        if (q.sign) await t.signed('R4', q);
      }
      // A fault inside this server: its text is not passed on.
      t.deps.now = () => { throw new Error(`clock ${API_KEY}`); };
      const broken = await t.post({ action: 'begin', step: 'S1' }).catch((e) => ({ thrown: String(e) }));
      t.texts.push(JSON.stringify(broken));
      t.deps.now = () => NOW;
      t.texts.push(await (await confidentialCheckGet(t.deps)).text());
      for (const run of t.deps.memory.runs.values()) t.texts.push(JSON.stringify(run.view), resultMarkdown(run.view, { R4: false, R5: false, BACK: false }));
      assert.ok(t.near.calls.length > 0);
      for (const text of [...t.texts, ...lines]) for (const secret of [API_KEY, ACCESS, REFRESH]) assert.ok(!text.includes(secret), `${secret} in ${text.slice(0, 200)}`);
    }
    // The key did go to NEAR, so the check above is not empty.
    assert.ok(runs[0].near.calls.some((c) => c.headers['X-API-Key'] === API_KEY));
    // Nor does the passkey's signature come back.
    assert.ok(runs[0].texts.join('').includes('"signature":"[removed]"'));
  } finally {
    Object.assign(console, kept);
  }
});

// ─── Words ──────────────────────────────────────────────────────────────────

test('the tool says it is not for US persons and makes no claim of being hidden', () => {
  const files = ['app/dev/confidential-check/page.tsx', 'app/api/dev/confidential-check/route.ts', 'components/dev/ConfidentialCheck.tsx', 'lib/confidential-check/result.ts', 'lib/funding/confidential-move.ts', 'lib/server/confidential-check.ts'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  assert.match(files[2], /Not available to US persons\./);
  for (const text of files) assert.doesNotMatch(text, /anonymous|untraceable|no one can see|[\u2013\u2014]/i);
  assert.equal(unitsText('4977452', 6), '4.977452');
  assert.equal(unitsText('5000000000000000000', 18), '5');
  assert.equal(unitsText('50', 6), '0.00005');
});
