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
 * The second check: 1%, tighter than IDRX's 1.5%. Lost by Li.Fi's own dollar figures on
 * 2026-12-27: 0.34% at 100 MYRC, 0.35% at 1,000, 0.41% at 5,000, 0.63% at
 * 20,000 and 1.10% at 50,000, which is refused. Li.Fi's fee is 0.25% of that;
 * what grows with the size is the thin pool.
 *
 * It cannot be the only one. Li.Fi prices a MYRC from that same pool, not from
 * the ringgit: $0.2368, when a ringgit was worth $0.2404. So about 1.5% is
 * already gone before it starts to count. IDRX has no such gap: Li.Fi's price
 * for it was within 0.1% of the rupiah (18,416 against 18,429).
 */
export const MYRC_MAX_VALUE_LOSS_BPS = 100;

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
