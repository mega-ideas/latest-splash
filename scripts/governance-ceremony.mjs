#!/usr/bin/env node
/**
 * Prepares the transactions the governance multisig signs at launch. It holds
 * no key, signs nothing and sends nothing: it prints the bytes, and the signers
 * read, sign and send them (docs/KEY-CEREMONY-RUNBOOK.md, "Signing with the
 * multisig").
 *
 *   npm run governance -- <step> --members members.json
 *
 *   wrap      the core UpgradeCap goes into the 24-hour delay (--upgrade-cap 0x…)
 *   propose   the launch prices (PLANNED_SCHEDULE), the finance multisig as fee
 *             recipient, and splash_spend as the settlement app. Starts 24 hours.
 *   apply     the same three, 24 hours to 8 days later, in ONE transaction and in
 *             this order: prices first, then the recipient. Fees turn on with the
 *             recipient, so nobody is ever charged the contract's older prices.
 *   check     reads what is in force and compares it. Nothing to sign.
 *
 * members.json holds public keys only, base64 with their flag byte (`sui keytool
 * list`, publicBase64Key), in the multisig's own order:
 *   { "governance": { "keys": ["…","…","…"], "weights": [1,1,1], "threshold": 2 },
 *     "finance":    { "keys": ["…","…","…"], "weights": [1,1,1], "threshold": 2 } }
 *
 * The ids come from the same settings as the app. The addresses are worked out
 * from the keys and must be the ones in SPLASH_GOVERNANCE_ADDRESS and
 * SPLASH_FINANCE_ADDRESS, or nothing is printed.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, normalizeSuiAddress, toBase64 } from '@mysten/sui/utils';
import { publicKeyFromSuiBytes } from '@mysten/sui/verify';

import { formatUsdc } from '../lib/fees/copy.ts';
import { graphqlFeeConfigReader } from '../lib/fees/fee-config.ts';
import { FEE_KIND, LAUNCH_SCHEDULE, PLANNED_SCHEDULE } from '../lib/fees/schedule.ts';

const CLOCK = '0x6';
const REGISTRY_SETTLEMENT_APP = 2;
const ID = /^0x[0-9a-fA-F]{64}$/;

export class CeremonyError extends Error {}
const refuse = (message) => {
  throw new CeremonyError(message);
};

/** A multisig from its members, as the contract derives it. One no single member can sign for. */
export function multisigFrom(name, members) {
  const { keys, weights, threshold } = members ?? {};
  if (!Array.isArray(keys) || !Array.isArray(weights) || keys.length === 0 || keys.length !== weights.length || !Number.isInteger(threshold)) {
    refuse(`${name}: members.json needs keys, weights and threshold, with one weight for each key.`);
  }
  if (new Set(keys).size !== keys.length) refuse(`${name}: the same key is there twice.`);
  if (weights.some((w) => !Number.isInteger(w) || w < 1 || w > 255)) refuse(`${name}: every weight is a whole number from 1 to 255.`);
  if (weights.some((w) => w >= threshold)) refuse(`${name}: one member could sign alone. The contract refuses such a multisig.`);
  const raw = keys.map((k) => fromBase64(k));
  const address = MultiSigPublicKey.fromPublicKeys({
    threshold,
    publicKeys: raw.map((bytes, i) => ({ publicKey: publicKeyFromSuiBytes(bytes), weight: weights[i] })),
  }).toSuiAddress();
  return { address: normalizeSuiAddress(address), keys: raw.map((bytes) => [...bytes]), weights, threshold };
}

/** The ids a step needs, or which settings are missing. */
export function idsFrom(env, names) {
  const missing = names.filter((n) => !ID.test((env[n] ?? '').trim()));
  if (missing.length) refuse(`Missing or not a full id: ${missing.join(', ')}.`);
  return Object.fromEntries(names.map((n) => [n, normalizeSuiAddress(env[n].trim())]));
}

/** The kinds whose price differs from the one the contract starts with. */
export const CHANGED_KINDS = PLANNED_SCHEDULE.flatMap((s, kind) => (sameSchedule(s, LAUNCH_SCHEDULE[kind]) ? [] : [kind]));

export function sameSchedule(a, b) {
  return a.minMinor === b.minMinor && a.maxMinor === b.maxMinor && a.tiers.length === b.tiers.length && a.tiers.every((t, i) => t.upperMinor === b.tiers[i].upperMinor && t.bps === b.tiers[i].bps);
}

const quorum = (tx, g) => [tx.pure.vector('vector<u8>', g.keys), tx.pure.vector('u8', g.weights), tx.pure.u16(g.threshold)];

export const NEEDS = {
  wrap: ['SPLASH_UPGRADE_DELAY_PACKAGE_ID'],
  propose: ['SPLASH_CORE_PACKAGE_ID', 'SPLASH_SPEND_PACKAGE_ID', 'SPLASH_FEE_ADMIN_CAP_ID', 'SPLASH_FEE_CONFIG_ID', 'SPLASH_ADMIN_CAP_ID', 'SPLASH_COMPLIANCE_CONFIG_ID'],
};
NEEDS.apply = NEEDS.propose;

