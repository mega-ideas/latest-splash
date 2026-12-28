#!/usr/bin/env node
/**
 * Prove, on TESTNET, that a sealed payment record can be opened again, and only
 * the way the contract says (move/splash_record_access).
 *
 * Run it once, before the first real payment is sealed. The package is
 * immutable and every record is bound to it for good, so a wrong id in
 * config/seal.production.json would show only on the day an auditor asks.
 *
 *   npm run rehearse:records -- --config config/seal.testnet.json \
 *     --grant-cap 0x… --governance 0x… --keys <key>,<key>,<key>
 *
 *   --config      the same shape as config/seal.production.json (config/README.md),
 *                 with the testnet package, policy and key servers
 *   --grant-cap   the GrantCap, already transferred to the governance multisig
 *   --governance  the multisig's address, with a little testnet SUI for gas
 *   --keys        its members' public keys with their flag, base64, in the
 *                 multisig's order (`sui keytool list`, publicBase64Key)
 *   --weights     default 1,1,1        --threshold  default 2
 *
 * What it does:
 *   1. seals a made-up record with the app's own settings;
 *   2. prints one transaction for the multisig to sign: it grants that record to
 *      an auditor for one hour, and gives the auditor 0.05 testnet SUI for gas;
 *   3. waits for it, then checks the key servers REFUSE the auditor, because no
 *      reason has been logged;
 *   4. the auditor logs a reason, and the record opens and reads the same;
 *   5. checks the key servers refuse a second reader inside the ten minutes.
 *
 * The auditor and the second reader are throwaway testnet keys, made in memory
 * and never printed or saved. The script holds no Splash key and refuses any
 * network but testnet. Exit code 0 when every check passes.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { SealClient, SessionKey } from '@mysten/seal';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, fromHex, normalizeSuiAddress, toBase64, toHex } from '@mysten/sui/utils';

import { parseSealConfigFile } from '../lib/server/seal-config.ts';

const HOUR_MS = 3_600_000;
const WAIT_MS = 20 * 60_000;
const AUDITOR_GAS_MIST = 50_000_000n;
const CLOCK = '0x6';

function stop(message) {
  console.error(message);
  process.exit(2);
}

const { values: arg } = parseArgs({
  options: {
    config: { type: 'string' },
    'grant-cap': { type: 'string' },
    governance: { type: 'string' },
    keys: { type: 'string' },
    weights: { type: 'string', default: '1,1,1' },
    threshold: { type: 'string', default: '2' },
    network: { type: 'string', default: 'testnet' },
  },
});
if (arg.network !== 'testnet') stop('This rehearsal runs on testnet only.');
for (const key of ['config', 'grant-cap', 'governance', 'keys']) if (!arg[key]) stop(`Missing --${key}. See the top of this file.`);

const config = parseSealConfigFile(JSON.parse(readFileSync(arg.config, 'utf8')), arg.config, {});
if (!config.configured) stop(`${arg.config} names no package, policy or key servers.`);
const keys = arg.keys.split(',').map((k) => fromBase64(k.trim()));
const weights = arg.weights.split(',').map(Number);
const threshold = Number(arg.threshold);
if (keys.length !== weights.length) stop('--keys and --weights have different lengths.');

const client = new SuiGrpcClient({ network: 'testnet', baseUrl: process.env.SUI_TESTNET_RPC_URL || 'https://fullnode.testnet.sui.io:443' });
const seal = new SealClient({ suiClient: client, serverConfigs: config.serverConfigs, verifyKeyServers: config.mode !== 'decentralized', timeout: config.timeoutMs });
const target = (fn) => `${config.packageId}::record_access::${fn}`;
const sha256 = (text) => createHash('sha256').update(text).digest();

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
}

// 1. Seal, exactly as lib/server/seal.ts does.
const plain = JSON.stringify({ rehearsal: true, made: new Date().toISOString(), nonce: randomBytes(8).toString('hex') });
const record = new Uint8Array([...fromHex(config.policyObjectId), ...randomBytes(16)]);
const { encryptedObject } = await seal.encrypt({ threshold: config.threshold, packageId: config.packageId, id: toHex(record), data: new TextEncoder().encode(plain) });
check('A record is sealed under this package', encryptedObject.length > 0, `key id ${toHex(record)}`);

// 2. The grant, for the multisig to sign.
const auditor = new Ed25519Keypair();
const stranger = new Ed25519Keypair();
const grantTx = new Transaction();
grantTx.setSender(normalizeSuiAddress(arg.governance));
grantTx.moveCall({
  target: target('grant'),
  arguments: [
    grantTx.object(arg['grant-cap']),
    grantTx.object(config.policyObjectId),
    grantTx.pure.vector('vector<u8>', keys.map((k) => [...k])),
    grantTx.pure.vector('u8', weights),
    grantTx.pure.u16(threshold),
    grantTx.pure.vector('u8', [...record]),
    grantTx.pure.address(auditor.toSuiAddress()),
    grantTx.pure.u64(HOUR_MS),
    grantTx.pure.vector('u8', [...sha256('testnet rehearsal')]),
    grantTx.object(CLOCK),
  ],
});
const [gas] = grantTx.splitCoins(grantTx.gas, [AUDITOR_GAS_MIST]);
grantTx.transferObjects([gas], auditor.toSuiAddress());
const grantBytes = await grantTx.build({ client }).catch((error) => stop(`The grant cannot be built: ${error.message}\nCheck the ids, the keys and their order, and that ${arg.governance} holds the GrantCap and some testnet SUI.`));
const digest = await grantTx.getDigest({ client });
console.log(`
Two members sign this for ${arg.governance} (docs/KEY-CEREMONY-RUNBOOK.md, "Signing with the multisig"),
then one of them executes it. Waiting 20 minutes.

  digest  ${digest}
  bytes   ${toBase64(grantBytes)}
`);

const granted = await client.waitForTransaction({ digest, timeout: WAIT_MS, include: { effects: true, objectTypes: true } }).catch(() => null);
const done = granted?.Transaction;
if (!done?.status?.success) stop('The grant was not executed in time, or it failed. Run the rehearsal again: it makes a new record and a new auditor.');
const grantId = Object.entries(done.objectTypes ?? {}).find(([, type]) => type.endsWith('::record_access::Grant'))?.[0];
if (!grantId) stop(`Executed, but no Grant was found in ${digest}.`);
check('Two people granted it', true, `grant ${grantId}`);

/** Ask the key servers as `reader`. The text, or null when they refuse. */
async function read(reader) {
  const tx = new Transaction();
  tx.moveCall({ target: config.approveTarget, arguments: [tx.pure.vector('u8', [...record]), tx.object(grantId), tx.object(CLOCK)] });
  tx.setSender(reader.toSuiAddress());
  const txBytes = await tx.build({ client, onlyTransactionKind: true });
  const sessionKey = await SessionKey.create({ address: reader.toSuiAddress(), packageId: config.packageId, ttlMin: 10, signer: reader, suiClient: client });
  // A client of its own each time: SealClient keeps the keys it was given.
  const fresh = new SealClient({ suiClient: client, serverConfigs: config.serverConfigs, verifyKeyServers: config.mode !== 'decentralized', timeout: config.timeoutMs });
  try {
    return { text: new TextDecoder().decode(await fresh.decrypt({ data: encryptedObject, sessionKey, txBytes })), why: '' };
  } catch (error) {
    return { text: null, why: `${error?.constructor?.name ?? 'Error'}: ${error?.message ?? error}` };
  }
}

