/**
 * Hands passkey-signed changes to the NEAR Intents contract
 * (`intents.near` / `execute_intents`) in a NEAR transaction that Splash's
 * gas account pays for.
 *
 * 1Click's submit endpoint takes swaps only, and the message bus takes
 * solver-quoted swaps only (both read 19 Dec 2026), so adding or removing a
 * key on a business's receiving account goes to the contract directly. The
 * gas account cannot move a business's money: what it carries is signed by
 * the business's own passkey and checked by the contract. Give its key
 * function-call access to `intents.near` / `execute_intents` only.
 *
 * Off unless NEAR_RELAYER_ACCOUNT_ID and NEAR_RELAYER_PRIVATE_KEY are set.
 * Splash's operator makes that account and key; nothing here makes one.
 */
import { fromBase58 } from '@mysten/sui/utils';

import { INTENTS_CONTRACT, type SignedWebauthnPayload } from '../funding/intents-account.ts';
import { functionCallTransaction, NearTxError, parseNearSecretKey, signTransaction } from '../funding/near-tx.ts';

type Fetcher = typeof fetch;

export const NEAR_DEFAULT_RPC_URL = 'https://free.rpc.fastnear.com';
const HTTP_TIMEOUT_MS = 30_000;
/** Enough for a handful of key changes; what is not used is refunded. */
const EXECUTE_GAS = 100_000_000_000_000n;

export interface IntentsRelay {
  /** The gas account's id, to show who paid. */
  readonly accountId: string;
  /**
   * Send these signed messages to the contract. Resolves with the
   * transaction's hash once it ran; throws NearTxError when NEAR refused it
   * ('tx_failed', nothing happened) or the answer was lost ('relay_unavailable':
   * it may or may not have run, so read the contract to know).
   */
  execute(signed: SignedWebauthnPayload[]): Promise<{ txHash: string }>;
}

export function intentsRelayFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch): IntentsRelay | null {
  const accountId = env.NEAR_RELAYER_ACCOUNT_ID?.trim();
  const secret = env.NEAR_RELAYER_PRIVATE_KEY?.trim();
  if (!accountId || !secret) return null;
  let key: ReturnType<typeof parseNearSecretKey>;
  try {
    key = parseNearSecretKey(secret);
  } catch {
    // A key that cannot be read is no key: the change is refused as not set up, and the key is never echoed.
    return null;
  }
  const rpcUrl = env.NEAR_RPC_URL?.trim() || NEAR_DEFAULT_RPC_URL;

  async function rpc(method: string, params: unknown): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetcher(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'splash', method, params }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      throw new NearTxError('The NEAR node did not answer.', 'relay_unavailable');
    }
    const body = (await response.json().catch(() => null)) as { result?: Record<string, unknown>; error?: unknown } | null;
    if (body?.error) {
      const detail = JSON.stringify(body.error).slice(0, 300);
      // An answer that names the transaction as invalid means it never ran.
      throw new NearTxError(`NEAR refused the transaction: ${detail}`, /InvalidTransaction|InvalidNonce|Expired|NotEnough|InvalidAccessKey/.test(detail) ? 'tx_failed' : 'relay_unavailable');
    }
    if (!response.ok || !body?.result) throw new NearTxError('The NEAR node gave no answer Splashz can read.', 'relay_unavailable');
    return body.result;
  }

  return {
    accountId,
    async execute(signed) {
      // The latest block, not the last final one: a change sent a moment ago has already used its nonce.
      const access = await rpc('query', { request_type: 'view_access_key', finality: 'optimistic', account_id: accountId, public_key: key.publicKeyText });
      // The gas key may only call intents.near / execute_intents. A key that can do more is not used.
      const fc = (access.permission as { FunctionCall?: { receiver_id?: unknown; method_names?: unknown } } | undefined)?.FunctionCall;
      const methods = Array.isArray(fc?.method_names) ? fc.method_names : null;
      if (!fc || fc.receiver_id !== INTENTS_CONTRACT || !methods || (methods.length > 0 && !methods.includes('execute_intents'))) {
        throw new NearTxError('Splashz\'s NEAR gas key is not limited to intents.near / execute_intents, so it was not used. Nothing was sent.', 'tx_failed');
      }
      const nonce = BigInt(String(access.nonce ?? ''));
      const blockHash = fromBase58(String(access.block_hash ?? ''));
      const tx = functionCallTransaction({
        signerId: accountId,
        publicKey: key.publicKey,
        nonce: nonce + 1n,
        receiverId: INTENTS_CONTRACT,
        blockHash,
        methodName: 'execute_intents',
        args: new TextEncoder().encode(JSON.stringify({ signed })),
        gas: EXECUTE_GAS,
        deposit: 0n,
      });
      const { signedBase64, hash } = signTransaction(tx, key);
      const outcome = await rpc('send_tx', { signed_tx_base64: signedBase64, wait_until: 'EXECUTED_OPTIMISTIC' });
      const failure = failureOf(outcome);
      if (failure) throw new NearTxError(`The contract refused it: ${failure}`, 'tx_failed');
      return { txHash: hash };
    },
  };
}

/** The first failure in a transaction's outcome or its receipts, or null if everything ran. */
export function failureOf(outcome: Record<string, unknown>): string | null {
  const statuses: unknown[] = [outcome.status];
  const receipts = Array.isArray(outcome.receipts_outcome) ? outcome.receipts_outcome : [];
  for (const r of receipts) statuses.push((r as { outcome?: { status?: unknown } } | null)?.outcome?.status);
  for (const s of statuses) {
    if (s && typeof s === 'object' && 'Failure' in s) return JSON.stringify((s as { Failure: unknown }).Failure).slice(0, 300);
  }
  return null;
}
