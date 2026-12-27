import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/**
 * The overview is read as a reading.
 *
 * It is the first screen after sign-in and it looked like an instrument panel,
 * so every figure on it was believed. Almost none of them were read from
 * anything:
 *
 *   Volume (30d)          $39,120 · +12.4%
 *   Settlement Pipeline   8 authorized / $4,540 … 19 settled today / $14,640
 *   Next window           16:30 MYT · 13 transfers · $7,510
 *   Recent Transactions   six invented rows carrying ids shaped like real ones
 *   Compliance            KYB status: Approved · Sumsub verified
 *                         Risk tier: Tier 1 · Low risk
 *                         Daily limit: 43% used · $12,100 remaining
 *   Header                Acme Trading Sdn Bhd, and a "verified" badge
 *
 * The compliance block is the one that matters most. It rendered identically
 * for an organisation in REGISTERED that cannot move a dollar — telling a
 * customer their KYB is approved when nothing has been checked is a statement
 * about our own regulatory posture, made in the place they are most likely to
 * believe it.
 */

const page = () =>
  readFile(new URL('../app/dashboard/page.tsx', import.meta.url), 'utf8');

/** Comments describe what was removed, so assertions run against code only. */
const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

test('no invented figures survive in the rendered code', async () => {
  const code = codeOnly(await page());

  for (const literal of [
    '$39,120',
    '+12.4%',
    '$4,540',
    '$14,640',
    '$2,960',
    '16:30 MYT',
    '$12,100',
    '43% used',
    'Sumsub verified',
    'Tier 1',
    'ti_m8q4_9b21fa',
    'batch_m8q2_12ac08',
    'Acme Trading Sdn Bhd',
  ]) {
    assert.ok(!code.includes(literal), `overview still asserts ${literal}`);
  }
});

test('compliance is read, not asserted', async () => {
  const source = await page();
  // The gate endpoint is the same call the dashboard layout makes, and it
  // fails closed: a state that cannot be read comes back REGISTERED + blocked.
  assert.match(source, /fetch\('\/api\/kyb\/state'/);
  assert.match(source, /KYB_COPY\[kyb\.state\]/);

  // Every lifecycle state has copy, so no state renders as a raw enum or,
  // worse, as the previous state's reassuring sentence.
  const code = codeOnly(source);
  for (const state of [
    'REGISTERED',
    'KYB_SUBMITTED',
    'KYB_PROVIDER_APPROVED',
    'ACTIVE',
    'REJECTED',
    'SUSPENDED',
  ]) {
    assert.ok(code.includes(state), `KYB_COPY is missing ${state}`);
  }

  // Only ACTIVE reads as verified.
  assert.match(source, /ACTIVE: \{ value: 'Approved[^']*', status: 'verified' \}/);
  assert.match(source, /REGISTERED: \{ value: 'Not started[^']*', status: 'pending' \}/);
});

test('the badge and the workspace name belong to the reader', async () => {
  const source = await page();
  // No badge until the business check has answered; then blocked reads as pending.
  assert.match(source, /kyb \? <KybPill status=\{kyb\.blocked \? 'pending' : 'verified'\} \/> : null/);
  // "Updated just now" was printed before anything had been read. The time
  // shown is when the server built the summary.
  assert.doesNotMatch(source, /Updated just now/);
  assert.match(source, /summary\.generatedAt/);
});

test('the numbers come from one read, so the panels cannot disagree', async () => {
  const source = await page();
  // v2 brief 5.2: Sent this month, Needs approval and Recent payments all
  // come from GET /api/home, which builds them from this org's records in one
  // pass (lib/dashboard/home.ts, tested in tests/dashboard-home.test.mjs).
  assert.match(source, /fetch\('\/api\/home'/);
  assert.doesNotMatch(source, /fetch\('\/api\/transfers\?filter=all'/);
});

test('an empty desk says it is empty', async () => {
  const source = await page();
  // Six invented rows is how a demo becomes a claim. The honest alternative is
  // a sentence, and it has to be distinguishable from still-loading.
  assert.match(source, /No payments yet\./);
  assert.match(source, /Loading payments…/);
});

test('the modeled corridor table is gone, not relabelled', async () => {
  const source = await page();
  // It kept "Model volume" and "Test success" columns of constants. v2 brief
  // 5.2 deletes it: Home shows only figures read from the business's records.
  assert.doesNotMatch(source, /Model volume/);
  assert.doesNotMatch(source, /Test success/);
  assert.doesNotMatch(source, /INITIAL_CORRIDORS/);
});
