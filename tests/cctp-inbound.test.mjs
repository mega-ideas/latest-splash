import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { EVM_BURN_CHAINS, EvmBurnError, TOKEN_MESSENGER_V2 } from '../lib/funding/cctp-evm-burn.ts';
import { readInboundBurn, suiTopUpBurn } from '../lib/funding/cctp-inbound.ts';
import { planFunding } from '../lib/payments/cctp.ts';

const WALLET = `0x${'ab'.repeat(32)}`;
const plan = (source, amount = '1000', speed = 'STANDARD') => planFunding({ source, asset: 'USDC', amount, destination: WALLET, speed });

// Circle's own answer for a real Base to Sui burn (nonce lookup, 19 Dec 2026).
const iris = JSON.parse(fs.readFileSync(new URL('./fixtures/iris-base-to-sui-message.json', import.meta.url), 'utf8')).messages;
const REAL_RECIPIENT = '0xf92ad8000869040935d2ed312845006127adc1b01084eaf73e99abad9603f8d4';

test('a top-up burn from Base: exact approval, then a burn only the business wallet on Sui can receive', () => {
  const p = plan('BASE');
  const b = suiTopUpBurn('BASE', p.amountMinor, p.cctp);
  assert.equal(b.chainId, 8453);
  assert.equal(b.chainIdHex, '0x2105');
  assert.equal(b.amountMinor, '1000000000');
  assert.equal(b.approve.to, EVM_BURN_CHAINS.BASE.usdc);
  assert.equal(b.burn.to, TOKEN_MESSENGER_V2);
  const words = b.burn.data.slice(10).match(/.{64}/g);
  assert.equal(Number(`0x${words[1]}`), 8, 'Sui is domain 8');
  assert.equal(`0x${words[2]}`, WALLET, 'the mint recipient is the wallet, all 32 bytes');
  assert.equal(words[4], '0'.repeat(64), 'anyone may relay the mint');
  assert.equal(BigInt(`0x${words[5]}`), 0n, 'standard transfer: Circle may take nothing');
  assert.doesNotThrow(() => JSON.stringify(b));
});

test('a burn that would not mint on Sui, or that someone could hold hostage, is refused', () => {
  const p = plan('BASE');
  assert.throws(() => suiTopUpBurn('BASE', p.amountMinor, { ...p.cctp, destinationDomain: 0 }), /does not mint on Sui/);
  assert.throws(() => suiTopUpBurn('BASE', p.amountMinor, { ...p.cctp, destinationCaller: `0x${'11'.repeat(32)}` }), /destination caller/);
  assert.throws(() => suiTopUpBurn('BASE', p.amountMinor, { ...p.cctp, mintRecipient: `0x${'0'.repeat(64)}` }), /zero address/);
  assert.throws(() => suiTopUpBurn('SOLANA', p.amountMinor, plan('SOLANA').cctp), EvmBurnError);
  assert.throws(() => suiTopUpBurn('ARBITRUM', p.amountMinor, p.cctp), EvmBurnError);
});

test("Circle's real message is read: a third party's destination caller, another wallet and another chain are all named", () => {
  // That burn named a destination caller (a third party relays it), so it is not one Splash would have built.
  assert.deepEqual(readInboundBurn(iris, { sourceChain: 'BASE', wallet: REAL_RECIPIENT, maxFeeMinor: 1_000_000n }), { state: 'mismatch', reason: 'the message names a destination caller' });
  assert.equal(readInboundBurn(iris, { sourceChain: 'BASE', wallet: WALLET, maxFeeMinor: 0n }).state, 'mismatch', 'not this wallet');
  assert.match(readInboundBurn(iris, { sourceChain: 'ETHEREUM', wallet: REAL_RECIPIENT, maxFeeMinor: 1_000_000n }).reason, /another chain/);
});

test('an unattested message is pending, and a relayable one within the fee bound is complete', () => {
  assert.deepEqual(readInboundBurn([{ message: '0x', attestation: 'PENDING', status: 'pending_confirmations' }], { sourceChain: 'BASE', wallet: WALLET, maxFeeMinor: 0n }), { state: 'pending' });
  assert.equal(readInboundBurn([], { sourceChain: 'BASE', wallet: WALLET, maxFeeMinor: 0n }).state, 'mismatch');

  // The real message with its destination caller zeroed (bytes 108..140 of the header).
  const real = iris[0];
  const open = `${real.message.slice(0, 2 + 108 * 2)}${'0'.repeat(64)}${real.message.slice(2 + 140 * 2)}`;
  const ok = readInboundBurn([{ ...real, message: open }], { sourceChain: 'BASE', wallet: REAL_RECIPIENT, maxFeeMinor: 1_000_000n });
  assert.equal(ok.state, 'complete');
  assert.equal(ok.mintsMinor, 119_484_465n, 'what the real mint delivered on Sui');
  assert.equal(ok.burnedMinor - ok.mintsMinor, 15_535n, "Circle's fee on the real mint");
  assert.equal(ok.burner, '0xc1062b7c5dc8e4b1df9f200fe360cdc0ed6e7741');
  assert.match(readInboundBurn([{ ...real, message: open }], { sourceChain: 'BASE', wallet: REAL_RECIPIENT, maxFeeMinor: 0n }).reason, /higher fee than planned/);
});
