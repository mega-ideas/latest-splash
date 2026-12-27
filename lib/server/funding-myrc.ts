/**
 * MYRC on Arbitrum: its own switch, and the shared price (funding-coin-swap.ts)
 * asked for it. The USDC comes in as USDC on Arbitrum by NEAR Intents, which
 * has no switch beyond FUNDING_NEAR_INTENTS_ENABLED, so that must be on too.
 * What a change loses is measured against Bank Negara's rate for the dollar
 * (bank-negara-rate.ts); while that cannot be read there is no price.
 */
import { MYRC } from '../funding/myrc-swap.ts';
import { bankNegaraUsdRate } from './bank-negara-rate.ts';
import { coinSwapOpen, quoteCoinSwap, type CoinSwapDeps } from './funding-coin-swap.ts';

/** Its own switch: off unless true. */
export function myrcSwitchedOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.FUNDING_MYRC_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/** Whether MYRC is offered now. */
export const myrcOpen = (deps: Pick<CoinSwapDeps, 'env' | 'network' | 'nearRoute'>): Promise<boolean> => coinSwapOpen(MYRC, myrcSwitchedOn(deps.env), deps);

/** The price for changing `amount` MYRC in `from`, with the swap that wallet would send. Nothing is stored. */
export const quoteMyrcSwap = (deps: CoinSwapDeps, input: { amount: unknown; from: unknown }, fetcher: typeof fetch = fetch) => 
  quoteCoinSwap(MYRC, myrcSwitchedOn(deps.env), { ...deps, fairRate: () => bankNegaraUsdRate(deps.now(), fetcher) }, input, fetcher);