export function wrapTx(ids, governance, upgradeCap) {
  const tx = new Transaction();
  tx.setSender(governance.address);
  tx.moveCall({ target: `${ids.SPLASH_UPGRADE_DELAY_PACKAGE_ID}::upgrade_delay::wrap`, arguments: [tx.object(upgradeCap), ...quorum(tx, governance)] });
  return tx;
}

export function proposeTx(ids, governance, finance) {
  const tx = new Transaction();
  tx.setSender(governance.address);
  const core = ids.SPLASH_CORE_PACKAGE_ID;
  const fees = () => [tx.object(ids.SPLASH_FEE_ADMIN_CAP_ID), tx.object(ids.SPLASH_FEE_CONFIG_ID)];
  for (const kind of CHANGED_KINDS) {
    const s = PLANNED_SCHEDULE[kind];
    tx.moveCall({
      target: `${core}::fee_config::propose_schedule`,
      arguments: [...fees(), tx.pure.u8(kind), tx.pure.vector('u64', s.tiers.map((t) => t.upperMinor)), tx.pure.vector('u64', s.tiers.map((t) => t.bps)), tx.pure.u64(s.minMinor), tx.pure.u64(s.maxMinor), ...quorum(tx, governance), tx.object(CLOCK)],
    });
  }
  tx.moveCall({ target: `${core}::fee_config::propose_fee_recipient`, arguments: [...fees(), ...quorum(tx, finance), ...quorum(tx, governance), tx.object(CLOCK)] });
  tx.moveCall(settlementApp(tx, ids, governance, 'propose_addition'));
  return tx;
}

/** Prices, then the recipient, in one transaction: all of it happens, or none. */
export function applyTx(ids, governance) {
  const tx = new Transaction();
  tx.setSender(governance.address);
  const core = ids.SPLASH_CORE_PACKAGE_ID;
  const fees = () => [tx.object(ids.SPLASH_FEE_ADMIN_CAP_ID), tx.object(ids.SPLASH_FEE_CONFIG_ID)];
  for (const kind of CHANGED_KINDS) {
    tx.moveCall({ target: `${core}::fee_config::apply_schedule`, arguments: [...fees(), tx.pure.u8(kind), ...quorum(tx, governance), tx.object(CLOCK)] });
  }
  tx.moveCall({ target: `${core}::fee_config::apply_fee_recipient`, arguments: [...fees(), ...quorum(tx, governance), tx.object(CLOCK)] });
  tx.moveCall(settlementApp(tx, ids, governance, 'activate_addition'));
  return tx;
}

function settlementApp(tx, ids, governance, fn) {
  return {
    target: `${ids.SPLASH_CORE_PACKAGE_ID}::compliance_config::${fn}`,
    typeArguments: [`${ids.SPLASH_SPEND_PACKAGE_ID}::splash_spend::SettleWitness`],
    arguments: [tx.object(ids.SPLASH_ADMIN_CAP_ID), tx.object(ids.SPLASH_COMPLIANCE_CONFIG_ID), tx.pure.u8(REGISTRY_SETTLEMENT_APP), ...quorum(tx, governance), tx.object(CLOCK)],
  };
}

const KIND_NAME = Object.fromEntries(Object.entries(FEE_KIND).map(([name, kind]) => [kind, name.toLowerCase().replaceAll('_', ' ')]));

/** One price in words, for the signers to read next to the bytes. */
export function priceInWords(kind, s) {
  const steps = s.tiers.map((t, i) => {
    const from = i === 0 ? 0n : s.tiers[i - 1].upperMinor;
    return `${Number(t.bps) / 100}%${from === 0n ? '' : ` from ${formatUsdc(from)} USDC`}`;
  });
  const least = s.minMinor > 0n ? `, at least ${formatUsdc(s.minMinor)} USDC` : '';
  const most = s.maxMinor < 2n ** 64n - 1n ? `, at most ${formatUsdc(s.maxMinor)} USDC` : '';
  return `${KIND_NAME[kind]}: ${steps.join(', then ')}${least}${most}`;
}

/** What the contract said when the transaction was tried, in words. */
export function whyRefused(message) {
  const known = {
    1302: 'The 24 hours of notice are not over yet.',
    1303: 'There is no price or fee recipient waiting: run "propose" first, or it was already applied.',
    1306: 'The proposal is older than the notice plus seven days, so it lapsed. Run "propose" again.',
    361: 'splash_spend is already the settlement app.',
    362: 'splash_spend is already proposed.',
    364: 'The 24 hours of notice are not over yet.',
    367: 'The settlement app proposal lapsed. Run "propose" again.',
  };
  const code = /abort(?:ed)?[^\d]{0,40}?(\d{3,4})\b|code[:\s]+(\d{3,4})\b/i.exec(message);
  const said = known[code?.[1] ?? code?.[2]];
  if (said) return said;
  if (/gas|balance/i.test(message)) return 'The governance multisig needs a little SUI for the network fee.';
  return message;
}

