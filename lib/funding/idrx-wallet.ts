/**
 * The shared wallet steps (coin-wallet.ts) for IDRX on Base, under IDRX's own
 * names. Tested in tests/funding-idrx-wallet.test.mjs.
 */
import { followCoinSwap, runCoinSwap, type CoinOutcome, type CoinRun, type CoinRunInput, type CoinStep, type CoinStopCode } from './coin-wallet.ts';
import type { Eip1193 } from './evm-wallet.ts';
import { IDRX } from './idrx-swap.ts';

export type IdrxStep = CoinStep;
export type IdrxStopCode = CoinStopCode;
export type IdrxRun = CoinRun;
export type IdrxRunInput = CoinRunInput;
export type IdrxOutcome = CoinOutcome;

export const runIdrxSwap = (eth: Eip1193, input: IdrxRunInput): Promise<IdrxRun> => runCoinSwap(IDRX, eth, input);
export const followIdrxSwap = (eth: Eip1193, input: Parameters<typeof followCoinSwap>[2]): Promise<IdrxOutcome> => followCoinSwap(IDRX, eth, input);
