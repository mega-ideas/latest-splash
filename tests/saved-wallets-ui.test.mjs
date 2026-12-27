import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { moneyOutLine, ownWithdrawalLine, timeLeft } from '../lib/wallet-page/labels.ts';
import { SECTION_ORDER } from '../lib/wallet-page/phone.ts';

/**
 * The saved wallet screens (migration 0106). What each rule does is tested on
 * the server (saved-wallets, own-wallet-withdrawals, deposit-returns); this
 * checks that the screens ask for it: a saved wallet first, the amounts before
 * the withdrawal, one key per quote, and the passkey before a change.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const ui = (name) => code(read(`components/wallet/${name}.tsx`));
const between = (text, from, to) => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `${from} … ${to}`);
  return text.slice(a, b);
};

test('withdraw: only a saved wallet that is ready can be chosen, and no address is typed', () => {
  const w = ui('WithdrawToWallet');
  assert.match(w, /const ready = wallets\.filter\(\(w\) => w\.moneyOut\?\.state === 'ready'\)/);
  assert.match(w, /\{ready\.map\(\(w\) => \(\s*<button/, 'the choice lists the ready ones only');
  assert.match(w, /<NotReady wallets=\{waiting\} \/>/, 'the others are shown with their reason');
  assert.doesNotMatch(w, /<TextInput[^>]*address/i);
  assert.doesNotMatch(w, /body: \{[^}]*(address|destination|recipient)/, 'the server is told which saved wallet, never an address');
});

test('withdraw: what is sent is the quote that was shown, under a key made with that quote; any change drops both', () => {
  const w = ui('WithdrawToWallet');
  const quote = between(w, 'async function getQuote()', 'async function send()');
  assert.match(quote, /setQuote\(answer\.body\.quote\);\s*setKey\(newKey\('own'\)\);/);
  const send = between(w, 'async function send()', 'function restart()');
  assert.match(send, /if \(!quote \|\| !key\) return;/);
  assert.match(send, /key, body: \{ sourceId: quote\.sourceId, amountMinor: quote\.amountMinor \}/);
  assert.doesNotMatch(send, /newKey/, 'pressing again after a lost answer is the same withdrawal');
  const failed = between(send, 'if (!answer.ok) {', '}');
  assert.doesNotMatch(failed, /drop\(\)|setKey/, 'a failed send keeps the key');
  assert.match(between(w, 'function drop()', 'async function getQuote()'), /setQuote\(null\);\s*setKey\(null\);/);
  assert.match(w, /setAmount\(e\.target\.value[^;]*\); drop\(\);/);
  assert.match(w, /setWalletId\(w\.id\); drop\(\);/);
  assert.match(w, /Network fee on Sui/);
  assert.match(w, /<Address value=\{quote\.destination\} \/>/, 'the whole address is shown with the amounts');
});

test('the stablecoin launch shows and reads no bank part of Withdraw', () => {
  const w = ui('Withdraw');
  assert.match(w, /useLaunchScope\(\) === 'stablecoin' \? <WalletOnly/);
  const only = between(w, 'function WalletOnly(', 'function EveryWay(');
  assert.doesNotMatch(only, /useLoad|\/api\/|[Bb]ank|Bsc|RouteSetup/);
  assert.match(only, /<WithdrawToWallet /);
  assert.match(ui('FundingSources'), /useLaunchScope\(\)/, 'nor a bank account to add');
});

test('add funds: a saved wallet comes first, then the address; an exchange is told to go through it', () => {
  const add = ui('AddFunds');
  assert.match(add, /Is the money at an exchange\? Withdraw it to your own saved wallet first, then send it from that wallet\. Money sent here straight from an exchange is held\./);
  const sui = add.slice(add.indexOf('<FromSavedWallet family="SUI"'));
  assert.match(sui, /\{from \? \([\s\S]*funding\.channels\.wallet\.address[\s\S]*<AddressQr/, 'the address and its QR code only once there is a saved wallet');
  assert.match(add, /<FromSavedWallet family="EVM"/);
  assert.match(add, /channel === 'cctp'\) return \{[^}]*sourceId: evmSourceId/);
  const near = ui('NearTopUp');
  assert.match(near, /<FromSavedWallet key=\{family\}/);
  assert.match(near, /refundTo/);
  assert.doesNotMatch(near, /<TextInput[^>]*refund/i, 'the wallet money goes back to is picked, not typed');
});

test('a Circle top-up stops on another wallet before anything is allowed or sent', () => {
  const c = ui('CctpTopUp');
  const check = c.indexOf('from.toLowerCase() !== savedFrom.address.toLowerCase()');
  assert.ok(check > 0);
  for (const later of ["method: 'wallet_switchEthereumChain'", 'data: burn.approve.data', 'data: burn.burn.data']) assert.ok(c.indexOf(later) > check, later);
  assert.match(c.slice(check, check + 700), /return;/);
  assert.match(c, /if \(!savedFrom \|\|/, 'and when the top-up names none');
});

test('saving, allowing and removing go through the passkey; stopping money out does not need one', () => {
  const s = ui('SavedWallets');
  assert.equal([...s.matchAll(/usePasskeyConfirm</g)].length, 3);
  assert.match(s, /allow\.ask\(\{ url: `\$\{url\}\/approve` \}\)/);
  assert.match(s, /remove\.ask\(\{ url, method: 'DELETE' \}\)/);
  assert.match(s, /step\.ask\(\{ url: '\/api\/wallet\/funding\/sources'/);
  assert.match(between(s, 'async function stop()', 'const verified'), /\/approve`, \{ method: 'DELETE' \}/);
  assert.match(s, /look_alike_address/);
  assert.match(s, /Stop\. This may be a trick/);
  assert.match(s, /A shared contract wallet such as Safe cannot be saved/, 'a wallet that cannot be proven is said on the screen');
  const p = ui('PasskeyConfirm');
  assert.match(p, /answer\.status === 428 && body\?\.approval/);
  assert.match(p, /\.\.\.change\.body, approval: \{ id: approval\.id, signature \}/, 'the same change again, with the signature');
  assert.match(p, /\{step\.pending\.summary\}/, 'what it approves is shown first');
});

test('send it back: the owner says it is not an exchange, and the page never names the address', () => {
  const b = ui('SendBack');
  assert.match(b, /disabled=\{busy \|\| !sure\}/);
  assert.match(b, /body: \{ notAnExchange: sure \}/);
  assert.match(b, /if \(!back\.can\) return back\.why/);
  assert.match(b, /if \(!owner\) return/);
  assert.match(ui('FundingHistory'), /<SendBack /);
});

test('every route that sends money out asks the company check first, on the server', () => {
  for (const path of ['wallet/route.ts', 'wallet/quote/route.ts', 'route.ts', 'quotes/route.ts', 'deposit-address/route.ts']) {
    const post = between(`${code(read(`app/api/wallet/withdrawals/${path}`))}\n//end`, 'export async function POST', '\n//end');
    assert.match(post, /await refuseUnlessCompanyApproved\((gate\.)?route\.orgId\)/, path);
    assert.ok(post.indexOf('refuseUnlessCompanyApproved') < post.indexOf('readJsonBody('), `${path}: before anything in the request is read`);
  }
  assert.match(code(read('app/api/wallet/funding/deposits/[id]/return/route.ts')), /await refuseUnlessCompanyApproved\(/);
});

test('the list of money that arrived reads the wallet first, so money nobody reported is shown held', () => {
  const route = code(read('app/api/wallet/funding/deposits/route.ts'));
  const get = between(route, 'export async function GET', 'export async function POST');
  assert.ok(get.indexOf('await lookForArrivals(') > 0 && get.indexOf('await lookForArrivals(') < get.indexOf('listDepositsWithReturns('));
  assert.match(route, /Promise\.race\(\[syncWalletDeposits\(deps\)/, 'and the page does not wait long for it');
});

test('Saved wallets is a section of the Wallet page and of Settings, and the phone knows where it is', () => {
  assert.match(ui('WalletPage'), /<SavedWallets\b/);
  assert.match(code(read('components/settings/SettingsPage.tsx')), /<SavedWallets\b/);
  assert.ok(SECTION_ORDER.includes('saved-wallets'));
  assert.match(ui('SavedWallets'), /id="saved-wallets"/);
});

test('the words for each state, and the time left never says less than there is', () => {
  for (const state of ['ready', 'waiting', 'needs_owner', 'off', 'not_here', 'unproven']) {
    const line = moneyOutLine({ state, askedBy: null });
    assert.ok(line.state && line.note, state);
    assert.equal(line.tone === 'ok', state === 'ready', state);
  }
  assert.match(moneyOutLine({ state: 'needs_owner', askedBy: 'Aina' }).note, /^Aina asked/);
  assert.equal(timeLeft(24 * 3_600_000), '24 h');
  assert.equal(timeLeft(24 * 3_600_000 - 1), '24 h');
  assert.equal(timeLeft(3_600_000 + 61_000), '1 h 2 min');
  assert.equal(timeLeft(59 * 60_000), '59 min');
  assert.equal(timeLeft(1), 'about a minute');
  assert.equal(timeLeft(-5), 'about a minute');
  assert.equal(ownWithdrawalLine('sent').tone, 'ok');
  for (const s of ['awaiting_signatures', 'sending', 'failed', 'cancelled', 'anything else']) assert.notEqual(ownWithdrawalLine(s).tone, 'ok', s);
});
