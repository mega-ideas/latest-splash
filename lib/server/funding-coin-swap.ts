/**
 * A price for changing a coin to USDC in the business's own wallet: IDRX on
 * Base (funding-idrx.ts) and MYRC on Arbitrum (funding-myrc.ts).
 * lib/funding/coin-swap.ts holds the rules and the reader.
 *
 * This only answers a question. The business's own wallet allows the exact
 * amount and sends the swap; the USDC lands back in that wallet; bringing it
 * in is the ordinary USDC top-up from that chain (funding-near.ts). Splash
 * holds nothing, signs nothing, sends nothing and stores nothing here.
 *
 * Asked only for a wallet the business has proven is its own: any other
 * wallet's USDC would be held when it came in, and a price for someone else's
 * wallet is nobody's business here.
 */
import { CoinSwapError, SWAP_QUOTE_TTL_MS, coinQuoteUrl, evmWalletOf, parseCoin, parseCoinQuote, type CoinQuoteView, type CoinSwapQuote, type FairRate, type SwapCoin } from '../funding/coin-swap.ts';
import { CHAIN_LABEL, originReadable } from '../funding/near-origins.ts';
import { walletIdentity } from '../funding/wallet-funding.ts';
import { confirmedLanes, nearRouteEnabled, type NearRoute } from './funding-near.ts';
import * as store from './wallet-funding-store.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

type Fetcher = typeof fetch;

const HTTP_TIMEOUT_MS = 15_000;
/** Li.Fi's largest answer so far was under 60 kB. */
const MAX_ANSWER_CHARS = 1_000_000;

export type CoinSwapDeps = {
  db: DrizzleDb;
  /** The session's org. Never from a request. */
  orgId: string;
  env: NodeJS.ProcessEnv;
  now: () => Date;
  network: 'mainnet' | 'testnet';
  nearRoute?: NearRoute | null;
  /** The public rate of a coin that has one (SwapCoin.fair). Null when it cannot be read. */
  fairRate?: () => Promise<FairRate | null>;
};

export type CoinSwapRefused = { ok: false; status: number; code: string; error: string };
const refuse = (status: number, code: string, error: string): CoinSwapRefused => ({ ok: false, status, code, error });

/**
 * Whether a coin is offered now: its own switch (`switchedOn`), and the lane
 * its USDC comes in by. Without that lane the business would be left with USDC
 * it cannot bring in here. Base is a lane with a switch and a check of its
 * own; Arbitrum is open whenever NEAR Intents is. Mainnet only: the swap moves
 * real money.
 */
export async function coinSwapOpen(coin: SwapCoin, switchedOn: boolean, deps: Pick<CoinSwapDeps, 'env' | 'network' | 'nearRoute'>): Promise<boolean> {
  if (!switchedOn || deps.network !== 'mainnet' || !deps.nearRoute || !nearRouteEnabled(deps.env)) return false;
  return originReadable(coin.arrivesAs, deps.env, await confirmedLanes(deps.nearRoute, deps.env));
}

/** What the browser is sent. The allowance is not: the browser builds that itself, for the exact amount. */
function quoteView(quote: CoinSwapQuote, now: Date): CoinQuoteView {
  return {
    wallet: quote.wallet,
    amountIn: quote.amountIn.toString(),
    estimatedOutMinor: quote.estimatedOut.toString(),
    minOutMinor: quote.minOut.toString(),
    feeIn: quote.feeIn.toString(),
    valueLostBps: quote.valueLostBps,
    ...(quote.fair ? { fair: quote.fair } : {}),
    slippageBps: quote.slippageBps,
    gasLimit: quote.gasLimit === null ? null : quote.gasLimit.toString(),
    expiresAt: new Date(now.getTime() + SWAP_QUOTE_TTL_MS).toISOString(),
    swap: quote.swap,
  };
}

const ANSWER_REFUSED = refuse(502, 'answer_refused', 'The price that came back was not for exactly this change, so it is not shown. Nothing was sent; try again.');

