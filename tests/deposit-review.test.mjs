/**
 * Held money a person decides (lib/server/deposit-review.ts, the staff
 * console's Held money page). PGlite with every migration. Screening is a
 * model: nothing reaches a network, and nothing here can move money.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { HOLD_REASON_TEXT, PERSON_HOLDS, decideDeposit, walletIdentity } from '../lib/funding/wallet-funding.ts';
import { decideHeldDepositForStaff, listHeldDepositsForStaff } from '../lib/server/deposit-review.ts';
import { recheckHeldMoneyForStaff } from '../lib/server/funding-recheck.ts';
import * as store from '../lib/server/wallet-funding-store.ts';
const { heldUsdcMinor } = store;
import { recheckDeposit } from '../lib/server/wallet-funding.ts';
import { depositLine } from '../lib/wallet-page/labels.ts';
import { migratedDb } from './helpers/store-db.mjs';

const T0 = new Date('2026-12-24T04:00:00.000Z');
const USDC = SUI_CCTP_MAINNET.usdcType;
const WALLET = `0x${'a'.repeat(64)}`;
const PAYER = `0x${'c'.repeat(40)}`;
const OPS = { email: 'Staff@Splash.example', role: 'operations' };
const WHY = 'Invoice and bank statement checked, they match.';

async function world() {
  const { db } = await migratedDb();
  const s = { now: T0, verdict: 'CLEAR', asked: 0, onScreen: null };
  const deps = (orgId = 'acme') => ({
    db, orgId, env: { NODE_ENV: 'test', FUNDING_SOF_REVIEW_THRESHOLD_USDC: '10000' }, now: () => s.now, network: 'mainnet', readWallet: async () => WALLET,
    readTransaction: async () => assert.fail('no transaction is read here'),
    kyt: {
      id: 'sandbox',
      async screen({ chain, address }) {
        s.asked += 1;
        await s.onScreen?.();
        return { provider: 'sandbox', verdict: s.verdict, reference: s.verdict ? `sandbox:${chain}:${address}:${s.asked}` : null, detail: 'model', screenedAt: s.verdict ? s.now.toISOString() : null };
      },
    },
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(), alert: async () => {},
  });
  const prove = (orgId = 'acme') => db.insert(schema.fundingSources).values({
    id: `fs_${orgId}`, orgId, kind: 'wallet', chain: 'EVM', address: PAYER, label: 'Treasury', fingerprint: walletIdentity('EVM', PAYER).fingerprint, status: 'verified', verifiedAt: T0, firstUseAt: T0, firstUseResult: 'passed', createdBy: 'u',
  });
  const topUp = async (id = 'big') => (await store.insertIntent(db, {
    id: `fi_${id}`, orgId: 'acme', clientKey: `k_${id}`, channel: 'swap', provider: 'near_intents', asset: 'ETH', amountMinor: 10n ** 18n, walletAddress: WALLET, status: 'awaiting_funds', purpose: 'top_up', createdBy: 'u',
    quote: { arrivesMinMinor: '12000000000' }, instructions: { deposit: { minOutMinor: '12000000000' } },
    declaration: { sourceOfFunds: 'sale_of_assets', note: 'Sold the Penang warehouse', declaredAt: T0.toISOString() }, expiresAt: new Date(T0.getTime() + 3_600_000),
  })).row.id;
  const held = async (id, holdReasons, over = {}) => (await store.insertDeposit(db, {
    id: `dep_${id}`, orgId: 'acme', walletAddress: WALLET, suiDigest: id.padEnd(44, 'F'), coinType: USDC, asset: 'USDC', amountMinor: 11_500_000_000n, channel: 'swap', intentId: null, sourceId: null, senderAddress: `0x${'b'.repeat(64)}`,
    originChain: 'ETHEREUM', originAddress: PAYER, status: 'held', holdReasons, screening: { provider: 'sandbox', verdict: holdReasons.includes('screening_review') ? 'REVIEW' : 'CLEAR', reference: 'sandbox:kept', detail: 'kept', screenedAt: T0.toISOString() }, firstUse: false, arrivedAt: T0,
    ...over,
  })).row;
  const row = async (id) => (await db.select().from(schema.walletDeposits).where(eq(schema.walletDeposits.id, `dep_${id}`)))[0];
  const decide = async (id, action, over = {}) => decideHeldDepositForStaff({ db, depsFor: async (orgId) => deps(orgId), depositId: `dep_${id}`, staff: OPS, action, reason: WHY, seen: (await row(id))?.holdReasons ?? [], ...over });
  const trail = () => db.select().from(schema.walletAuthorityEvents).orderBy(schema.walletAuthorityEvents.seq);
  const list = (staff = OPS) => listHeldDepositsForStaff(db, staff, deps().env);
  return { db, s, deps, prove, topUp, held, row, decide, trail, list };
}

test('released: the business can spend it, its top-up arrives, and the trail says who, why and what was seen', async () => {
  for (const reasons of [['delivery_short'], ['funds_review'], ['screening_review'], ['delivery_short', 'funds_review']]) {
    const w = await world();
    await w.prove();
    const intentId = await w.topUp();
    // 11,500 of the 12,000 promised when it is short; all of it when it is not.
    await w.held('x', reasons, { intentId, amountMinor: reasons.includes('delivery_short') ? 11_500_000_000n : 12_000_000_000n });
    const whole = reasons.includes('delivery_short') ? '11500000000' : '12000000000';
    assert.equal(await heldUsdcMinor(w.db, { orgId: 'acme', walletAddress: WALLET, usdcType: USDC }), BigInt(whole));
    assert.deepEqual(await w.decide('x', 'release'), { ok: true, status: 'released', orgId: 'acme' }, reasons.join());
    const d = await w.row('x');
    assert.deepEqual([d.status, d.holdReasons, d.screening.verdict, w.s.asked], ['cleared', [], 'CLEAR', 1], 'the payer was screened again');
    assert.equal(await heldUsdcMinor(w.db, { orgId: 'acme', walletAddress: WALLET, usdcType: USDC }), 0n);
    assert.equal((await store.getIntent(w.db, 'acme', intentId)).status, 'arrived');
    const [line, ...more] = await w.trail();
    assert.equal(more.length, 0);
    assert.deepEqual([line.action, line.actorUserId, line.orgId, line.ref, line.detail.reason, line.detail.role, line.detail.holds, line.detail.amountMinor], ['deposit_review_released', 'operator:staff@splash.example', 'acme', 'dep_x', WHY, 'operations', reasons, whole]);
  }
});

test('a short delivery that came in two parts is over only when both are released', async () => {
  const w = await world();
  await w.prove();
  const intentId = await w.topUp();
  for (const id of ['a', 'b']) await w.held(id, ['delivery_short'], { intentId, amountMinor: 2_000_000_000n });
  await w.decide('a', 'release');
  assert.equal((await store.getIntent(w.db, 'acme', intentId)).status, 'arriving');
  await w.decide('b', 'release');
  assert.equal((await store.getIntent(w.db, 'acme', intentId)).status, 'arrived');
});

test('refused: it stays held whatever is proven or looked at later, and a person can still release it', async () => {
  const w = await world();
  await w.held('x', ['source_unknown', 'screening_review']);
  assert.deepEqual(await w.decide('x', 'refuse'), { ok: true, status: 'refused', orgId: 'acme' });
  await w.prove();
  await recheckDeposit(w.deps(), 'dep_x');
  await recheckHeldMoneyForStaff({ db: w.db, depsFor: async (o) => w.deps(o), now: () => new Date(T0.getTime() + 60 * 86_400_000) });
  let d = await w.row('x');
  assert.equal(d.status, 'held');
  assert.ok(d.holdReasons.includes('review_refused'));
  assert.equal(w.s.asked, 0, 'a kept answer is never asked for again until a person releases it');
  assert.equal((await w.decide('x', 'refuse')).code, 'already_decided');
  assert.equal((await w.decide('x', 'release')).ok, true);
  d = await w.row('x');
  assert.deepEqual([d.status, d.holdReasons], ['cleared', []]);
  assert.deepEqual((await w.trail()).map((e) => e.action), ['deposit_review_refused', 'deposit_review_released']);
  assert.equal((await w.decide('x', 'release')).code, 'already_decided');
});

test('a sanctions hit at the moment of release blocks it for good, whatever the person asked', async () => {
  const w = await world();
  await w.prove();
  await w.held('x', ['funds_review']);
  w.s.verdict = 'BLOCK';
  assert.equal((await w.decide('x', 'release')).code, 'now_blocked');
  assert.equal((await w.row('x')).status, 'blocked');
  w.s.verdict = 'CLEAR';
  assert.equal((await w.decide('x', 'release')).code, 'already_decided');
  assert.deepEqual([(await w.row('x')).status, (await w.trail()).length], ['blocked', 0]);
});

test('nobody can release money while a fact is missing', async () => {
  for (const reason of ['source_unknown', 'source_unverified', 'payer_mismatch', 'mint_unattributable']) {
    const w = await world();
    if (!reason.startsWith('source_')) await w.prove();
    if (reason === 'source_unverified') await w.db.insert(schema.fundingSources).values({ id: 'fs_p', orgId: 'acme', kind: 'wallet', chain: 'EVM', address: PAYER, label: 'New', fingerprint: walletIdentity('EVM', PAYER).fingerprint, status: 'pending', createdBy: 'u' });
    await w.held('x', [reason, 'funds_review']);
    const r = await w.decide('x', 'release');
    assert.deepEqual([r.ok, r.code], [false, 'not_ready'], reason);
    assert.equal((await w.row('x')).status, 'held', reason);
    await w.held('alone', [reason]);
    assert.equal((await w.decide('alone', 'release')).code, 'not_for_review', reason);
    assert.equal((await w.trail()).length, 0);
  }
  const w = await world();
  await w.prove();
  await w.held('x', ['funds_review']);
  w.s.verdict = null;
  assert.equal((await w.decide('x', 'release')).code, 'screening_unanswered');
  assert.equal((await w.row('x')).status, 'held');
  // Paid through a route, and who paid is not known yet: neither yes nor no.
  await w.held('route', ['origin_unconfirmed', 'funds_review'], { originChain: 'SUI', originAddress: `0x${'b'.repeat(64)}` });
  for (const action of ['release', 'refuse']) assert.equal((await w.decide('route', action)).code, 'not_ready', action);
});

test('a person decides only on what they saw', async () => {
  const w = await world();
  await w.prove();
  await w.held('x', ['funds_review', 'delivery_short']);
  for (const action of ['release', 'refuse']) {
    for (const seen of [['funds_review'], [], undefined, 'funds_review,delivery_short']) assert.equal((await w.decide('x', action, { seen })).code, 'changed', `${action} ${seen}`);
  }
  // Screening asks for a closer look at the moment of release: that is new, so it is shown first and decided after.
  w.s.verdict = 'REVIEW';
  assert.equal((await w.decide('x', 'release')).code, 'changed');
  assert.ok((await w.row('x')).holdReasons.includes('screening_review'));
  assert.equal((await w.decide('x', 'release')).ok, true, 'seen now, so a person may accept it');
  assert.equal((await w.row('x')).screening.verdict, 'REVIEW', 'the answer that was accepted is kept as it was');
});

test('two people at once: one decision stands, and one line is written', async () => {
  const w = await world();
  await w.prove();
  await w.held('x', ['funds_review']);
  const both = await Promise.all([w.decide('x', 'release'), w.decide('x', 'release')]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.equal((await w.trail()).length, 1);
  // Refused by someone else while the release was being screened: the refusal stands.
  await w.held('y', ['funds_review']);
  w.s.onScreen = async () => { w.s.onScreen = null; assert.equal((await w.decide('y', 'refuse')).ok, true); };
  assert.equal((await w.decide('y', 'release')).code, 'changed');
  assert.deepEqual([(await w.row('y')).status, (await w.row('y')).holdReasons], ['held', ['funds_review', 'review_refused']]);
});

test('support, a missing reason, an unknown action and a business that cannot be read decide nothing', async () => {
  const w = await world();
  await w.prove();
  await w.held('x', ['funds_review']);
  const cases = [
    [{ staff: { email: 's@splash.example', role: 'support' } }, 'role_not_allowed'],
    [{ reason: '' }, 'bad_reason'], [{ reason: 'ok' }, 'bad_reason'], [{ reason: undefined }, 'bad_reason'], [{ reason: 'x'.repeat(501) }, 'bad_reason'],
    [{ action: 'clear' }, 'bad_action'], [{ depositId: 'dep_none' }, 'not_found'],
    [{ depsFor: async () => ({ ok: false, status: 503, code: 'down', error: 'down' }) }, 'business_unreadable'],
  ];
  for (const [over, code] of cases) assert.equal((await w.decide('x', 'release', over)).code, code, code);
  assert.deepEqual([(await w.row('x')).status, (await w.trail()).length, w.s.asked], ['held', 0, 0]);
  assert.equal((await w.list({ email: 's@splash.example', role: 'support' })).code, 'role_not_allowed');
});

test('the list shows staff what they need, ready ones first, and only money that waits for a person', async () => {
  const w = await world();
  await w.prove();
  const intentId = await w.topUp();
  await w.held('wait', ['source_unknown', 'funds_review'], { orgId: 'northwind' });
  await w.held('ready', ['delivery_short', 'funds_review'], { intentId });
  await w.held('fact', ['source_unknown']);
  await w.held('gone', [], { status: 'blocked' });
  await w.held('done', [], { status: 'cleared' });
  await w.held('no', ['screening_review']);
  await w.decide('no', 'refuse');
  const r = await w.list();
  assert.deepEqual([r.open.map((d) => d.id), r.refused.map((d) => d.id)], [['dep_ready', 'dep_wait'], ['dep_no']]);
  const [ready, wait] = r.open;
  assert.deepEqual(ready.missing, []);
  assert.match(ready.why.join(' '), /11,500(\.00)? USDC arrived\. The route promised at least 12,000(\.00)? USDC, so 500(\.00)? USDC is missing\./);
  assert.match(ready.why.join(' '), /above 10,000(\.00)? USDC/);
  assert.deepEqual([ready.declared.source, ready.declared.note, ready.from.address, ready.clearedBefore], ['Sale of assets', 'Sold the Penang warehouse', PAYER, 1]);
  assert.equal(wait.org.id, 'northwind');
  assert.equal(wait.missing.length, 1);
  assert.deepEqual([r.refused[0].refusal.by, r.refused[0].refusal.reason], ['staff@splash.example', WHY]);
  assert.deepEqual(r.decided.map((d) => [d.released, d.reason]), [[false, WHY]]);
});

test('the business is told the money is ready or was not released, never why', async () => {
  const w = await world();
  await w.held('x', ['screening_review']);
  await w.decide('x', 'refuse');
  const d = await w.row('x');
  const line = depositLine({ asset: d.asset, amountMinor: d.amountMinor.toString(), status: d.status, holdReasons: d.holdReasons, arrivedAt: null });
  assert.deepEqual([line.state, line.reasons], ['Not released', [HOLD_REASON_TEXT.review_refused]]);
  assert.doesNotMatch(JSON.stringify([line, { ...d, amountMinor: String(d.amountMinor) }]), /Invoice|staff@/i, 'the reason and the person are only on the trail');
  // Only the staff service and the team page read the trail, and the team page asks for its own actions.
  assert.doesNotMatch(fs.readFileSync(new URL('../lib/team/view.ts', import.meta.url), 'utf8'), /deposit_review/);
});

test('a refusal holds the money by the same rule as every other hold, and only three holds are for a person', () => {
  const screening = { provider: 'sandbox', verdict: 'CLEAR', reference: 'r', detail: '', screenedAt: T0.toISOString() };
  const good = { source: { status: 'verified', firstUse: 'passed' }, screening };
  assert.equal(decideDeposit(good).status, 'cleared');
  assert.deepEqual(decideDeposit({ ...good, reviewRefused: true }), { status: 'held', reasons: ['review_refused'] });
  assert.deepEqual([...PERSON_HOLDS].sort(), ['delivery_short', 'funds_review', 'screening_review']);
});

test('the routes: staff only, the session says who, and nothing in them moves money', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const p of ['app/api/admin/deposits/route.ts', 'app/api/admin/deposits/[id]/route.ts']) {
    const text = read(p);
    assert.match(text, /if \(!session\) return NextResponse\.json\(\{ error: 'Staff authentication required' \}, \{ status: 401 \}\)/, p);
    assert.ok(text.indexOf('await getAdminSession()') < text.indexOf('getDb()'), p);
    assert.match(text, /role: session\.role/, p);
    assert.doesNotMatch(text, /body\.(staff|email|role|orgId)/, p);
  }
  assert.match(read('app/admin/(console)/deposits/page.tsx'), /canReviewDeposits\(session\.role\)/);
  assert.match(read('components/admin/AdminNav.tsx'), /label: 'Held money', href: '\/admin\/deposits'/);
  for (const p of ['lib/server/deposit-review.ts', 'app/api/admin/deposits/[id]/route.ts']) assert.doesNotMatch(read(p), /signTransaction|executeTransaction|signAndExecute|KMS|privateKey/i, p);
});

test('blocked money is there for staff to look at and nothing else: no release, no refusal, and support does not see it', async () => {
  const w = await world();
  await w.prove();
  await w.held('x', [], { status: 'blocked', screening: { provider: 'sandbox', verdict: 'BLOCK', reference: 'sandbox:hit', detail: 'on a sanctions list', screenedAt: T0.toISOString() } });
  await w.held('y', ['funds_review']);
  const all = await w.list();
  assert.deepEqual(all.blocked.map((b) => [b.id, b.from.address, b.screening.detail]), [['dep_x', PAYER, 'on a sanctions list']]);
  assert.deepEqual(all.open.map((o) => o.id), ['dep_y'], 'it is not in the list to decide');
  for (const action of ['release', 'refuse']) assert.equal((await w.decide('x', action, { seen: [] })).code, 'already_decided', action);
  assert.equal((await w.row('x')).status, 'blocked');
  assert.equal((await w.list({ email: 's@splash.example', role: 'support' })).ok, false);
  assert.match(fs.readFileSync(new URL('../app/admin/(console)/deposits/page.tsx', import.meta.url), 'utf8'), /blocked: result\.blocked/, 'the page hands the list to the screen');
});
