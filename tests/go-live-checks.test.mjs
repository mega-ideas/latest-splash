import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  checkFeeAddress,
  checkPasskeyDomain,
  checkPeg,
  checkProviderSignIn,
  checkScreening,
  checkTwilio,
  checkUsdyPrice,
} from '../lib/server/go-live-checks.ts';

/**
 * The setup a person does by hand, as checks `npm run doctor` and
 * /api/health report: not done is 'skipped', set and wrong is 'fail', and
 * every detail says what to do. No network here: every fetch is stubbed.
 */

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const consistent = (check) => assert.equal(check.ok, check.status !== 'fail', `ok must match status: ${JSON.stringify(check)}`);

const TWILIO = {
  TWILIO_ACCOUNT_SID: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  TWILIO_AUTH_TOKEN: 'super-secret-token',
  TWILIO_WHATSAPP_FROM: '+14155238886',
};

test("the fee recipient: not needed while transfers are free, the FeeConfig's once the wallet fee is on, and never an object id", async () => {
  const wallet = async () => false;
  const ON = { STABLECOIN_ANCHOR_FEE: 'on' };
  const reads = (fee) => async () => ({ schedule: [], ...fee });
  const off = await checkFeeAddress({}, wallet, reads({ on: false, recipient: null }));
  assert.equal(off.status, 'skipped');
  assert.match(off.detail, /stablecoin transfers are free; when on, it is paid to the mainnet FeeConfig's fee recipient/);

  const unread = await checkFeeAddress(ON, wallet, reads({ on: true, recipient: null, reason: 'SPLASH_FEE_CONFIG_ID is not configured' }));
  assert.equal(unread.status, 'fail');
  assert.match(unread.detail, /cannot be read: SPLASH_FEE_CONFIG_ID is not configured\. USDC transfers out of Splashz are closed until it can/);

  const feesOff = await checkFeeAddress(ON, wallet, reads({ on: false, recipient: null }));
  assert.equal(feesOff.status, 'ok');
  assert.match(feesOff.detail, /the FeeConfig has no fee recipient yet: fees are off/);

  const set = await checkFeeAddress(ON, wallet, reads({ on: true, recipient: `0x${'ab'.repeat(32)}` }));
  assert.equal(set.status, 'ok');
  assert.match(set.detail, /goes to the FeeConfig's fee recipient 0xabab…abab, a wallet address on mainnet/);

  // An object id looks exactly like an address.
  const object = await checkFeeAddress(ON, async () => true, reads({ on: true, recipient: `0x${'cd'.repeat(32)}` }));
  assert.equal(object.status, 'fail');
  assert.match(object.detail, /is an object on mainnet, not a wallet/);

  const unreachable = await checkFeeAddress(ON, async () => { throw new Error('connection reset'); }, reads({ on: true, recipient: `0x${'ab'.repeat(32)}` }));
  assert.equal(unreachable.status, 'fail');
  for (const c of [off, unread, feesOff, set, object, unreachable]) consistent(c);
});

test('.env.example names no single fee address: the fee recipient is the FeeConfig\'s', () => {
  // 2026-09-26: a real fee address was once typed into .env.example. The lane
  // no longer reads one from the environment at all (A1 §2.5).
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.doesNotMatch(example, /SPLASH_FEE_ADDRESS_MAINNET/);
});

test('without WhatsApp delivery, production refuses WhatsApp approvals instead of locking the workspace', async () => {
  const { whatsappDeliveryMissing } = await import('../lib/server/whatsapp.ts');
  assert.equal(whatsappDeliveryMissing({ NODE_ENV: 'production' }), true, 'Twilio dropped: no codes can be sent');
  assert.equal(whatsappDeliveryMissing({ NODE_ENV: 'production', ...TWILIO }), false);
  assert.equal(whatsappDeliveryMissing({ NODE_ENV: 'development' }), false, 'locally the code goes to the server log');

  // Asked first — before the main admin, the number or the passkey — for
  // switching on AND for approving in a workspace already switched on.
  const gate = readFileSync(new URL('../lib/server/step-up-gate.ts', import.meta.url), 'utf8');
  const fn = gate.slice(gate.indexOf('export async function whatsappApprovalsReady('));
  const asked = fn.indexOf('if (whatsappDeliveryMissing())');
  assert.ok(asked > 0 && asked < fn.indexOf('mainAdmin('), 'delivery is checked before anything else');
  assert.match(fn, /cannot be switched on\. Payments are approved by click until it is\./);
  assert.match(fn, /switch this workspace to click approvals/);
});

test('Twilio: proven by an account lookup that sends nothing, and the token never printed', async () => {
  assert.equal((await checkTwilio({})).status, 'skipped');
  const partial = await checkTwilio({ TWILIO_ACCOUNT_SID: TWILIO.TWILIO_ACCOUNT_SID });
  assert.equal(partial.status, 'fail');
  assert.match(partial.detail, /TWILIO_AUTH_TOKEN and TWILIO_WHATSAPP_FROM not set/);

  const calls = [];
  const accepted = await checkTwilio(TWILIO, async (url, init) => {
    calls.push({ url: String(url), init });
    return json({ status: 'active', type: 'Trial' });
  });
  assert.equal(accepted.status, 'ok');
  assert.match(accepted.detail, /credentials accepted \(Trial account\); sending from \+14155238886/);
  assert.match(accepted.detail, /free text, which WhatsApp delivers only within 24 hours/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.twilio.com/2010-04-01/Accounts/ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.json');
  assert.equal(calls[0].init.method, undefined, 'a GET: nothing is sent');
  assert.equal(calls[0].init.headers.Authorization, `Basic ${Buffer.from(`${TWILIO.TWILIO_ACCOUNT_SID}:${TWILIO.TWILIO_AUTH_TOKEN}`).toString('base64')}`);

  const templated = await checkTwilio({ ...TWILIO, TWILIO_WHATSAPP_CODE_CONTENT_SID: 'HX123' }, async () => json({ status: 'active', type: 'Full' }));
  assert.match(templated.detail, /verification template, so they arrive at any time/);

  const rejected = await checkTwilio(TWILIO, async () => json({ message: 'Authenticate' }, 401));
  assert.equal(rejected.status, 'fail');
  assert.match(rejected.detail, /rejected the Account SID and Auth Token/);
  const suspended = await checkTwilio(TWILIO, async () => json({ status: 'suspended', type: 'Full' }));
  assert.equal(suspended.status, 'fail');

  for (const c of [partial, accepted, templated, rejected, suspended]) {
    consistent(c);
    assert.doesNotMatch(c.detail, /super-secret-token/);
  }
});

test('Google and Microsoft sign-in: off is not set up, half set is failing, and the return address is named', () => {
  const GOOGLE = '123-abc.apps.googleusercontent.com';
  const MICROSOFT = '11111111-2222-3333-4444-555555555555';
  const SALT = '129390038577185583942388216820280642146';
  const run = (extra) => {
    const check = checkProviderSignIn({
      FEATURE_ZKLOGIN: 'true', DATABASE_URL: 'postgres://db.invalid/x', NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz', ...extra,
    });
    consistent(check);
    assert.ok(!check.detail.includes(SALT), 'the salt is never shown');
    return check;
  };
  assert.equal(run({ FEATURE_ZKLOGIN: 'false' }).status, 'skipped');
  assert.match(run({}).detail, /neither ZKLOGIN_GOOGLE_CLIENT_ID nor ZKLOGIN_MICROSOFT_CLIENT_ID is set/);

  const both = run({ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE, ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT, ZKLOGIN_USER_SALT: SALT });
  assert.equal(both.status, 'ok');
  assert.match(both.detail, /Google and Microsoft/);
  assert.match(both.detail, /https:\/\/v1\.splashz\.xyz\/login\/zklogin\/callback/);
  assert.match(run({ ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT }).detail, /continue with Microsoft\. .*the Microsoft console/, 'Microsoft alone needs no salt');

  for (const [extra, says] of [
    [{ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE }, /ZKLOGIN_USER_SALT is not set/],
    [{ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE, ZKLOGIN_USER_SALT: 'abc' }, /not a whole number/],
    [{ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE, ZKLOGIN_USER_SALT: (2n ** 128n).toString() }, /2\^128 or more/],
    [{ ZKLOGIN_GOOGLE_CLIENT_ID: 'GOCSPX-a-secret', ZKLOGIN_USER_SALT: SALT }, /not a Google client id/],
    [{ ZKLOGIN_MICROSOFT_CLIENT_ID: 'a~secret' }, /not an Application \(client\) ID/],
    [{ ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT, DATABASE_URL: '' }, /DATABASE_URL/],
  ]) {
    const check = run(extra);
    assert.equal(check.status, 'fail');
    assert.match(check.detail, says);
    assert.doesNotMatch(check.detail, /a-secret|a~secret/, 'a value pasted into the wrong line is not repeated');
  }
  const closed = run({ ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT, NODE_ENV: 'production' });
  assert.match(closed.detail, /CUSTOMER_SELF_SIGNUP_ENABLED=true/);
});

test('the passkey domain: the browser only offers a passkey where it was made', () => {
  assert.equal(checkPasskeyDomain({}).status, 'ok', 'localhost in development');
  const root = checkPasskeyDomain({ PASSKEY_RP_ID: 'splashz.xyz', NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz', NODE_ENV: 'production' });
  assert.equal(root.status, 'ok');
  assert.match(root.detail, /bound to splashz\.xyz \(from PASSKEY_RP_ID\)/);

  const mismatch = checkPasskeyDomain({ PASSKEY_RP_ID: 'other.example', NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz' });
  assert.equal(mismatch.status, 'fail');
  assert.match(mismatch.detail, /the app runs on "v1\.splashz\.xyz", where browsers refuse them/);
  assert.equal(checkPasskeyDomain({ PASSKEY_RP_ID: 'splashz.xyz.evil', NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz' }).status, 'fail');

  const inferred = checkPasskeyDomain({ NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz', NODE_ENV: 'production' });
  assert.equal(inferred.status, 'ok');
  assert.match(inferred.detail, /Set PASSKEY_RP_ID to your root domain/);

  assert.equal(checkPasskeyDomain({ PASSKEY_RP_ID: 'localhost', NODE_ENV: 'production' }).status, 'fail');
  for (const c of [root, mismatch, inferred]) consistent(c);
});

test('wallet screening: a key Chainalysis accepts, rejects, or none at all', async () => {
  assert.equal((await checkScreening({})).status, 'skipped');
  const env = { CHAINALYSIS_SANCTIONS_API_KEY: 'chain-key' };
  const calls = [];
  const good = await checkScreening(env, async (url, init) => {
    calls.push({ url: String(url), key: init.headers['X-API-Key'] });
    return json({ identifications: [] });
  });
  assert.equal(good.status, 'ok');
  assert.match(calls[0].url, /^https:\/\/public\.chainalysis\.com\/api\/v1\/address\/0x0{64}$/);
  const bad = await checkScreening(env, async () => json({}, 403));
  assert.equal(bad.status, 'fail');
  assert.match(bad.detail, /rejected CHAINALYSIS_SANCTIONS_API_KEY/);
  for (const c of [good, bad]) {
    consistent(c);
    assert.doesNotMatch(c.detail, /chain-key/);
  }
});

test('USDY price: Ondo’s oracle, or a failure that says what the preview does instead', async () => {
  assert.equal((await checkUsdyPrice({ USDY_ORACLE: 'off' })).status, 'skipped');
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const now = Math.floor(Date.now() / 1000);
  const good = await checkUsdyPrice({}, async () => json({ jsonrpc: '2.0', id: 1, result: `0x${word(1_147_300_010_000_000_000n)}${word(now)}` }));
  assert.equal(good.status, 'ok');
  assert.match(good.detail, /^\$1\.147300 from Ondo's oracle via ethereum-rpc\.publicnode\.com/);
  const down = await checkUsdyPrice({}, async () => new Response('bad gateway', { status: 502 }));
  assert.equal(down.status, 'fail');
  assert.match(down.detail, /falls back to USDY_REDEMPTION_USD/);
  for (const c of [good, down]) consistent(c);
});

test('the peg: DeepBook’s reading, or payouts paused, said plainly', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => json([{ trading_pairs: 'USDSUI_USDC', last_price: 1, highest_bid: 0.9999, lowest_ask: 1.0001, base_volume: 500_000 }]);
    const good = await checkPeg({});
    assert.equal(good.status, 'ok');
    assert.match(good.detail, /^USDSUI_USDC mid 1\.0000, 0 bps from 1/);

    globalThis.fetch = async () => new Response('down', { status: 503 });
    const none = await checkPeg({});
    assert.equal(none.status, 'fail');
    assert.match(none.detail, /payouts pause \(peg_unverified\)/);

    globalThis.fetch = async () => json([{ trading_pairs: 'USDSUI_USDC', last_price: 0.97, highest_bid: 0.9690, lowest_ask: 0.9700, base_volume: 500_000 }]);
    const broken = await checkPeg({});
    assert.equal(broken.status, 'fail');
    assert.match(broken.detail, /past the tolerance/);
    for (const c of [good, none, broken]) consistent(c);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('doctor and /api/health both show every go-live check, by name', () => {
  const health = readFileSync(new URL('../lib/server/health-checks.ts', import.meta.url), 'utf8');
  const doctor = readFileSync(new URL('../scripts/doctor.mjs', import.meta.url), 'utf8');
  for (const key of ['laneNode', 'peg', 'usdyPrice', 'feeAddress', 'twilio', 'passkeyDomain', 'screening', 'signIn', 'launchScope']) {
    assert.match(health, new RegExp(`\\b${key}\\b`), `${key} in the health report`);
    assert.match(doctor, new RegExp(`\\b${key}: '`), `${key} named in doctor`);
  }
});

test('the admin Go-live page shows every check in the report, staff-only, and never by colour alone', () => {
  const page = readFileSync(new URL('../app/admin/(console)/go-live/page.tsx', import.meta.url), 'utf8');
  const view = readFileSync(new URL('../components/admin/GoLiveView.tsx', import.meta.url), 'utf8');
  const health = readFileSync(new URL('../lib/server/health-checks.ts', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../app/admin/(console)/layout.tsx', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../components/admin/AdminNav.tsx', import.meta.url), 'utf8');
  // Every key the report carries has a row, so a new check cannot go unseen.
  const block = health.slice(health.indexOf('checks: {'), health.indexOf('};', health.indexOf('checks: {')));
  const keys = [...block.matchAll(/\b([a-zA-Z]+): Check\b/g)].map((m) => m[1]);
  assert.ok(keys.length >= 12, `found ${keys.length} report keys`);
  for (const key of keys) assert.match(view, new RegExp(`key: '${key}'`), `${key} has a row on the page`);
  // The same module as doctor and /api/health.
  assert.match(page, /runHealthChecks\(\)/);
  // Under (console), whose layout redirects anyone without a staff session.
  assert.match(layout, /if \(!session\) \{\s*redirect\(/);
  assert.match(nav, /label: 'Go-live', href: '\/admin\/go-live'/);
  // Each status has a word next to its colour.
  for (const word of ["word: 'Working'", "word: 'Not set up'", "word: 'Failing'"]) assert.ok(view.includes(word), word);
});

test('the Go-live list says who, what stays closed and what to do, and only claims what the server sees', async () => {
  const { GO_LIVE_LATER, GO_LIVE_MUST } = await import('../lib/admin/go-live-items.ts');
  const { goLiveList, goLiveStates, goLiveText } = await import('../lib/server/go-live-list.ts');
  const items = [...GO_LIVE_MUST, GO_LIVE_LATER].flatMap((g) => g.items);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  for (const i of items) {
    assert.match(i.who, /^(Sky|Sebastian|Sky and Sebastian)$/);
    for (const text of [i.title, i.without, i.todo]) {
      assert.ok(text.length > 0 && text.length < 200, `${i.id}: ${text.length}`);
      assert.doesNotMatch(text, /[\u2013\u2014]|[A-Z]+_[A-Z_]+/, `${i.id}: plain words, no names of settings`);
    }
  }

  const names = ['rpc', 'db', 'package', 'seal', 'enoki', 'signIn', 'laneNode', 'peg', 'usdyPrice', 'feeAddress', 'twilio', 'passkeyDomain', 'screening', 'launchScope'];
  const checks = (status, detail = 'x') => Object.fromEntries(names.map((name) => [name, { ok: status === 'ok', status, detail }]));

  // A fresh server: nothing is done. No line invents a state for a thing that is not on the list.
  const empty = goLiveStates({ env: {}, checks: checks('fail'), staffReady: false });
  for (const [id, state] of Object.entries(empty)) {
    assert.equal(state, 'todo', id);
    assert.ok(items.some((i) => i.id === id), `${id} is on the list`);
  }

  // Everything answers, but on the test network: the real network's lines still wait.
  const test = goLiveStates({ env: { SUI_NETWORK: 'testnet', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }, checks: checks('ok'), staffReady: true });
  for (const id of ['multisigs', 'publish', 'fee', 'seal', 'address', 'database', 'google', 'timers']) assert.equal(test[id], 'todo', id);
  assert.equal(test.staff, 'done');

  // A fee that is switched on with nobody to receive it is not done.
  const env = { SUI_NETWORK: 'mainnet', NEXT_PUBLIC_APP_URL: 'https://splashz.xyz', WALLET_GAS_SPONSOR: 'operator' };
  assert.equal(goLiveStates({ env, checks: checks('ok', 'the FeeConfig has no fee recipient yet: fees are off'), staffReady: true }).fee, 'todo');
  assert.equal(goLiveStates({ env, checks: checks('ok'), staffReady: true }).fee, 'done');
  // The switch is not the money: a person looks whether there is SUI.
  assert.equal(goLiveStates({ env, checks: checks('ok'), staffReady: true }).gas, 'ask');

  // What only a person knows is never shown as done, and no value of a setting reaches the page or the copied text.
  const secret = 'do-not-show-me';
  const list = goLiveList({ env: { ...env, KYB_DOCUMENT_KEY: secret, EMAIL_API_KEY: secret, NEAR_INTENTS_API_KEY: secret, OPERATOR_ALERT_WEBHOOK_URL: secret }, checks: checks('ok'), staffReady: true }, 'splashz.xyz');
  const rows = [...list.must, list.later].flatMap((g) => g.items);
  for (const id of ['merge', 'review', 'signer', 'attacks', 'lawyer', 'first']) assert.equal(rows.find((r) => r.id === id).state, 'ask', id);
  const text = goLiveText(list, '2026-12-29T01:02:03.000Z');
  assert.match(text, /^Splashz go-live list, 2026-12-29, splashz\.xyz, real network/);
  assert.match(text, /\[\?\] Merge the open pull requests \(Sebastian\)/);
  assert.doesNotMatch(JSON.stringify(list) + text, new RegExp(secret));
});
