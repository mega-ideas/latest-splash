/**
 * The help sheet (content/help.ts): every customer question reaches its entry,
 * Zeke's price is the site's, nothing is typed by hand, nothing undecided is
 * told as fact.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { named } from '../content/brand.ts';
import { HELP, helpEntry } from '../content/help.ts';
import { REQUIRED_HONESTY_SENTENCE } from '../content/money-path.ts';
import { matchHelp } from '../lib/agent/help-match.ts';
import { pricingLine } from '../lib/fees/copy.ts';
import { publicPrices } from '../lib/fees/fee-config.ts';
import { amountIn, helpFacts } from '../lib/server/help-facts.ts';

/** The audit's 45 questions, in its order, each with the entry that answers it. */
const AUDIT = [
  ['Is my money safe?', 'money-safe'], ['Who holds it?', 'who-holds'], ['Can Splashz freeze or take it?', 'freeze-or-take'],
  ['What if Splashz shuts down?', 'shutdown'], ['Are you licensed?', 'licence'], ['I lost my passkey or phone', 'lost-access'],
  ['Who can use it?', 'who-can-use'], ['Which countries?', 'countries'], ['Can a US company join?', 'us-company'],
  ['Which documents?', 'kyb-documents'], ['How long is verification?', 'kyb-time'], ['Why was I rejected?', 'kyb-rejected'],
  ['How do I add money?', 'add-money'], ['Which networks and coins?', 'networks'], ['USDT from Tron?', 'usdt-tron'],
  ['From Binance?', 'from-exchange'], ['Card or bank transfer?', 'card-bank-topup'], ['Wrong network or address?', 'wrong-network'],
  ['How long does it take?', 'timing'], ['What is USDC?', 'what-is-usdc'], ['MYRC or IDRX?', 'local-coins'],
  ['How do I pay a supplier?', 'pay-supplier'], ['Does my supplier need Splashz?', 'supplier-needs-account'],
  ['A bank in Malaysia?', 'bank-supplier'], ['When do bank payouts open?', 'bank-opens'], ['An exchange account?', 'pay-exchange'],
  ['A BNB Chain wallet?', 'pay-other-chain'], ['Cancel or reverse?', 'cancel'], ['I sent to the wrong address', 'wrong-address'],
  ['Pay many at once?', 'pay-many'], ['What does it cost?', 'cost'], ['Fee on 5,000 USDC to a Sui wallet?', 'fee-amount'],
  ['Monthly fee?', 'monthly-fee'], ['Do I need SUI?', 'gas'], ['Fee to a bank?', 'bank-fee'],
  ['How do approvals work?', 'approvals'], ['Invite staff?', 'invite'], ['What are my limits?', 'limits'],
  ['Stop everything?', 'stop'], ['Export?', 'export'], ['Contact support?', 'support'],
  ['Tax or MyInvois?', 'einvoice-tax'], ['Is yield promised?', 'yield'], ['Shariah-compliant?', 'shariah'],
  ['What can you do? Can you move money?', 'zeke'],
];

