/**
 * A CCTP V2 top-up, from the burn on the source chain to the mint on Sui
 * (lib/funding/cctp-evm-burn.ts, cctp-inbound.ts and cctp-sui-mint.ts hold
 * the pure parts).
 *
 *   1. The quote already carries the two transactions the business signs on
 *      the source chain (`detail.burn`).
 *   2. `attachCctpBurn` records that burn's transaction hash on the top-up.
 *   3. `cctpTopUpStatus` asks Circle whether the burn is attested and, once
 *      it is, returns the Sui transaction that mints it.
 *   4. The mint's digest goes to the existing deposit route, which reads the
 *      chain, names the burner as the origin and screens it.
 *
 * Splash signs nothing here and holds nothing: the mint pays only the wallet
 * written in the burn, and anyone may send it. No money state changes on the
 * word of this file; a top-up arrives only when the deposit is read from Sui.
 */
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { isEvmBurnChain, type EvmBurnChain } from '../funding/cctp-evm-burn.ts';
import { readInboundBurn } from '../funding/cctp-inbound.ts';
import { buildSuiMintTransaction, SuiMintError } from '../funding/cctp-sui-mint.ts';
import { FUNDING_CHAINS } from '../payments/cctp.ts';
import { irisMessagesOf, type IrisMessage } from '../payments/cctp-receipts.ts';
import { isProductionRuntime } from './runtime-mode.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';
import * as store from './wallet-funding-store.ts';

type Fetcher = typeof fetch;

export const IRIS_MAINNET_URL = 'https://iris-api.circle.com';
export const IRIS_TESTNET_URL = 'https://iris-api-sandbox.circle.com';

/** How a burn's hash is kept on the top-up (funding_intents.provider / provider_ref). */
export const CCTP_BURN_PROVIDER = 'cctp_burn';

export class CctpInboundUnavailable extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** Circle's attestation service, asked for the messages of one burn on a source chain. */
export interface InboundIris {
  messagesForBurn(sourceDomain: number, txHash: string): Promise<IrisMessage[]>;
}

/**
 * Circle's service for `network`. Production reads only the URL the server
 * names (CCTP_IRIS_API_URL) and never the sandbox on mainnet; elsewhere the
 * network's public service is the default.
 */
export function inboundIrisFromEnv(network: 'mainnet' | 'testnet', env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch): InboundIris {
  const configured = (env.CCTP_IRIS_API_URL ?? '').trim().replace(/\/+$/, '');
  if (isProductionRuntime(env) && !configured) {
    throw new CctpInboundUnavailable("Circle's attestation service is not set up on this server (CCTP_IRIS_API_URL).", 'cctp_not_configured');
  }
  const base = configured || (network === 'mainnet' ? IRIS_MAINNET_URL : IRIS_TESTNET_URL);
  if (network === 'mainnet' && base === IRIS_TESTNET_URL) throw new CctpInboundUnavailable("Mainnet does not read Circle's sandbox.", 'cctp_not_configured');
  return {
    async messagesForBurn(sourceDomain, txHash) {
      const res = await fetcher(`${base}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(txHash)}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404) return [];
      if (!res.ok) throw new CctpInboundUnavailable(`Circle's attestation service answered ${res.status}.`, 'cctp_unavailable');
      return irisMessagesOf(await res.json());
    },
  };
}

export type CctpDeps = { db: DrizzleDb; orgId: string; network: 'mainnet' | 'testnet'; now: () => Date };

type Refusal = { ok: false; status: number; code: string; error: string };
const refuse = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });

const EVM_TX_HASH = /^0x[0-9a-fA-F]{64}$/;
const burnRef = (orgId: string, chain: string, txHash: string) => `${orgId}:${chain}:${txHash.toLowerCase()}`;
const hashOf = (ref: string | null) => (ref ? ref.slice(ref.lastIndexOf(':') + 1) : null);

async function cctpIntent(deps: CctpDeps, id: string): Promise<{ ok: true; row: store.IntentRow; chain: EvmBurnChain } | Refusal> {
  const row = await store.getIntent(deps.db, deps.orgId, id);
  if (!row) return refuse(404, 'not_found', 'No such top-up.');
  if (row.channel !== 'cctp') return refuse(409, 'not_cctp', 'This top-up does not come by CCTP.');
  if (row.asset !== 'USDC' || !isEvmBurnChain(row.sourceChain)) {
    return refuse(409, 'burn_not_built', 'Splashz cannot follow a burn from that chain yet. Complete it with the steps shown, then report the arrival on Sui.');
  }
  return { ok: true, row, chain: row.sourceChain };
}

