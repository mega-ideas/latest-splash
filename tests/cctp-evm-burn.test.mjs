import assert from 'node:assert/strict';
import test from 'node:test';

import { APPROVE_SELECTOR, buildEvmBurnCalls, DEPOSIT_FOR_BURN_SELECTOR, EVM_BURN_CHAINS, EvmBurnError, TOKEN_MESSENGER_V2 } from '../lib/funding/cctp-evm-burn.ts';
import { evmChecksumHolds, FUNDING_CHAINS, planFunding, SUI_CCTP_DOMAIN } from '../lib/payments/cctp.ts';

// A real burn on Base mainnet, block 72187184 (read 2026-12-19 from a public
// node): tx 0x0601b511554cc3f91ff3351a1e3f744b21f4fe6c81e2870bc512b68cac44e731,
// sent to TokenMessengerV2. 79.264278 USDC to Ethereum, standard transfer.
const REAL_BURN_INPUT =
  '0x8e0250ee' +
  '0000000000000000000000000000000000000000000000000000000004b97a16' +
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '000000000000000000000000532d9a1afc67fd3d72382a7e9218e89b8e55cea5' +
  '000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913' +
  '000000000000000000000000532d9a1afc67fd3d72382a7e9218e89b8e55cea5' +
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '00000000000000000000000000000000000000000000000000000000000007d0';
const PADDED = '0x000000000000000000000000532d9a1afc67fd3d72382a7e9218e89b8e55cea5';
const realBurn = { sourceDomain: 6, destinationDomain: 0, mintRecipient: PADDED, mintRecipientBase58: null, destinationCaller: PADDED, minFinalityThreshold: 2000, maxFeeMinor: 0n };

const SUI_WALLET = `0x${'00ea18889868519abd2f238966cab9875750bb2859ed3a34debec37781520138'}`;

test('the burn calldata is, byte for byte, a real burn that Circle accepted on Base', () => {
  const calls = buildEvmBurnCalls({ chain: 'BASE', amountMinor: 79_264_278n, burn: realBurn });
  assert.equal(DEPOSIT_FOR_BURN_SELECTOR, '0x8e0250ee');
  assert.equal(calls.burn.data, REAL_BURN_INPUT);
  assert.equal(calls.burn.to, TOKEN_MESSENGER_V2);
  assert.equal(calls.burn.chainId, 8453);
  assert.equal(calls.burn.value, '0x0');
});

test('the approval is for the amount burned and no more, to Circle, on the USDC token', () => {
  const calls = buildEvmBurnCalls({ chain: 'BASE', amountMinor: 79_264_278n, burn: realBurn });
  assert.equal(APPROVE_SELECTOR, '0x095ea7b3');
  assert.equal(calls.approve.to, EVM_BURN_CHAINS.BASE.usdc);
  assert.equal(calls.approve.data, `0x095ea7b3${'28b5a0e9c621a5badaa536219b3a228c8168cf5d'.padStart(64, '0')}${(79_264_278n).toString(16).padStart(64, '0')}`);
  assert.equal(calls.approve.value, '0x0');
});

test('a planned top-up from Base mints to the Splash wallet on Sui and nowhere else', () => {
  const plan = planFunding({ source: 'BASE', asset: 'USDC', amount: '1000', destination: SUI_WALLET, speed: 'STANDARD' });
  assert.equal(plan.available, true);
  const calls = buildEvmBurnCalls({ chain: 'BASE', amountMinor: plan.amountMinor, burn: plan.cctp });
  const words = calls.burn.data.slice(10).match(/.{64}/g);
  assert.equal(words.length, 7);
  assert.equal(BigInt(`0x${words[0]}`), 1_000_000_000n);
  assert.equal(Number(BigInt(`0x${words[1]}`)), SUI_CCTP_DOMAIN);
  assert.equal(`0x${words[2]}`, SUI_WALLET, 'the mint recipient is the business wallet');
  assert.equal(`0x${words[3].slice(24)}`, EVM_BURN_CHAINS.BASE.usdc.toLowerCase());
  assert.equal(BigInt(`0x${words[5]}`), 0n, 'a standard transfer lets Circle take nothing');
  assert.equal(Number(BigInt(`0x${words[6]}`)), 2000);
});

test('every listed chain has a checksummed token, a chain id, and the planner’s domain', () => {
  assert.ok(evmChecksumHolds(TOKEN_MESSENGER_V2.slice(2)));
  for (const [chain, facts] of Object.entries(EVM_BURN_CHAINS)) {
    assert.ok(evmChecksumHolds(facts.usdc.slice(2)), chain);
    assert.ok(Number.isInteger(facts.chainId) && facts.chainId > 0, chain);
    assert.equal(FUNDING_CHAINS[chain].addressFormat, 'EVM', chain);
  }
  assert.equal(new Set(Object.values(EVM_BURN_CHAINS).map((f) => f.chainId)).size, 6);
});

test('a burn that does not fit is refused, not signed', () => {
  const ok = { chain: 'BASE', amountMinor: 1_000_000n, burn: { ...realBurn, destinationDomain: SUI_CCTP_DOMAIN, mintRecipient: SUI_WALLET } };
  assert.doesNotThrow(() => buildEvmBurnCalls(ok));
  const bad = [
    { ...ok, chain: 'SOLANA' },
    { ...ok, chain: 'LINEA' },
    { ...ok, chain: 'ETHEREUM' },
    { ...ok, amountMinor: 0n },
    { ...ok, burn: { ...ok.burn, maxFeeMinor: 1_000_000n } },
    { ...ok, burn: { ...ok.burn, maxFeeMinor: -1n } },
    { ...ok, burn: { ...ok.burn, destinationDomain: 6 } },
    { ...ok, burn: { ...ok.burn, mintRecipient: `0x${'0'.repeat(64)}` } },
    { ...ok, burn: { ...ok.burn, mintRecipient: '0x1234' } },
    { ...ok, burn: { ...ok.burn, destinationDomain: 2 ** 32 } },
  ];
  for (const [i, input] of bad.entries()) assert.throws(() => buildEvmBurnCalls(input), EvmBurnError, `case ${i}`);
});