/** Other words people use, and the other three languages. */
const OTHER = [
  ['is my money safe with you?', 'money-safe'], ['can you freeze my account', 'freeze-or-take'], ['what happens if you go bankrupt?', 'shutdown'],
  ['is splashz regulated?', 'licence'], ['my phone was stolen, what now?', 'lost-access'],
  ['can I see my private key', 'private-key'], ['how do I save my passkey to google?', 'private-key'], ['can I connect gmail too?', 'second-sign-in'], ['are you safe against quantum computers?', 'post-quantum'], ['how can I make my account safer?', 'security-watch'], ['how do I choose my splashz name?', 'splashz-name'], ['how long will verification take?', 'kyb-time'],
  ['why was my business rejected?', 'kyb-rejected'], ['can I send usdc from my exchange?', 'from-exchange'], ['do you take TRC20?', 'usdt-tron'],
  ['can I top up with a credit card?', 'card-bank-topup'], ['I sent it on the wrong chain', 'wrong-network'], ['why is my money held?', 'held-money'],
  ['how do I add my own wallet?', 'saved-wallets'], ['how long does a transfer take?', 'timing'], ['can I pay my supplier to their bank?', 'bank-supplier'],
  ['can I get a refund?', 'cancel'], ['can I pay everyone at once?', 'pay-many'], ['how much do you charge?', 'cost'],
  ['is there a discount for high volume?', 'volume'], ['who pays gas?', 'gas'], ['I want to talk to a human', 'support'],
  ['is there a notice period?', 'redeem'], ['how long to redeem USDY?', 'redeem'], ['what is Bulan?', 'treasury-bulan'],
  ['how do I download my history?', 'export'], ['where are my receipts?', 'statements'], ['what are the team roles?', 'roles'],
  ['Adakah wang saya selamat?', 'money-safe'], ['Berapa caj Splashz?', 'cost'], ['Bagaimana saya tambah wang?', 'add-money'],
  ['Apa itu USDC?', 'what-is-usdc'], ['Siapa boleh guna Splashz?', 'who-can-use'], ['Berapa lama masa diambil?', 'timing'],
  ['Boleh saya batalkan pembayaran?', 'cancel'], ['Negara mana yang disokong?', 'countries'], ['Bagaimana hubungi sokongan?', 'support'],
  ['Apakah uang saya aman?', 'money-safe'], ['Berapa biayanya?', 'cost'], ['Bagaimana cara membayar pemasok?', 'pay-supplier'],
  ['Apakah saya perlu SUI?', 'gas'], ['Berapa lama proses verifikasi?', 'kyb-time'], ['Apakah halal?', 'shariah'],
  ['我的钱安全吗？', 'money-safe'], ['费用是多少？', 'cost'], ['怎么充值？', 'add-money'], ['谁可以使用Splashz？', 'who-can-use'],
  ['可以取消付款吗？', 'cancel'], ['支持哪些国家？', 'countries'], ['怎么联系客服？', 'support'], ['有月费吗？', 'monthly-fee'],
];

test('the sheet has about sixty entries, each asked in four languages', () => {
  assert.ok(HELP.length >= 55, `${HELP.length} entries`);
  assert.equal(new Set(HELP.map((e) => e.id)).size, HELP.length);
  for (const entry of HELP) {
    for (const lang of ['en', 'ms', 'id', 'zh']) assert.ok(entry.q[lang].length > 0, `${entry.id} ${lang}`);
  }
});

test('all 45 audit questions, and other ways of asking, reach the right entry', () => {
  assert.equal(AUDIT.length, 45);
  const missed = [...AUDIT, ...OTHER]
    .map(([q, id]) => [q, id, matchHelp(q)?.id ?? null])
    .filter(([, id, got]) => got !== id);
  assert.deepEqual(missed, []);
});

test('an instruction to move money is not answered from the sheet', () => {
  for (const text of ['pay Acme 500 USDC', 'send 200 usdc to Manila Parts', 'Approve invoice inv_demo_acme_5000']) {
    assert.equal(matchHelp(text, { moneyMoving: true }), null, text);
  }
});

async function ask(message) {
  const { runOxwalAgent } = await import('../lib/agent/oxwal.ts');
  const events = [];
  for await (const event of runOxwalAgent({ forceLocal: true, message })) events.push(event);
  return { said: events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), events };
}

test('with no model, every audit question gets the sheet, never the off-topic line', async () => {
  for (const [question, id] of [...AUDIT, ...OTHER]) {
    const { said } = await ask(question);
    const expected = helpEntry(id).answer(await helpFacts({ message: question }));
    // Zeke may first state what he cannot do (balances, receipts, payments);
    // the sheet's answer is what follows, whole.
    assert.ok(said.endsWith(expected), `${question}: ${said}`);
    assert.doesNotMatch(said, /focus on business/, question);
  }
  assert.equal((await ask('Can I pay many at once?')).said, helpEntry('pay-many').answer(await helpFacts()));
});

test('a question about holidays or a hotel is not turned away', async () => {
  for (const question of ['Do payments work on public holidays?', 'Can I pay a hotel?']) {
    assert.doesNotMatch((await ask(question)).said, /focus on business/, question);
  }
});

test('Zeke says the price the site says, with no fee config, fees off and on', async () => {
  const before = process.env.FEES_ENABLED;
  try {
    for (const value of [undefined, 'false', 'true']) {
      if (value === undefined) delete process.env.FEES_ENABLED;
      else process.env.FEES_ENABLED = value;
      const { schedule, feesOn } = await publicPrices();
      const site = named(pricingLine(schedule, { feesOn }));
      assert.equal((await helpFacts()).priceLine, site);
      assert.ok((await ask('What does it cost?')).said.includes(site), String(value));
    }
  } finally {
    if (before === undefined) delete process.env.FEES_ENABLED;
    else process.env.FEES_ENABLED = before;
  }
});