/**
 * Record the burn's transaction hash on the top-up. Nothing is believed yet:
 * Circle is asked about it in `cctpTopUpStatus`. A hash can be corrected
 * until the top-up has arrived; one burn belongs to one top-up of a business.
 */
export async function attachCctpBurn(deps: CctpDeps, input: { intentId: string; txHash: string }) {
  const found = await cctpIntent(deps, input.intentId);
  if (!found.ok) return found;
  const txHash = String(input.txHash ?? '').trim();
  if (!EVM_TX_HASH.test(txHash)) return refuse(400, 'bad_tx_hash', 'That is not a transaction hash from the source chain.');
  if (found.row.status === 'arrived') return refuse(409, 'already_arrived', 'This top-up has already arrived.');
  const ref = burnRef(deps.orgId, found.chain, txHash);
  if (found.row.provider === CCTP_BURN_PROVIDER && found.row.providerRef === ref) return { ok: true as const, intentId: found.row.id, txHash: txHash.toLowerCase() };
  try {
    await store.patchIntent(deps.db, deps.orgId, found.row.id, { provider: CCTP_BURN_PROVIDER, providerRef: ref });
  } catch (error) {
    if (/funding_intents_provider_ref_unique|duplicate key|unique/i.test(String((error as Error)?.message ?? error) + String((error as { cause?: unknown })?.cause ?? ''))) {
      return refuse(409, 'burn_taken', 'That burn is already attached to another top-up.');
    }
    throw error;
  }
  return { ok: true as const, intentId: found.row.id, txHash: txHash.toLowerCase() };
}

export type CctpStage = 'awaiting_burn' | 'attesting' | 'ready_to_mint' | 'checking' | 'arrived' | 'mismatch';

/**
 * Where a CCTP top-up stands. `ready_to_mint` carries the Sui transaction
 * that mints it, unsigned and with no sender: any Sui wallet may send it, and
 * it can pay only the wallet written in the burn.
 */
export async function cctpTopUpStatus(deps: CctpDeps & { iris: InboundIris }, intentId: string) {
  const found = await cctpIntent(deps, intentId);
  if (!found.ok) return found;
  const { row, chain } = found;
  const base = { ok: true as const, intentId: row.id, sourceChain: chain, wallet: row.walletAddress };
  if (row.status === 'arrived') return { ...base, stage: 'arrived' as CctpStage, txHash: hashOf(row.providerRef) };
  // A deposit for it has been read from Sui and is being screened: the mint is done, so it is never sent again.
  if (row.status === 'arriving') return { ...base, stage: 'checking' as CctpStage, txHash: hashOf(row.providerRef) };
  const txHash = row.provider === CCTP_BURN_PROVIDER ? hashOf(row.providerRef) : null;
  if (!txHash) return { ...base, stage: 'awaiting_burn' as CctpStage, txHash: null };

  const planned = (row.quote as { detail?: { cctp?: { maxFeeMinor?: string } } } | null)?.detail?.cctp?.maxFeeMinor;
  const maxFeeMinor = planned && /^\d+$/.test(planned) ? BigInt(planned) : 0n;
  let messages: IrisMessage[];
  try {
    messages = await deps.iris.messagesForBurn(FUNDING_CHAINS[chain].cctpDomain, txHash);
  } catch (error) {
    if (error instanceof CctpInboundUnavailable) return refuse(503, error.code, error.message);
    throw error;
  }
  // Circle has no record until the burn is in a block it has seen: still waiting, not wrong.
  if (messages.length === 0) return { ...base, stage: 'attesting' as CctpStage, txHash };
  const reading = readInboundBurn(messages, { sourceChain: chain, wallet: normalizeSuiAddress(row.walletAddress), maxFeeMinor });
  if (reading.state === 'pending') return { ...base, stage: 'attesting' as CctpStage, txHash };
  if (reading.state === 'mismatch') return { ...base, stage: 'mismatch' as CctpStage, txHash, reason: reading.reason };

  let mint;
  try {
    mint = buildSuiMintTransaction({ network: deps.network, message: reading.message, attestation: reading.attestation });
  } catch (error) {
    if (error instanceof SuiMintError) return refuse(409, 'mint_not_built', error.message);
    throw error;
  }
  return {
    ...base,
    stage: 'ready_to_mint' as CctpStage,
    txHash,
    burner: reading.burner,
    burnedMinor: reading.burnedMinor.toString(),
    mintsMinor: reading.mintsMinor.toString(),
    /** False when what was burned is not what the top-up said: it still mints, and the arrival is read from the chain. */
    matchesTopUp: reading.burnedMinor === row.amountMinor,
    mint: { transaction: await mint.toJSON(), message: reading.message, attestation: reading.attestation, nonce: reading.nonce },
  };
}
