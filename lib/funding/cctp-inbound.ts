/**
 * USDC from another chain into a business's Splash wallet over Circle's
 * CCTP V2: the parts between the burn (lib/funding/cctp-evm-burn.ts) and the
 * mint (lib/funding/cctp-sui-mint.ts). Pure: no network, no key.
 *
 *   - `suiTopUpBurn`: the burn for a top-up, refused unless it mints on Sui
 *     and anyone may relay it, so the mint cannot be held hostage.
 *   - `readInboundBurn`: which of Circle's messages for a burn mints to this
 *     wallet, and whether Circle has attested it.
 */

import {
  ANY_DESTINATION_CALLER,
  burnerAddress,
  decodeBurnMessageV2,
  FUNDING_CHAINS,
  mintedAmount,
  SUI_CCTP_DOMAIN,
  suiMintRecipient,
  type CctpBurn,
  type CctpPeerChain,
} from '../payments/cctp.ts';
import { decodeMessageV2, type IrisMessage } from '../payments/cctp-receipts.ts';
import { buildEvmBurnCalls, EvmBurnError, type EvmBurnCalls } from './cctp-evm-burn.ts';

export type SuiTopUpBurn = EvmBurnCalls & {
  chainId: number;
  /** The chain id as wallets take it (wallet_switchEthereumChain). */
  chainIdHex: string;
  amountMinor: string;
};

/** The two source-chain transactions for a top-up of `amountMinor` USDC to the wallet the plan names on Sui. */
export function suiTopUpBurn(chain: CctpPeerChain, amountMinor: bigint, burn: CctpBurn): SuiTopUpBurn {
  if (burn.destinationDomain !== SUI_CCTP_DOMAIN) throw new EvmBurnError('The plan does not mint on Sui.');
  if (burn.destinationCaller !== ANY_DESTINATION_CALLER) throw new EvmBurnError('The plan names a destination caller.');
  suiMintRecipient(burn.mintRecipient);
  const calls = buildEvmBurnCalls({ chain, amountMinor, burn });
  const chainId = calls.burn.chainId;
  return { ...calls, chainId, chainIdHex: `0x${chainId.toString(16)}`, amountMinor: amountMinor.toString() };
}

export type ExpectedInboundBurn = {
  sourceChain: CctpPeerChain;
  /** The business wallet on Sui. */
  wallet: string;
  /** The most Circle may take, as the burn was planned. */
  maxFeeMinor: bigint;
};

export type InboundBurnReading =
  | { state: 'pending' }
  | {
      state: 'complete';
      message: string;
      attestation: string;
      nonce: string;
      /** What was burned, and what the mint delivers after Circle's fee. */
      burnedMinor: bigint;
      mintsMinor: bigint;
      /** Who burned it on the source chain, in that chain's own form. */
      burner: string | null;
    }
  | { state: 'mismatch'; reason: string };

/**
 * Which of Circle's messages for a burn mints to this wallet, and is it
 * attested? It must come from the chain the top-up named, go to Sui, mint to
 * exactly this wallet, be relayable by anyone, and allow Circle no more than
 * the planned fee. The amount is reported, not assumed: the caller compares
 * it with the top-up.
 */
export function readInboundBurn(messages: IrisMessage[], expected: ExpectedInboundBurn): InboundBurnReading {
  const want = suiMintRecipient(expected.wallet);
  const sourceDomain = FUNDING_CHAINS[expected.sourceChain].cctpDomain;
  let pending = false;
  let reason: string | null = null;
  for (const m of messages) {
    if (m.status !== 'complete' || !m.attestation || !/^0x[0-9a-fA-F]+$/.test(m.attestation)) {
      pending = true;
      continue;
    }
    const msg = decodeMessageV2(m.message);
    if (!msg) continue;
    const burn = decodeBurnMessageV2(msg.body);
    if (!burn) continue;
    if (burn.mintRecipient.toLowerCase() !== want) continue;
    const not =
      msg.sourceDomain !== sourceDomain ? 'the message is from another chain'
      : msg.destinationDomain !== SUI_CCTP_DOMAIN ? 'the message does not mint on Sui'
      : !/^0x0{64}$/.test(msg.destinationCaller) ? 'the message names a destination caller'
      : /^0x0{64}$/.test(msg.nonce) ? 'the attested message has no nonce'
      : burn.maxFee > expected.maxFeeMinor ? 'the message allows Circle a higher fee than planned'
      : null;
    if (not) {
      reason ??= not;
      continue;
    }
    return {
      state: 'complete',
      message: m.message.toLowerCase(),
      attestation: m.attestation.toLowerCase(),
      nonce: msg.nonce,
      burnedMinor: burn.amount,
      mintsMinor: mintedAmount(burn),
      burner: burnerAddress(expected.sourceChain, burn.messageSender),
    };
  }
  if (pending) return { state: 'pending' };
  return { state: 'mismatch', reason: reason ?? 'Circle holds no message for this burn to this wallet' };
}
