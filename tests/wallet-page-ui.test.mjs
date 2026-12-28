import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { copyViolations } from '../scripts/copy-rules.mjs';

/**
 * v2 Phase 3, brief 5.5: what the Wallet page is made of. The behaviour behind
 * each section is tested where it lives (wallet-overview, wallet-page-*,
 * wallet-funding*, withdrawals, wallet-authority, business-wallet-*); this
 * checks the page is built from those routes and from nothing else, that it
 * binds what the person was shown to what is sent, and that it keeps the
 * brief's copy rules.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const files = readdirSync(new URL('../components/wallet/', import.meta.url)).filter((f) => /\.tsx?$/.test(f));
const all = files.map((f) => [`components/wallet/${f}`, read(`components/wallet/${f}`)]);
const joined = all.map(([, text]) => text).join('\n');

test('the page is the business wallet: balance, add funds, withdraw, funding sources, history, activity, signers, rules, migration and upgrade alerts', () => {
  const page = read('components/wallet/WalletPage.tsx');
  for (const part of ['BalanceCard', 'AddFunds', 'Withdraw', 'FundingHistory', 'FundingSources', 'WalletActivity', 'SignersCard', 'RulesCard', 'Migration', 'AlertsCard', 'SigningInbox', 'SetupWallet']) {
    assert.match(page, new RegExp(`<${part}\\b`), part);
  }
  assert.match(page, /title="Wallet"/);
  assert.match(read('app/dashboard/wallet/page.tsx'), /<WalletPage alerts=\{alerts\} \/>/);
});

test('sending moved to Transfer and USDY to Treasury: the Wallet page quotes and sends nothing itself', () => {
  assert.doesNotMatch(code(joined), /\/api\/stablecoin\/(quote|submit|allowance)|\/api\/x402|Sign & send|signWithPasskey|signWithWallet/);
  assert.doesNotMatch(code(joined), /Usdy|USDY/);
  assert.match(joined, /href="\/dashboard\/transfer"/, 'a link to Transfer, where a payment is made');
  for (const gone of ['SendUsdcDesk', 'UsdyPreview', 'FundingPlanner']) {
    assert.equal(existsSync(new URL(`../components/stablecoin/${gone}.tsx`, import.meta.url)), false, `${gone} is gone`);
  }
});

test('every call goes to a wallet route that takes the business from the session, and none names a business, a wallet or an address', () => {
  const urls = [...code(joined).matchAll(/(?:call|useLoad|fetch)(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\(\s*[`'"]([^`'"]+)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 20, `found ${urls.length} calls`);
  // The example bank rate is the public one, for a fixed amount: it says nothing about the business.
  const publicRate = '/api/quotes/preview?currency=${encodeURIComponent(currency)}&amount=1000';
  for (const url of urls.filter((u) => u !== publicRate)) assert.match(url, /^\/api\/wallet\/|^\/api\/stablecoin\/wallet$/, url);
  assert.doesNotMatch(code(joined), /body: \{[^}]*\b(orgId|accountId|walletAddress|businessWallet|address:)/, 'nothing about a business or a wallet is sent: the server knows which');
  assert.doesNotMatch(code(joined), /\?(org|orgId|account|wallet|address)=/);
});

test('the one passkey request on the Wallet page is the receiving account\'s: opening it, approving a move into the wallet, and adding or removing an owner\'s passkey on it', () => {
  const users = all.filter(([, text]) => /navigator\.credentials|\baskPasskey\(/.test(code(text))).map(([path]) => path);
  assert.deepEqual(users, ['components/wallet/ReceivingAccount.tsx']);
  const r = code(read('components/wallet/ReceivingAccount.tsx'));
  const posts = [...r.matchAll(/call(?:<[^(]*>)?\(\s*[`'"]([^`'"]+)[`'"][^)]*\bassertion\b/g)].map((m) => m[1]);
  assert.deepEqual(posts.sort(), ['/api/wallet/funding/intents/${encodeURIComponent(id)}/near/move', '/api/wallet/funding/receiving', '/api/wallet/funding/receiving/keys/${encodeURIComponent(id)}'].sort());
  assert.doesNotMatch(r, /navigator\.credentials/, 'asked through the one shared helper');
  const helper = code(read('lib/auth/ask-passkey.ts'));
  assert.match(helper, /userVerification: 'required'/);
  // Splash holds no browser id for a passkey, and naming a wrong one makes the browser offer none. That only the
  // account's own passkey counts is the server's check (tests/funding-receiving.test.mjs, 'bad_assertion').
  assert.doesNotMatch(helper, /allowCredentials/);
});

test('a withdrawal binds what was shown to what is sent, and a retry is the same withdrawal', () => {
  const w = read('components/wallet/Withdraw.tsx');
  assert.match(w, /acceptedReceiveMinor: quote\.receiveMinor, maxFeeMinor: quote\.maxFeeMinor/, 'the fee shown is the fee signed and the least received is the amount shown');
  assert.match(w, /newKey\('wd'\)/);
  assert.doesNotMatch(code(w), /if \(!key\) setKey/, 'a key made once for the whole page session would be reused by the next withdrawal');
  assert.match(code(w), /setQuote\(answer\.body\.quote\);\s*setKey\(newKey\('wd'\)\)/, 'each quote is one attempt with its own key; a retry of the same quote keeps it');
  assert.match(code(w), /setRequest\(answer\.body\?\.request \?\? null\);[\s\S]{0,80}setKey\(null\)/, 'the key is cleared once a withdrawal was created');
  assert.match(w, /created === false/, 'an answer that is the earlier withdrawal says so');
  assert.match(w, /\r?\n\s+key,\r?\n/, 'the key goes as the Idempotency-Key');
  assert.doesNotMatch(code(w), /contentHash|walrusBlobId/, 'the audit bundle is the server’s to make');
  assert.match(w, /Leaves your wallet at most/);
});

test('a top-up is made only at a quote the person was shown, with one key per attempt', () => {
  const a = read('components/wallet/AddFunds.tsx');
  assert.match(a, /acceptedArrivesMinMinor: quote\.arrivesMinMinor/);
  assert.match(a, /if \(!quote \|\| !key\.current\) return;/);
  assert.match(a, /if \(!key\.current\) key\.current = newKey\('top'\)/);
  assert.match(a, /id="af-amount"[^>]*onChange=\{[^}]*key\.current = null/, 'changing the amount ends the attempt, so a stale key is never reused for another amount');
  assert.match(a, /Splashz adds none to a top-up/, 'a partner’s or network’s fee is theirs and is never marked up');
  // A link a partner gives is followed only if it is https or a path on this site.
  assert.match(a, /protocol === 'https:'/);
  assert.match(a, /startsWith\('\/'\) && !url\.startsWith\('\/\/'\)/);
});

test('a bank is added by an owner and checked against the company’s own name; a card is never typed in', () => {
  const s = read('components/wallet/FundingSources.tsx');
  assert.match(s, /Name on the account/);
  assert.match(s, /Only the last four digits are kept/);
  assert.doesNotMatch(code(s), /cardNumber|\bcvv\b|\bcvc\b/i);
  const route = read('components/wallet/RouteSetup.tsx');
  assert.match(route, /1 USDC test deposit/);
  assert.match(route, /status === 'verified'/);
});

test('staff migration: owners and the person in charge sign off with their own passkey, and nobody is offered a move the server would refuse', () => {
  const m = read('components/wallet/Migration.tsx');
  assert.match(m, /signApprovalWithPasskey\(passkey, pending\.message\)/, 'what is signed is the statement that was shown');
  assert.match(m, /migrationRows\(members, viewer\)/);
  assert.match(m, /Sign off their move/);
  assert.match(m, /PersonInCharge/);
  assert.match(m, /you\.authority === 'owner' \? <PersonInCharge/, 'only an owner appoints');
});

test('the sign-off statement is shown in full before the approver signs it, and says what it covers', () => {
  const m = read('components/wallet/Migration.tsx');
  assert.match(m, /\{pending\.message\}/, 'the statement the server wrote (the full From and To) is on screen');
  assert.match(m, /whatever the wallet holds/, 'the sign-off is not for an amount: it covers whatever the wallet holds when it is used');
  assert.doesNotMatch(m, /signApprovalWithPasskey\(passkey, made\./, 'nothing is signed straight from the prepare answer');
});

test('the signing screens decode on the device, and a wallet change reads in plain words', () => {
  const inbox = read('components/wallet/SigningInbox.tsx');
  // The inbox signs through WalletSignPanel: the same SignPanel, with the passkey set up in place when it is missing.
  assert.match(inbox, /<WalletSignPanel/);
  assert.match(read('components/wallet/WalletSignPanel.tsx'), /<SignPanel [^>]*onNeedPasskey=/);
  assert.match(inbox, /r\.you\.mustSign && !r\.you\.signed/);
  const panel = read('components/transfer/SignPanel.tsx');
  assert.match(panel, /reviewOnDevice\(/);
  assert.match(panel, /signingItems\(/);
  assert.match(panel, /Transaction code/);
});

test('every control has a visible label, one height, and a name for assistive technology', () => {
  for (const [name, text] of all) {
    assert.doesNotMatch(code(text), /<input\b(?![^>]*type="checkbox")|<select\b|<textarea\b/, `${name}: a control made by hand`);
  }
  assert.match(read('components/wallet/parts.tsx'), /aria-label=\{label\}/);
  assert.match(read('components/wallet/SetupWallet.tsx'), /<fieldset/);
  assert.doesNotMatch(joined, /placeholder-only|aria-hidden="false"/);
});

test('no coral, Demo, Coming soon, testnet, licence claim, grid or unsigned partner name on the page, and the copy rules hold', () => {
  for (const [name, text] of all) {
    const body = code(text);
    assert.doesNotMatch(body, /E39774|coral|\bDemo\b|\bDEMO\b|Coming soon|testnet|bg-grid|grid-background/i, name);
    assert.doesNotMatch(body, /\b(Hata|Fiuu|PDAX|DurianPay|Halliday|Stripe|TransFi|Bridge|Elliptic|Chainalysis|Sumsub)\b/, `${name} names a partner that is not signed`);
    assert.deepEqual(copyViolations(name, text), [], name);
  }
  // The network line under the title is gone (Sky, 20 Dec 2026): the page says Live or Not live yet instead.
  const page = code(read('components/wallet/WalletPage.tsx'));
  assert.doesNotMatch(page, /explorerNetwork|kicker=/);
  assert.match(page, /\{live \? 'Live' : 'Not live yet'\}/);
});

test('an unavailable chain and a switched-off wallet each say so, and nothing is shown that was not read', () => {
  const page = read('components/wallet/WalletPage.tsx');
  assert.match(page, /walletState === 'off'/);
  assert.match(page, /walletState === 'unavailable'/);
  assert.match(page, /Splashz could not reach the chain to read your wallet\. Nothing was changed\./);
  const balance = read('components/wallet/BalanceCard.tsx');
  assert.match(balance, /overview\.balanceError/);
  assert.match(balance, /\{b \? <>\{whole\}[\s\S]{0,260}: 'Not available'\}/, 'an unreadable balance is "Not available", never zero');
  assert.match(balance, /formatUsdc\(BigInt\(b\.availableMinor\)\)/, 'what can be spent is still shown on its own');
});

test('the old link for upgrade alerts lands on Team & rules in Settings, where a rule is given, changed and taken back (brief 5.9)', () => {
  const redirect = read('app/dashboard/settings/spending-rules/page.tsx');
  assert.match(redirect, /redirect\('\/dashboard\/settings#rules'\)/);
  assert.match(read('components/wallet/RulesCard.tsx'), /id="spending-rules"/, 'the wallet still shows the rules summary');
});

test('the rules card shows the rules and sends an owner to Settings, which now gives, changes and takes back a rule', () => {
  const r = code(read('components/wallet/RulesCard.tsx'));
  assert.match(r, /href="\/dashboard\/settings#rules"/);
  assert.doesNotMatch(r, /Ask Splashz? support to (reissue|take)/, 'an owner reissues and takes back rules in Settings');
  assert.ok(existsSync(new URL('../components/settings/RulesSection.tsx', import.meta.url)), 'Settings has the screen the card points to');
});
test('setup is one guide and one step at a time: the passkey set up in a dialog on the step, every wallet step signed in the step', () => {
  const page = read('components/wallet/WalletPage.tsx');
  // No step bar (Sky, 20 Dec 2026): a business with no wallet sees one button, which opens the guide in the shared accessible Modal.
  assert.doesNotMatch(code(page), /JadeStepper|Step \$\{|AddUsdcNext/);
  assert.match(page, /<WalletSetup step=\{setupStepOf\(o\)\} owner=\{owner\} onChanged=\{changed\} \/>/);
  assert.match(page, /<Modal open=\{open\} onClose=\{close\} title=\{GUIDE_PAGES\[page\]\} eyebrow="Wallet guide" side>/);
  assert.match(page, /<PrimaryButton type="button" onClick=\{onStart\}/, 'the guide starts the step the business is on');
  for (const step of ['<OpenBusinessAccount ', '<VerifyBusinessAccount ', '<SetupWallet ', '<FinishWallet ']) assert.match(page, new RegExp(step), step);
  assert.match(page, /<SigningInbox onChanged=\{changed\} skip=\{SETUP_PURPOSES\} \/>/, 'the steps shown in place are not listed a second time');
  // Nothing in the setup sends the person somewhere else to finish a step.
  for (const f of ['WalletPage', 'OpenBusinessAccount', 'SetupWallet', 'FinishWallet', 'WalletSignPanel', 'SigningInbox']) {
    const body = code(read(`components/wallet/${f}.tsx`));
    assert.doesNotMatch(body, /in Settings|under Needs your signature|settings\/security/, f);
  }
  const passkeyUsers = all.filter(([, text]) => /usePasskeyDialog\(/.test(text)).map(([path]) => path).sort();
  assert.deepEqual(passkeyUsers, ['components/wallet/OpenBusinessAccount.tsx', 'components/wallet/SetupWallet.tsx', 'components/wallet/WalletSignPanel.tsx']);
  // The dialog is the Security page's own set-up and restore, in the shared accessible Modal.
  const dialog = read('components/auth/PasskeyDialog.tsx');
  assert.match(dialog, /<Modal open=\{isOpen\} onClose=\{onClose\}/);
  assert.match(dialog, /<PasskeyEnrolment inDialog onEnrolled=\{onEnrolled\} \/>/);
  assert.match(read('app/dashboard/settings/security/page.tsx'), /<PasskeyEnrolment \/>/, 'the Security page keeps managing the passkey');
  // A missing passkey never skips the signature: the panel opens the dialog and stops; the person signs with their own tap after.
  const panel = code(read('components/transfer/SignPanel.tsx'));
  assert.match(panel, /if \(!passkey && onNeedPasskey\) \{\s*onNeedPasskey\(\);\s*return;\s*\}/);
  assert.match(panel, /signWithPasskey\(passkey, reviewed\.transactionBytes\)/);
});

test('owners read what a lost passkey means before they lose one, by how many signatures their wallet needs', async () => {
  const { lostPasskey } = await import('../lib/wallet-page/lost-passkey.ts');
  const of = (threshold, ...weights) => lostPasskey({ threshold, totalWeight: weights.reduce((a, b) => a + b, 0), members: weights.map((weight) => ({ weight })) });
  // Two owners sign by default, so one or two owners cannot lose a passkey, and three can.
  assert.equal(of(1, 1).safe, false);
  assert.equal(of(2, 1, 1).safe, false);
  assert.equal(of(2, 1, 1, 1).safe, true);
  // Losing the owner whose signature counts most must still leave enough.
  assert.equal(of(3, 2, 1, 1).safe, false);
  assert.equal(of(2, 2, 1, 1).safe, true);
  assert.match(of(1, 1).text, /^If your passkey is lost, no money can leave this wallet again, and Splashz cannot bring the passkey back\./);
  assert.match(of(2, 1, 1).text, /^If one of these passkeys is lost/);
  assert.match(read('components/wallet/SignersCard.tsx'), /lost\.safe \? 'plain' : 'warn'/);
  // With backup keys (lib/wallet/key-plan.ts) the keys that are left replace a lost one, and the note says where.
  const kept = (threshold, owners, backups) => lostPasskey({ threshold, totalWeight: [...owners, ...backups].reduce((a, b) => a + b, 0), members: owners.map((weight) => ({ weight })), backups });
  assert.equal(kept(2, [2], [1, 1]).safe, true);
  assert.match(kept(2, [2], [1, 1]).text, /Lost or changed key/);
  assert.equal(kept(2, [1, 1], [1]).safe, true);
  // One owner with one backup key is not safe: that key alone can do nothing, on purpose.
  assert.equal(kept(2, [2], [1]).safe, false);
  assert.match(kept(2, [2], [1]).text, /Make a spare key too/);
});
