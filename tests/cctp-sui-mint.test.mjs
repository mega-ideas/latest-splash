import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildSuiMintTransaction, SUI_CCTP_MAINNET, SuiMintError } from '../lib/funding/cctp-sui-mint.ts';
import { CCTP_SUI_MESSAGE_TRANSMITTER } from '../lib/payments/cctp.ts';
import { irisMessagesOf } from '../lib/payments/cctp-receipts.ts';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const REAL_MINT = fixture('cctp-sui-mint.json');
const ATTESTED = irisMessagesOf(fixture('cctp-iris-base-complete.json'))[0];
const PENDING = irisMessagesOf(fixture('cctp-iris-base-burn.json'))[0];

// Circle's real, attested message is for another chain. The same bytes with
// the destination domain (bytes 8 to 12) set to Sui's 8 stand in for a message
// to Sui: Circle's signatures would not verify on chain, and the builder does
// not check them (Circle's package does), so this tests the build alone.
const toSui = (message) => `0x${message.slice(2, 18)}00000008${message.slice(26)}`;

test('the mint is the same four calls, in the same order, with the same arguments as a real mint on Sui mainnet', () => {
  assert.equal(REAL_MINT.status, 'SUCCESS');
  const data = buildSuiMintTransaction({ message: toSui(ATTESTED.message), attestation: ATTESTED.attestation, network: 'mainnet' }).getData();

  assert.equal(data.commands.length, REAL_MINT.commands.length);
  const norm = (a) => `0x${a.slice(2).padStart(64, '0')}`;
  // Inputs are numbered in a different order here than in the real mint, so
  // arguments are compared by what they are, not by their index.
  const describe = (arg, inputs) => {
    if (arg.$kind === 'Input' || 'input' in arg) {
      const input = inputs[arg.Input ?? arg.input];
      const shared = input.Object?.SharedObject ?? (input.kind === 'shared' ? input : null);
      return shared ? `shared:${norm(shared.objectId)}:${shared.initialSharedVersion}:${shared.mutable}` : 'pure';
    }
    const [cmd, index] = arg.$kind === 'NestedResult' ? arg.NestedResult : arg.$kind === 'Result' ? [arg.Result, 0] : [arg.result, arg.index];
    return `result:${cmd}.${index}`;
  };
  data.commands.forEach((command, i) => {
    const real = REAL_MINT.commands[i];
    const call = command.MoveCall;
    assert.equal(norm(call.package), real.package, `call ${i} package`);
    assert.equal(call.module, real.module, `call ${i} module`);
    assert.equal(call.function, real.function, `call ${i} function`);
    assert.deepEqual(call.arguments.map((a) => describe(a, data.inputs)), real.arguments.map((a) => describe(a, REAL_MINT.inputs)), `call ${i} arguments`);
  });
});

test('the type arguments name USDC and the stablecoin handler, and the transmitter is the one the repo watches', () => {
  const data = buildSuiMintTransaction({ message: toSui(ATTESTED.message), attestation: ATTESTED.attestation, network: 'mainnet' }).getData();
  assert.deepEqual(data.commands[0].MoveCall.typeArguments, []);
  assert.deepEqual(data.commands[1].MoveCall.typeArguments, [SUI_CCTP_MAINNET.usdcType]);
  assert.deepEqual(data.commands[2].MoveCall.typeArguments, []);
  assert.deepEqual(data.commands[3].MoveCall.typeArguments, [SUI_CCTP_MAINNET.usdcType, `${SUI_CCTP_MAINNET.stablecoinHandler}::handler::Auth`]);
  assert.equal(SUI_CCTP_MAINNET.messageTransmitter, CCTP_SUI_MESSAGE_TRANSMITTER.mainnet);
});

test('the transaction carries no coin and no transfer: whoever sends it only pays gas', () => {
  const data = buildSuiMintTransaction({ message: toSui(ATTESTED.message), attestation: ATTESTED.attestation, network: 'mainnet' }).getData();
  assert.ok(data.commands.every((c) => c.$kind === 'MoveCall'));
  const pure = data.inputs.filter((i) => i.$kind === 'Pure');
  assert.equal(pure.length, 2, 'the message and the attestation, nothing else from outside');
});

test('a message that is not ready, not for Sui, or not a message is refused before anything is built', () => {
  const ok = { message: toSui(ATTESTED.message), attestation: ATTESTED.attestation, network: 'mainnet' };
  assert.equal(ATTESTED.status, 'complete');
  assert.equal(PENDING.status, 'pending_confirmations');
  const refused = (input, pattern) => assert.throws(() => buildSuiMintTransaction(input), (e) => e instanceof SuiMintError && pattern.test(e.message));

  refused({ ...ok, message: ATTESTED.message }, /another chain/);
  refused({ ...ok, message: PENDING.message, attestation: PENDING.attestation }, /not hexadecimal|not ready|not a CCTP/);
  refused({ ...ok, attestation: 'PENDING' }, /not hexadecimal/);
  refused({ ...ok, attestation: '0x' + 'ab'.repeat(64) }, /not ready/);
  refused({ ...ok, message: '0x1234' }, /not a CCTP V2 message/);
  refused({ ...ok, message: `0x${ok.message.slice(2, 26)}${'0'.repeat(64)}${ok.message.slice(90)}` }, /not attested/);
  refused({ ...ok, network: 'testnet' }, /mainnet/);
});
