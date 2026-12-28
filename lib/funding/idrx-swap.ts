/**
 * IDRX to USDC on Base, in the business's OWN wallet, through Li.Fi. The rules
 * and the reader are the shared ones (coin-swap.ts); this is what is IDRX's
 * own, and the shared ones under IDRX's names. The USDC then comes in as an
 * ordinary top-up from Base (near-origins.ts BASE_USDC).
 *
 * Sources, read 2026-12-26:
 *   - IDRX on Base 0x18Bc…3C22 has 2 decimals (the live quote's own token record).
 *   - GET li.quest/v1/quote: live answers for 50,000 to 200,000,000 IDRX.
 */
import { EVM_BURN_CHAINS, type EvmCall } from './cctp-evm-burn.ts';
import {
  SWAP_MAX_SLIPPAGE_BPS, SWAP_QUOTE_TTL_MS, SWAP_SLIPPAGE_BPS, USDC_DECIMALS,
  coinAllowanceCall, coinApproveCall, coinBalanceCall, coinCallProblem, coinPerUsdc, coinQuoteUrl, coinUsdcArrived, formatCoin, parseCoin, parseCoinQuote,
  type CoinQuoteView, type CoinSwapQuote, type CoinSwapRefusal, type SwapCoin,
} from './coin-swap.ts';

export { CoinSwapError as IdrxSwapError, LIFI_DIAMOND, LIFI_QUOTE_URL, LIFI_SWAP_SELECTORS, approvedAmount, evmWalletOf, readQuantity, readSwapCalldata, readUint256, usdcField, type SwapCalldata } from './coin-swap.ts';
export type IdrxSwapRefusal = CoinSwapRefusal;
export type IdrxSwapQuote = CoinSwapQuote;
export type IdrxQuoteView = CoinQuoteView;

export const BASE_CHAIN_ID = EVM_BURN_CHAINS.BASE.chainId;
export const BASE_CHAIN_HEX = `0x${BASE_CHAIN_ID.toString(16)}`;
export const IDRX_ADDRESS = '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22';
export const IDRX_DECIMALS = 2;
export const BASE_USDC_ADDRESS = EVM_BURN_CHAINS.BASE.usdc;
export const BASE_USDC_DECIMALS = USDC_DECIMALS;

/** Slippage asked for, and the most ever accepted. */
export const IDRX_SLIPPAGE_BPS = SWAP_SLIPPAGE_BPS;
export const IDRX_MAX_SLIPPAGE_BPS = SWAP_MAX_SLIPPAGE_BPS;
/** The most of the money's value a change may lose, by Li.Fi's own dollar figures: fee, spread and price impact together. */
export const IDRX_MAX_VALUE_LOSS_BPS = 150;
/** How long a price stands before it must be asked again. */
export const IDRX_QUOTE_TTL_MS = SWAP_QUOTE_TTL_MS;

export const IDRX: SwapCoin = {
  id: 'idrx',
  symbol: 'IDRX',
  address: IDRX_ADDRESS,
  decimals: IDRX_DECIMALS,
  chain: 'BASE',
  arrivesAs: 'BASE_USDC',
  maxValueLossBps: IDRX_MAX_VALUE_LOSS_BPS,
  rateDecimals: 2,
  example: '4,000,000',
};

export const parseIdrx = (text: unknown): bigint | null => parseCoin(IDRX, text);
export const formatIdrx = (minor: bigint): string => formatCoin(IDRX, minor);
export const idrxPerUsdc = (amountIn: bigint, usdcOut: bigint): string | null => coinPerUsdc(IDRX, amountIn, usdcOut);
export const idrxQuoteUrl = (input: Parameters<typeof coinQuoteUrl>[1]): string => coinQuoteUrl(IDRX, input);
export const swapCallProblem = (call: Parameters<typeof coinCallProblem>[1], want: Parameters<typeof coinCallProblem>[2]): string | null => coinCallProblem(IDRX, call, want);
export const parseIdrxQuote = (body: unknown, asked: Parameters<typeof parseCoinQuote>[2]): IdrxSwapQuote => parseCoinQuote(IDRX, body, asked);
export const idrxApproveCall = (amountIn: bigint): EvmCall => coinApproveCall(IDRX, amountIn);
export const idrxBalanceCall = (wallet: string) => coinBalanceCall(IDRX, wallet);
export const idrxAllowanceCall = (wallet: string) => coinAllowanceCall(IDRX, wallet);
export const usdcArrived = (receipt: unknown, wallet: string, txHash?: string): bigint | null => coinUsdcArrived(IDRX, receipt, wallet, txHash);