function refusedFor(coin: SwapCoin, code: CoinSwapError['code']): CoinSwapRefused {
  if (code === 'bad_request') return refuse(400, code, `Enter an amount of ${coin.symbol} and the ${CHAIN_LABEL[coin.chain]} wallet it is in.`);
  if (code === 'thin_market') return refuse(409, code, `Changing this much ${coin.symbol} now would lose more than ${coin.maxValueLossBps / 100}% of its value. Try a smaller amount, or try again later.`);
  if (code === 'no_price') return refuse(409, code, `There is no usable price for ${coin.symbol} right now. Nothing was sent; try again in a few minutes.`);
  if (coin.fair && code === 'fair_loss') return refuse(409, code, `Changing this much ${coin.symbol} now would lose more than ${coin.fair.maxLossBps / 100}% of its value, against ${coin.fair.source}’s rate. Try a smaller amount, or try again later.`);
  if (coin.fair && code === 'no_fair_rate') return refuse(503, code, `${coin.fair.source}’s rate could not be read, so there is no price for ${coin.symbol} that can be checked. Nothing was sent; try again later.`);
  return ANSWER_REFUSED;
}

/** Ask Li.Fi. Its key, when there is one, goes to Li.Fi in a header and nowhere else. */
async function askLiFi(coin: SwapCoin, url: string, env: NodeJS.ProcessEnv, fetcher: Fetcher): Promise<{ ok: true; body: unknown } | CoinSwapRefused> {
  const key = (env.LIFI_API_KEY ?? '').trim();
  let status: number;
  let text: string;
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...(key ? { 'x-lifi-api-key': key } : {}) },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      cache: 'no-store',
      // The key and the question go to this address only.
      redirect: 'error',
    });
    status = response.status;
    text = await response.text();
  } catch {
    return refuse(503, 'price_unreachable', 'Li.Fi could not be reached for a price. Nothing was sent; try again in a minute.');
  }
  if (status === 404) return refuse(409, 'no_market', `Nobody is trading this much ${coin.symbol} for USDC on ${CHAIN_LABEL[coin.chain]} right now. Try a smaller amount.`);
  if (status === 429) return refuse(503, 'price_busy', 'Li.Fi is busy. Nothing was sent; try again in a minute.');
  if (status < 200 || status >= 300) return refuse(503, 'price_unavailable', 'Li.Fi is not giving prices right now. Nothing was sent; try again in a few minutes.');
  if (text.length > MAX_ANSWER_CHARS) return ANSWER_REFUSED;
  try {
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return ANSWER_REFUSED;
  }
}

/** The price for changing `amount` of the coin in `from`, with the swap that wallet would send. Nothing is stored. */
export async function quoteCoinSwap(coin: SwapCoin, switchedOn: boolean, deps: CoinSwapDeps, input: { amount: unknown; from: unknown }, fetcher: Fetcher = fetch): Promise<{ ok: true; quote: CoinQuoteView } | CoinSwapRefused> {
  if (!(await coinSwapOpen(coin, switchedOn, deps))) return refuse(404, `${coin.id}_off`, `${coin.symbol} is not taken on this server.`);
  const amountIn = parseCoin(coin, input.amount);
  if (amountIn === null) return refuse(400, 'bad_amount', `Enter an amount of ${coin.symbol} with up to two decimals, like ${coin.example}.`);
  const wallet = evmWalletOf(input.from);
  if (!wallet) return refuse(400, 'bad_wallet', coin.chain === 'ARBITRUM' ? 'That is not an Arbitrum wallet address.' : 'That is not a Base wallet address.');
  const source = await store.sourceByFingerprint(deps.db, deps.orgId, 'wallet', walletIdentity('EVM', wallet).fingerprint);
  if (!source || source.status !== 'verified') {
    return refuse(409, 'wallet_not_proven', 'Save this wallet under Saved wallets and prove it is yours first. Money from a wallet you have not proven is held when it comes in.');
  }
  // Without the rate there would be no price to show, so Li.Fi is not asked either.
  const fairRate = coin.fair ? ((await deps.fairRate?.()) ?? null) : null;
  if (coin.fair && !fairRate) return refusedFor(coin, 'no_fair_rate');
  const asked = { amountIn, wallet, fairRate };
  const answer = await askLiFi(coin, coinQuoteUrl(coin, asked), deps.env, fetcher);
  if (!answer.ok) return answer;
  try {
    return { ok: true, quote: quoteView(parseCoinQuote(coin, answer.body, asked), deps.now()) };
  } catch (error) {
    if (!(error instanceof CoinSwapError)) throw error;
    // The reason only: no address, no amount, no key.
    console.warn(`[funding] a Li.Fi price for ${coin.symbol} was refused: ${error.message}`);
    return refusedFor(coin, error.code);
  }
}
