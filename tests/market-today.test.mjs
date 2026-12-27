/**
 * Market today on Home (lib/server/market-today.ts, Sky 20 Dec 2026): every
 * figure comes from a reading, with its source and time, and a reading that
 * was not taken shows no number. A sandbox partner's rate and a hand-set
 * USDY price are not market readings and never appear.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { clearMarketCache, marketToday } from '../lib/server/market-today.ts';

const NOW = new Date('2026-12-20T09:00:00.000Z');
const PEG = { pegged: true, primary: 'deepbook', deepbook: { pair: 'USDT_USDC', midPrice: 0.9999, deviationBps: 1, pegged: true, source: 'deepbook' } };
const NAV = { status: 'LIVE', priceMicros: 1157311n, asOf: '2026-12-20T08:59:00.000Z', source: 'ondo:USDYOracleWrapper@ethereum' };

function deps(over = {}) {
  return {
    peg: async () => PEG,
    usdy: async () => NAV,
    fx: async (c) => ({ rate: c === 'PHP' ? '57.12' : '16250', sandbox: false }),
    partnerLabel: () => 'our payout partner',
    now: () => NOW,
    ...over,
  };
}

test('live readings carry a value, a source and a time', async () => {
  clearMarketCache();
  const m = await marketToday(deps(), true);
  const by = Object.fromEntries(m.items.map((i) => [i.id, i]));
  assert.equal(by['usdc-peg'].value, '0.9999');
  assert.equal(by['usdc-peg'].tone, 'good');
  assert.equal(by.usdy.value, '1.157311');
  assert.equal(by.usdy.asOf, NAV.asOf, 'the oracle time, not the time it was read');
  assert.equal(by['fx-PHP'].value, '57.12');
  for (const item of m.items) {
    assert.ok(item.source, `${item.id} names its source`);
    assert.ok(item.asOf, `${item.id} says when`);
  }
});

test('nothing read means no number, never a default', async () => {
  clearMarketCache();
  const m = await marketToday(deps({
    peg: async () => ({ pegged: false, primary: 'none', deepbook: null }),
    usdy: async () => { throw new Error('node down'); },
    fx: async () => ({ rate: null, sandbox: false }),
  }), true);
  for (const item of m.items) {
    assert.equal(item.state, 'unavailable', item.id);
    assert.equal(item.value, null, item.id);
    assert.equal(item.asOf, null, item.id);
  }
});

test('a sandbox rate, a mock peg and a hand-set USDY price are not shown', async () => {
  clearMarketCache();
  const m = await marketToday(deps({
    peg: async () => ({ ...PEG, deepbook: { ...PEG.deepbook, source: 'mock' } }),
    usdy: async () => ({ ...NAV, source: 'env:USDY_REDEMPTION_USD' }),
    fx: async () => ({ rate: '56.5', sandbox: true }),
  }), true);
  assert.ok(m.items.every((i) => i.value === null), JSON.stringify(m.items));
});

test('the live wiring never lets a sandbox partner quote reach Home', () => {
  const src = readFileSync('lib/server/market-today.ts', 'utf8');
  assert.match(src, /sandboxAllowed: false/);
});

test('Home shows Market today first, Treasury next, Recent payments under it', () => {
  const page = readFileSync('app/dashboard/page.tsx', 'utf8');
  const main = page.slice(page.indexOf('className="jd-home-main"'));
  const market = main.indexOf('<MarketToday');
  const treasury = main.indexOf('<TreasurySummary');
  const recent = main.indexOf('aria-labelledby="home-recent"');
  assert.ok(market > 0 && market < treasury && treasury < recent, { market, treasury, recent });
});

test('the market route is for signed-in customers', () => {
  const route = readFileSync('app/api/market/today/route.ts', 'utf8');
  assert.match(route, /requireCustomerRequest/);
});

test('Home shows no peso or rupiah rate while Splashz starts with stablecoins', async () => {
  clearMarketCache();
  let asked = 0;
  const m = await marketToday(deps({ fx: async () => { asked += 1; return { rate: '57', sandbox: false }; } }));
  assert.deepEqual(m.items.map((i) => i.id), ['usdc-peg', 'usdy']);
  assert.equal(asked, 0, 'and no partner is asked for one');
});
