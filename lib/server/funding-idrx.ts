/**
 * IDRX on Base: its own switch, and the shared price (funding-coin-swap.ts)
 * asked for it. The USDC comes in by the Base lane of NEAR Intents, so that
 * lane must be open too.
 */
import { IDRX } from '../funding/idrx-swap.ts';
import { coinSwapOpen, quoteCoinSwap, type CoinSwapDeps } from './funding-coin-swap.ts';

export type IdrxDeps = CoinSwapDeps;

/** Its own switch: off unless true. */
export function idrxSwitchedOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.FUNDING_IDRX_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/** Whether IDRX is offered now. */
export const idrxOpen = (deps: Pick<IdrxDeps, 'env' | 'network' | 'nearRoute'>): Promise<boolean> => coinSwapOpen(IDRX, idrxSwitchedOn(deps.env), deps);

/** The price for changing `amount` IDRX in `from`, with the swap that wallet would send. Nothing is stored. */
export const quoteIdrxSwap = (deps: IdrxDeps, input: { amount: unknown; from: unknown }, fetcher: typeof fetch = fetch) => quoteCoinSwap(IDRX, idrxSwitchedOn(deps.env), deps, input, fetcher);
