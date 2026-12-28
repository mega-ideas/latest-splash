/**
 * MYRC, the ringgit stablecoin by BLOX (one MYRC is one ringgit), to USDC on
 * Arbitrum One, in the business's OWN wallet, through Li.Fi. The rules and the
 * reader are the shared ones (coin-swap.ts); this is what is MYRC's own. The
 * USDC then comes in as an ordinary top-up from Arbitrum (near-origins.ts
 * ARB_USDC).
 *
 * Sources, read 2026-12-27:
 *   - The address: blox.my/myrc. The contract there answers "MYRC" and 18
 *     decimals (eth_call on arb1.arbitrum.io, chain id 42161).
 *   - NEAR Intents' token list (1click.chaindefuser.com/v0/tokens) has no MYRC.
 *   - GET li.quest/v1/quote for 100 to 50,000 MYRC, below.
 *   - Its main pool: Uniswap V3 MYRC/USDT0 0x98E4…ebA6, a 0.3% fee, holding
 *     349,830 MYRC and 40,062 USDT0. The USDT0 is then swapped to USDC.
 *   - Bank Negara Malaysia's selling rate for a dollar: 4.1590, of 2026-12-24
 *     (lib/server/bank-negara-rate.ts).
 */
import type { SwapCoin } from './coin-swap.ts';

export const MYRC_ADDRESS = '0x3eD03E95DD894235090B3d4A49E0C3239EDcE59e';

/**
 * 2.5%, against Bank Negara's selling rate: the real loss, and the one shown.
 * On 2026-12-27 it was 1.84% at 1,000 MYRC, 2.11% at 20,000 and 2.58% at
 * 50,000, which is refused. About 1.8% is there at any size (the pool values a
 * MYRC under a ringgit, and there are fees); the rest is the size, in a thin
 * pool. So this lets an ordinary change through and stops one that is too big
 * for the pool, or a pool that has moved further from the ringgit.
 */
export const MYRC_MAX_FAIR_LOSS_BPS = 250;

/**
 * The second check: the same 2.5%, by Li.Fi's own dollar figures. It is never
 * tighter than the first, because Li.Fi's price for a MYRC wanders between the
 * pool's and the ringgit's, and the same change then seems to lose more or less.
 * On 2026-12-27 it was $0.2368 (a ringgit was $0.2404) and 1,000 MYRC lost 0.35%
 * by it. On 2026-12-29 it was $0.2389 and every size, from 1 MYRC, lost 1.45%,
 * while the real loss had only gone from 1.84% to 1.98%. The 1% this cap was at
 * first refused all of them.
 *
 * It still stops what the first cannot see: a MYRC worth more than a ringgit in
 * the market, changed for much less than that.
 */
export const MYRC_MAX_VALUE_LOSS_BPS = MYRC_MAX_FAIR_LOSS_BPS;

export const MYRC: SwapCoin = {
  id: 'myrc',
  symbol: 'MYRC',
  address: MYRC_ADDRESS,
  decimals: 18,
  chain: 'ARBITRUM',
  arrivesAs: 'ARB_USDC',
  maxValueLossBps: MYRC_MAX_VALUE_LOSS_BPS,
  fair: { source: 'Bank Negara', currency: 'MYR', maxLossBps: MYRC_MAX_FAIR_LOSS_BPS },
  // A bank quotes the ringgit to four: "4.2366" can be held against it, "4.24" cannot.
  rateDecimals: 4,
  example: '1,000',
};