async function main() {
  const { values: arg, positionals } = parseArgs({ allowPositionals: true, options: { members: { type: 'string' }, 'upgrade-cap': { type: 'string' } } });
  const step = positionals[0];
  if (!['wrap', 'propose', 'apply', 'check'].includes(step)) refuse('Choose a step: wrap, propose, apply or check. See the top of this file.');
  const network = process.env.SUI_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';

  if (step === 'check') {
    const { SPLASH_FEE_CONFIG_ID: id } = idsFrom(process.env, ['SPLASH_FEE_CONFIG_ID']);
    const live = await graphqlFeeConfigReader()(id);
    let wrong = 0;
    console.log(`Prices in force on ${network}:`);
    live.schedule.forEach((s, kind) => {
      const right = sameSchedule(s, PLANNED_SCHEDULE[kind]);
      if (!right) wrong += 1;
      console.log(`${right ? 'PASS' : 'FAIL'}  ${priceInWords(kind, s)}${right ? '' : `\n      planned: ${priceInWords(kind, PLANNED_SCHEDULE[kind])}`}`);
    });
    const finance = (process.env.SPLASH_FINANCE_ADDRESS ?? '').trim();
    const recipient = live.feeRecipient ? normalizeSuiAddress(live.feeRecipient) : null;
    const right = recipient !== null && ID.test(finance) && recipient === normalizeSuiAddress(finance);
    if (!right) wrong += 1;
    console.log(`${right ? 'PASS' : 'FAIL'}  fee recipient: ${recipient ?? 'none, so no fee is charged yet'}`);
    process.exitCode = wrong === 0 ? 0 : 1;
    return;
  }

  if (!arg.members) refuse('Missing --members. See the top of this file.');
  const members = JSON.parse(readFileSync(arg.members, 'utf8'));
  const governance = multisigFrom('governance', members.governance);
  const ids = idsFrom(process.env, ['SPLASH_GOVERNANCE_ADDRESS', ...NEEDS[step]]);
  if (ids.SPLASH_GOVERNANCE_ADDRESS !== governance.address) refuse(`These governance keys make ${governance.address}, which is not SPLASH_GOVERNANCE_ADDRESS. Check the keys and their order.`);

  let tx;
  let words;
  if (step === 'wrap') {
    if (!ID.test(arg['upgrade-cap'] ?? '')) refuse('Missing --upgrade-cap: the UpgradeCap of splash_core, already sent to the governance multisig.');
    tx = wrapTx(ids, governance, arg['upgrade-cap']);
    words = ['Every later change to splash_core is announced 24 hours before.'];
  } else if (step === 'propose') {
    const finance = multisigFrom('finance', members.finance);
    const { SPLASH_FINANCE_ADDRESS: expected } = idsFrom(process.env, ['SPLASH_FINANCE_ADDRESS']);
    if (expected !== finance.address) refuse(`These finance keys make ${finance.address}, which is not SPLASH_FINANCE_ADDRESS. Check the keys and their order.`);
    tx = proposeTx(ids, governance, finance);
    words = [...CHANGED_KINDS.map((k) => priceInWords(k, PLANNED_SCHEDULE[k])), `fees go to ${finance.address}`, `settlement app: ${ids.SPLASH_SPEND_PACKAGE_ID}::splash_spend::SettleWitness`, 'Nothing changes for 24 hours. Then run "apply", within seven days.'];
  } else {
    tx = applyTx(ids, governance);
    words = ['The proposed prices, then the fee recipient, then the settlement app. Fees are on from here.', 'Afterwards run "check".'];
  }

  const client = new SuiGrpcClient({ network, baseUrl: (network === 'mainnet' ? process.env.SUI_MAINNET_RPC_URL : process.env.SUI_TESTNET_RPC_URL) || process.env.SUI_RPC_URL || `https://fullnode.${network}.sui.io:443` });
  // Building runs it once against the network without sending it, so a step that would fail stops here.
  const bytes = await tx.build({ client }).catch((error) => refuse(`Not prepared. ${whyRefused(error?.message ?? String(error))}`));
  console.log(`${step.toUpperCase()} on ${network}, sent by the governance multisig ${governance.address}\n`);
  for (const line of words) console.log(`  - ${line}`);
  console.log(`\nNothing was signed or sent. Digest every signer must see:\n${await tx.getDigest({ client })}\n\nTX_BYTES\n${toBase64(bytes)}\n`);
  console.log(`Each signer reads it:   sui keytool decode-or-verify-tx --tx-bytes <TX_BYTES>
Two of them sign it:    sui keytool sign --address <YOUR_ADDRESS> --data <TX_BYTES>
One joins them:         sui keytool multi-sig-combine-partial-sig --pks ${members.governance.keys.join(' ')} --weights ${governance.weights.join(' ')} --threshold ${governance.threshold} --sigs <SIG_A> <SIG_B>
And sends it:           sui client execute-signed-tx --tx-bytes <TX_BYTES> --signatures <JOINED_SIGNATURE>`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof CeremonyError ? error.message : error);
    process.exitCode = 2;
  });
}