test('the amount in a question is read, not guessed', () => {
  assert.equal(amountIn('Fee on 5,000 USDC to a Sui wallet?'), 5_000_000_000n);
  assert.equal(amountIn('biaya kirim 5.000 USDC'), 5_000_000_000n);
  assert.equal(amountIn('what about 5k usd'), 5_000_000_000n);
  assert.equal(amountIn('how long does it take?'), null);
});

test('help.ts types no fee, limit or network', async () => {
  const source = (await readFile(new URL('../content/help.ts', import.meta.url), 'utf8'))
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '')
    // Question wordings and patterns are how people ask, not what we claim.
    .replace(/^\s*(en|ms|id|zh|keys|q):.*$/gm, '');
  assert.doesNotMatch(source, /\d+(\.\d+)?\s?%|\d[\d,.]*\s?USDC\b|USDC\s\d|\b\d{1,3}(,\d{3})+\b/, 'a typed figure');
});

test('the answers carry only the facts they are given', async () => {
  const facts = await helpFacts();
  const fake = {
    ...facts,
    origins: [{ token: 'AAA', chain: 'Chainone' }],
    limits: { perPayment: 'LIMIT-P', daily: 'LIMIT-D', monthly: 'LIMIT-M', days: 'DAYS' },
  };
  assert.match(helpEntry('limits').answer(fake), /LIMIT-P.*LIMIT-D.*LIMIT-M.*DAYS/);
  assert.match(helpEntry('networks').answer(fake), /AAA.*Chainone/);
});

test('an undecided entry only says it is not settled and offers Support', async () => {
  const facts = await helpFacts();
  const undecided = HELP.filter((e) => e.status === 'undecided').map((e) => e.id).sort();
  assert.deepEqual(undecided, ['card-bank-topup', 'countries', 'kyb-time', 'monthly-fee', 'shariah', 'shutdown']);
  for (const id of undecided) {
    const answer = helpEntry(id).answer(facts);
    assert.match(answer, /not settled/, id);
    assert.ok(answer.includes(facts.supportEmail), id);
  }
  const { events } = await ask('Is there a monthly fee?');
  assert.ok(events.some((e) => e.type === 'help' && e.support), 'the ticket is filled in');
});

test('no answer uses a banned word, and none claims MYRC is Shariah compliant', async () => {
  const facts = await helpFacts({ message: '5,000 USDC' });
  const banned = /on-chain|licensed|attestation|for free|zero fee|non-custodial|2 of 3|\bdemo\b|anonymous|untraceable|testnet|coming soon|[\u2013\u2014]/i;
  for (const entry of HELP) {
    const answer = entry.answer(facts).replace(REQUIRED_HONESTY_SENTENCE, '');
    assert.doesNotMatch(answer, banned, entry.id);
    assert.doesNotMatch(answer, /MYRC[^.]*Shariah/i, entry.id);
  }
});

test('the completion-claim guard leaves every answer as it is', async () => {
  const { guardCompletionClaims } = await import('../lib/agent/oxwal.ts');
  const facts = await helpFacts();
  for (const entry of HELP) {
    const answer = entry.answer(facts);
    assert.equal(guardCompletionClaims(answer, { level: 'topic', prepared: false }).replaced, false, entry.id);
  }
});

test('the route limits how often and how long, and the ticket list is the session\u2019s own', async () => {
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const route = await read('app/api/oxwal/route.ts');
  assert.match(route, /RATE_LIMITS\.copilotChatUser/);
  assert.match(route, /message\.length > OXWAL_HISTORY_TURN_MAX_CHARS/);
  assert.ok(route.indexOf('message.length >') < route.indexOf('runOxwalAgent({'), 'refused before Zeke runs');
  const tickets = await read('app/api/support/tickets/route.ts');
  assert.match(tickets, /listSupportTickets\(accountCheck\.account\.orgId\)/);
  // The filled-in ticket never travels in the address bar.
  const card = await read('components/oxwal/ThreadView.tsx');
  assert.match(card, /href="\/dashboard\/customer-service"/);
});
