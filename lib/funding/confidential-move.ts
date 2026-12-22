/**
 * Swaps into and out of a Confidential balance at NEAR Intents: the quote
 * requests, and the check on what a passkey is asked to sign. Wire format
 * only. No I/O, no key.
 *
 * Source: docs.near-intents.org and the 1Click OpenAPI file, read 2026-12-23.
 *   Money in    depositType ORIGIN_CHAIN, recipientType CONFIDENTIAL_INTENTS.
 *               One ordinary deposit on the origin chain; nothing is signed.
 *   Money out   depositType CONFIDENTIAL_INTENTS. POST /v0/generate-intent
 *               returns "an intents.far transfer" to sign, then
 *               POST /v0/submit-intent takes the signed form. Both list
 *               `webauthn`.
 * A Confidential balance is held on `intents.far`, not `intents.near`, and
 * its coins are named `imt:<treasury>:<public asset id>` there. So the check
 * for the receiving account (isReceivingMovePayload), which takes only
 * intents.near, does not fit, and this one takes only intents.far.
 *
 * NOT seen from a real run yet: the exact text generate-intent writes for a
 * passkey. Anything that is not one transfer of this amount to the quote's own
 * account is refused, and never shown to the passkey.
 */
import { hasDuplicateKeys } from './intents-account.ts';
import { isEvmAddress, isIntentsAccount, ONE_CLICK_ASSETS, OneClickError, type OneClickQuoteRequest } from './near-intents.ts';
import { RECEIVING_ACCOUNT, RECEIVING_MOVE_MAX_OPEN_MS } from './receiving-account.ts';

export const CONFIDENTIAL_CONTRACT = 'intents.far';
const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

export type ConfidentialQuoteRequest = Omit<OneClickQuoteRequest, 'depositType' | 'refundType' | 'recipientType'> & {
  depositType: 'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS';
  refundType: 'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS';
  recipientType: 'DESTINATION_CHAIN' | 'CONFIDENTIAL_INTENTS';
};

export type ConfidentialLane =
  /** USDT on BNB Chain into the account's Confidential balance, as USDC. A refund goes back to the sender on BNB Chain. */
  | { lane: 'in'; accountId: string; bnbAddress: string }
  /** Confidential USDC to USDT on BNB Chain. A refund goes back to the Confidential balance. */
  | { lane: 'out_bnb'; accountId: string; bnbAddress: string }
  /** Confidential USDC to USDC on Sui. A refund goes back to the Confidential balance. */
  | { lane: 'out_sui'; accountId: string; suiAddress: string };

export function confidentialQuoteRequest(input: ConfidentialLane & { dry: boolean; amount: bigint; slippageBps: number; deadline: Date }): ConfidentialQuoteRequest {
  if (!RECEIVING_ACCOUNT.test(input.accountId)) throw new OneClickError('That is not a passkey account.', 'bad_request');
  if (input.amount <= 0n) throw new OneClickError('The amount must be more than zero.', 'bad_request');
  if (input.lane !== 'out_sui' && !isEvmAddress(input.bnbAddress)) throw new OneClickError('That is not a BNB Chain address.', 'bad_request');
  if (input.lane === 'out_sui' && (!SUI_ADDRESS.test(input.suiAddress) || /^0x0{64}$/.test(input.suiAddress))) throw new OneClickError('That is not a Sui address.', 'bad_request');
  const common = { dry: input.dry, swapType: 'EXACT_INPUT' as const, slippageTolerance: input.slippageBps, amount: input.amount.toString(), deadline: input.deadline.toISOString() };
  if (input.lane === 'in') {
    return {
      ...common,
      originAsset: ONE_CLICK_ASSETS.BSC_USDT.assetId,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: ONE_CLICK_ASSETS.SUI_USDC.assetId,
      refundTo: input.bnbAddress,
      refundType: 'ORIGIN_CHAIN',
      recipient: input.accountId,
      recipientType: 'CONFIDENTIAL_INTENTS',
    };
  }
  return {
    ...common,
    originAsset: ONE_CLICK_ASSETS.SUI_USDC.assetId,
    depositType: 'CONFIDENTIAL_INTENTS',
    destinationAsset: input.lane === 'out_bnb' ? ONE_CLICK_ASSETS.BSC_USDT.assetId : ONE_CLICK_ASSETS.SUI_USDC.assetId,
    refundTo: input.accountId,
    refundType: 'CONFIDENTIAL_INTENTS',
    recipient: input.lane === 'out_bnb' ? input.bnbAddress : input.suiAddress,
    recipientType: 'DESTINATION_CHAIN',
  };
}

/**
 * Is this text, which a passkey is about to sign, one transfer of exactly
 * this amount of this coin from this account to the quote's own account on
 * intents.far, in time, and nothing else?
 */
export function isConfidentialMovePayload(payload: unknown, expect: { accountId: string; depositAccount: string; assetId: string; amount: bigint; notAfter: Date; now: Date }): payload is string {
  if (typeof payload !== 'string' || payload.length > 4096) return false;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (!p || typeof p !== 'object' || Array.isArray(p) || hasDuplicateKeys(payload)) return false;
  if (Object.keys(p).sort().join(',') !== 'deadline,intents,nonce,signer_id,verifying_contract') return false;
  if (p.signer_id !== expect.accountId || p.verifying_contract !== CONFIDENTIAL_CONTRACT) return false;
  if (typeof p.nonce !== 'string' || Buffer.from(p.nonce, 'base64').length !== 32) return false;
  const deadline = typeof p.deadline === 'string' ? new Date(p.deadline).getTime() : Number.NaN;
  if (!Number.isFinite(deadline) || deadline <= expect.now.getTime() || deadline > expect.notAfter.getTime() || deadline > expect.now.getTime() + RECEIVING_MOVE_MAX_OPEN_MS) return false;
  if (!Array.isArray(p.intents) || p.intents.length !== 1) return false;
  const intent = p.intents[0] as Record<string, unknown> | null;
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) return false;
  // `memo` is a note; it moves nothing.
  if (Object.keys(intent).some((k) => !['intent', 'receiver_id', 'tokens', 'memo'].includes(k))) return false;
  if (intent.intent !== 'transfer' || intent.receiver_id !== expect.depositAccount || !isIntentsAccount(expect.depositAccount)) return false;
  if (intent.memo !== undefined && (typeof intent.memo !== 'string' || intent.memo.length > 256)) return false;
  const tokens = intent.tokens as Record<string, unknown> | null;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return false;
  const ids = Object.keys(tokens);
  if (ids.length !== 1 || tokens[ids[0]] !== expect.amount.toString()) return false;
  // The coin's name on intents.far. The treasury is an account in hex.
  const wrapped = /^imt:[0-9a-f]{64}:(.+)$/.exec(ids[0]);
  return wrapped !== null && wrapped[1] === expect.assetId;
}
