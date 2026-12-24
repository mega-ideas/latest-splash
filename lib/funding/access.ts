/**
 * Which ways of adding money a business may use at its verification level
 * (decision of 2026-12-19). No I/O.
 *
 *   Still in onboarding   none: nothing moves before verification.
 *   Verified (ACTIVE)     every channel: other chains and tokens, card, bank.
 *   Declined, suspended   none.
 *
 * It answers through the same lane rule that decides what a business may
 * send (lib/payments/stablecoin-lane.ts), so the two cannot disagree.
 * This is whether the business MAY use a channel. Whether the channel is
 * switched on for this server is a separate question, asked elsewhere.
 */

import type { KybLifecycleState } from '../compliance/kyb-state.ts';
import { laneAccess, type Lane, type LaneAccess } from '../payments/stablecoin-lane.ts';
import type { FundingChannel } from './wallet-funding.ts';

const CHANNEL_LANE: Record<FundingChannel, Lane> = {
  // USDC (or USDT / USDsui) sent from a Sui wallet.
  wallet: 'STABLECOIN_WALLET',
  // A partner takes a bank transfer or a card payment.
  provider: 'FIAT_IN_USD',
  // USDC from another chain over CCTP, or another token through a swap route.
  cctp: 'FUND_CROSS_CHAIN',
  swap: 'FUND_CROSS_CHAIN',
};

export function fundingChannelLane(channel: FundingChannel): Lane {
  return CHANNEL_LANE[channel];
}

export function fundingChannelAccess(state: KybLifecycleState, channel: FundingChannel): LaneAccess {
  return laneAccess(state, CHANNEL_LANE[channel]);
}