/** A refusal counts only when it is a refusal: a key server that is down proves nothing. */
const refused = (r) => r.text === null && /NoAccess/i.test(r.why);

// 3. A grant alone opens nothing.
const early = await read(auditor);
check('Refused before a reason is logged', refused(early), early.why);

// 4. The auditor logs a reason, and it opens.
const openTx = new Transaction();
openTx.moveCall({ target: target('open'), arguments: [openTx.object(grantId), openTx.pure.vector('u8', [...sha256('testnet rehearsal: opening')]), openTx.object(CLOCK)] });
const opened = await client.signAndExecuteTransaction({ transaction: openTx, signer: auditor, include: { effects: true } });
const openedOk = Boolean(opened.Transaction?.status?.success);
check('The auditor logged a reason', openedOk, opened.Transaction?.digest ?? '');
if (openedOk) {
  await client.waitForTransaction({ digest: opened.Transaction.digest });
  // Each key server reads its own node, which can be a moment behind.
  let now = await read(auditor);
  for (let i = 0; i < 5 && now.text === null; i += 1) {
    await new Promise((r) => setTimeout(r, 3000));
    now = await read(auditor);
  }
  check('The record opens, and reads the same', now.text === plain, now.why);

  // 5. Only for that auditor.
  const other = await read(stranger);
  check('Refused to anybody else, inside the ten minutes', refused(other), other.why);
}

console.log(failed === 0 ? '\nEvery check passed. This package, policy and key servers can be used.' : `\n${failed} check(s) failed. Do not seal a real payment with these settings.`);
process.exit(failed === 0 ? 0 : 1);
