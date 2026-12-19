import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  hex20ToTronAddress,
  isTronAddress,
  normalizeTronAddress,
  readTrc20Transfers,
  TRON_USDT_CONTRACT,
  tronAddressToHex20,
} from '../lib/funding/tron.ts';

const receipt = JSON.parse(await readFile(new URL('./fixtures/tron-usdt-transfer.json', import.meta.url), 'utf8'));

test('the USDT contract address decodes to the bytes mainnet reports for it', () => {
  // The receipt's own contract_address is 41 + these 20 bytes.
  assert.equal(tronAddressToHex20(TRON_USDT_CONTRACT), 'a614f803b6fd780986a42c78ec9c7f77e6ded13c');
  assert.equal(`41${tronAddressToHex20(TRON_USDT_CONTRACT)}`, receipt.contract_address);
  assert.equal(hex20ToTronAddress('a614f803b6fd780986a42c78ec9c7f77e6ded13c'), TRON_USDT_CONTRACT);
  assert.equal(hex20ToTronAddress('0x41a614f803b6fd780986a42c78ec9c7f77e6ded13c'), TRON_USDT_CONTRACT);
  assert.equal(normalizeTronAddress(` ${TRON_USDT_CONTRACT} `), TRON_USDT_CONTRACT);
});

test('one wrong character fails the checksum', () => {
  const typo = TRON_USDT_CONTRACT.slice(0, -1) + (TRON_USDT_CONTRACT.endsWith('t') ? 'u' : 't');
  assert.equal(isTronAddress(TRON_USDT_CONTRACT), true);
  assert.equal(isTronAddress(typo), false);
  assert.throws(() => tronAddressToHex20(typo), /typing mistake/);
});

test('addresses from other chains are refused, never converted', () => {
  for (const other of [
    '0xa614f803b6fd780986a42c78ec9c7f77e6ded13c', // Ethereum form of the same 20 bytes
    '0x00ea18889868519abd2f238966cab9875750bb2859ed3a34debec37781520138', // Sui
    'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // Solana
    'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', // Bitcoin
    '', null, undefined, 42,
  ]) assert.equal(isTronAddress(other), false, String(other));
});

test('a real USDT transfer is read from its log: sender, recipient, amount', () => {
  const reading = readTrc20Transfers(receipt, TRON_USDT_CONTRACT);
  assert.equal(reading.state, 'success');
  assert.equal(reading.txId, receipt.id);
  assert.equal(reading.blockNumber, 88982188);
  assert.equal(reading.transfers.length, 1);
  const [t] = reading.transfers;
  assert.equal(t.logIndex, 0);
  assert.equal(tronAddressToHex20(t.from), '346c6e7d479aeab2f1c41ffbbcae4943b298360b');
  assert.equal(tronAddressToHex20(t.to), 'c998fe383cc56c7239b86ee0a704f1a848b95fd2');
  assert.equal(t.amount, 818010n); // 0.818010 USDT
});

test('an empty answer is "not final yet", not a failure', () => {
  assert.deepEqual(readTrc20Transfers({}, TRON_USDT_CONTRACT), { state: 'not_final' });
  assert.deepEqual(readTrc20Transfers(null, TRON_USDT_CONTRACT), { state: 'not_final' });
});

test('a final transaction that reverted moved nothing, whatever its logs say', () => {
  const reverted = { ...receipt, receipt: { ...receipt.receipt, result: 'OUT_OF_ENERGY' } };
  assert.deepEqual(readTrc20Transfers(reverted, TRON_USDT_CONTRACT), { state: 'failed', txId: receipt.id, result: 'OUT_OF_ENERGY' });
});

test('a Transfer event from another contract is not a USDT transfer', () => {
  const fake = { ...receipt, log: [{ ...receipt.log[0], address: '1111111111111111111111111111111111111111' }] };
  const reading = readTrc20Transfers(fake, TRON_USDT_CONTRACT);
  assert.equal(reading.state, 'success');
  assert.equal(reading.transfers.length, 0);
});

test('malformed logs are skipped, and the good one keeps its own index', () => {
  const good = receipt.log[0];
  const logs = [
    { ...good, topics: good.topics.slice(0, 2) }, // an Approval-shaped or truncated log
    { ...good, data: 'zz' },
    { ...good, topics: [good.topics[0], `ff${good.topics[1].slice(2)}`, good.topics[2]] }, // dirty high bytes
    good,
  ];
  const reading = readTrc20Transfers({ ...receipt, log: logs }, TRON_USDT_CONTRACT);
  assert.equal(reading.transfers.length, 1);
  assert.equal(reading.transfers[0].logIndex, 3);
});
