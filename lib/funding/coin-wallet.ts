/**
 * The steps the business's own wallet takes to change a coin (coin-swap.ts:
 * IDRX on Base, MYRC on Arbitrum) to USDC on that coin's chain: connect, be
 * the proven wallet, be on that chain, have the coin and the ETH for the
 * network fee, allow exactly the amount, send the swap, and read what arrived
 * from the receipt. The wallet signs and sends; Splash only asks it to.
 *
 * No React and no fetch, so every way it can stop is tested with a model
 * wallet (tests/funding-idrx-wallet.test.mjs, funding-myrc-wallet.test.mjs).
 * A stop always says what happened and what to do, and nothing is sent after
 * one.
 */
import { EVM_BURN_CHAINS } from './cctp-evm-burn.ts';
import { coinAllowanceCall, coinApproveCall, coinBalanceCall, coinCallProblem, coinUsdcArrived, formatCoin, readQuantity, readUint256, type CoinQuoteView, type SwapCoin } from './coin-swap.ts';
import { EVM_TX_HASH, shortAddress, walletErrorCode, walletErrorWords, type Eip1193 } from './evm-wallet.ts';
import { CHAIN_LABEL } from './near-origins.ts';

export type CoinStep = 'connecting' | 'reading' | 'allowing' | 'pricing' | 'sending';
export type CoinStopCode =
  | 'rejected' | 'wrong_wallet' | 'wrong_network' | 'unreadable' | `not_enough_${SwapCoin['id']}` | 'no_gas'
  | 'allow_failed' | 'allow_unseen' | 'allow_low' | 'no_price' | 'bad_call' | 'wallet_error' | 'left';
export type CoinRun =
  | { state: 'sent'; hash: string; quote: CoinQuoteView }
  /** The fresh price is lower than the one shown: nothing is sent until the person has seen it. */
  | { state: 'price_changed'; quote: CoinQuoteView }
  | { state: 'stopped'; code: CoinStopCode; message: string };

export type CoinRunInput = {
  /** The proven wallet that was priced, in lower case. */
  wallet: string;
  quote: CoinQuoteView;
  /** Ask the server for a new price of the same amount for the same wallet. */
  requote: () => Promise<{ ok: true; quote: CoinQuoteView } | { ok: false; message: string }>;
  onStep: (step: CoinStep) => void;
  /** False once the page has gone: nothing more is asked of the wallet. */
  live?: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/** A price this close to lapsing is asked again before the wallet is. */
const NEARLY_LAPSED_MS = 5_000;
/** Gas an approve() can use, counted with the swap's own limit. */
const APPROVE_GAS = 60_000n;
const RECEIPT_TRIES = 150;
const RECEIPT_WAIT_MS = 2_000;

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const stop = (code: CoinStopCode, message: string): CoinRun => ({ state: 'stopped', code, message });

/** ETH to six decimals, rounded up or down. */
function ethText(wei: bigint, up: boolean): string {
  const unit = 10n ** 12n;
  const micro = up ? (wei + unit - 1n) / unit : wei / unit;
  return `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;
}

async function onChain(eth: Eip1193, chainId: number): Promise<boolean> {
  const id = await eth.request({ method: 'eth_chainId' });
  return Number(id) === chainId;
}

/** Ask a node question without letting a failure look like a zero. */
const ask = (eth: Eip1193, method: string, params: unknown[]) => eth.request({ method, params }).catch(() => null);

/** The receipt of `hash`, once it is in a block. Null when it was not seen in time, or the page has gone. */
async function receiptOf(eth: Eip1193, hash: string, live: () => boolean, sleep: (ms: number) => Promise<void>): Promise<{ status?: unknown } | null> {
  for (let i = 0; i < RECEIPT_TRIES && live(); i += 1) {
    const receipt = (await ask(eth, 'eth_getTransactionReceipt', [hash])) as { status?: unknown } | null;
    if (receipt && typeof receipt.status === 'string') return receipt;
    await sleep(RECEIPT_WAIT_MS);
  }
  return null;
}

/** From "Connect" to the swap being sent. The person sees one or two requests in their wallet: the allowance if it is not there yet, and the swap. */
export async function runCoinSwap(coin: SwapCoin, eth: Eip1193, input: CoinRunInput): Promise<CoinRun> {
  const { onStep, requote } = input;
  const { chainId } = EVM_BURN_CHAINS[coin.chain];
  const chain = CHAIN_LABEL[coin.chain];
  const live = input.live ?? (() => true);
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? pause;
  const wallet = input.wallet.toLowerCase();
  let quote = input.quote;
  const amountIn = BigInt(quote.amountIn);
  const amount = `${formatCoin(coin, amountIn)} ${coin.symbol}`;
  const gone = () => stop('left', 'You left the page. Nothing was sent.');
  let sending = false;
  try {
    onStep('connecting');
    const accounts = await eth.request({ method: 'eth_requestAccounts' });
    const mine = Array.isArray(accounts) ? accounts.filter((a): a is string => typeof a === 'string') : [];
    if (mine.length === 0) return stop('rejected', walletErrorWords({ code: 4001 }));
    const from = mine.find((a) => a.toLowerCase() === wallet);
    if (!from) return stop('wrong_wallet', `Your browser wallet is open on ${shortAddress(mine[0])}, not on ${shortAddress(wallet)}, the wallet you chose here. Switch account in your wallet, then try again.`);
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] });
    const wrongNetwork = () => stop('wrong_network', `Your wallet is not on ${chain}. Switch it to ${chain}, then try again. Nothing was sent.`);
    if (!(await onChain(eth, chainId))) return wrongNetwork();

    onStep('reading');
    const readAllowance = async () => readUint256(await ask(eth, 'eth_call', [coinAllowanceCall(coin, wallet), 'latest']));
    const [balance, allowance, ether, gasPrice] = await Promise.all([
      ask(eth, 'eth_call', [coinBalanceCall(coin, wallet), 'latest']).then(readUint256),
      readAllowance(),
      ask(eth, 'eth_getBalance', [wallet, 'latest']).then(readQuantity),
      ask(eth, 'eth_gasPrice', []).then(readQuantity),
    ]);
    if (balance === null || allowance === null || ether === null) return stop('unreadable', `Your wallet could not read its balance on ${chain}. Nothing was sent; try again in a moment.`);
    if (balance < amountIn) return stop(`not_enough_${coin.id}`, `This wallet holds ${formatCoin(coin, balance)} ${coin.symbol} on ${chain}, less than the ${amount} you want to change. Enter a smaller amount.`);
    const need = gasPrice !== null && quote.gasLimit !== null ? (BigInt(quote.gasLimit) + (allowance < amountIn ? APPROVE_GAS : 0n)) * gasPrice : 0n;
    if (ether === 0n || ether < need) {
      return stop('no_gas', `${chain} charges its network fee in ETH, and this wallet holds ${ethText(ether, false)} ETH there.${need > 0n ? ` The fee can take up to ${ethText(need, true)} ETH.` : ''} Send this wallet a little ETH on ${chain}, then try again.`);
    }

    if (allowance < amountIn) {
      if (!live()) return gone();
      onStep('allowing');
      const allow = coinApproveCall(coin, amountIn);
      const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: allow.to, data: allow.data, value: allow.value }] });
      const receipt = typeof hash === 'string' && EVM_TX_HASH.test(hash) ? await receiptOf(eth, hash, live, sleep) : null;
      if (!live()) return gone();
      if (!receipt) return stop('allow_unseen', `The allowance is not in a block yet. Your ${coin.symbol} has not moved. Wait a minute, then try again: if it went through, you are not asked for it twice.`);
      if (receipt.status !== '0x1') return stop('allow_failed', `The allowance did not go through on ${chain}. Your ${coin.symbol} has not moved; try again.`);
      // Wallets let a person lower the amount before they sign, and a node can be a block behind.
      let allowed = await readAllowance();
      for (let i = 0; i < 5 && (allowed === null || allowed < amountIn) && live(); i += 1) {
        await sleep(RECEIPT_WAIT_MS);
        allowed = await readAllowance();
      }
      if (allowed === null || allowed < amountIn) return stop('allow_low', `Your wallet did not allow the full ${amount}. Your ${coin.symbol} has not moved; try again and keep the amount as it is.`);
    }

    // The price may have lapsed while the wallet was open. A new one is used only if it is no worse than the one the person saw.
    if (now() >= new Date(quote.expiresAt).getTime() - NEARLY_LAPSED_MS) {
      if (!live()) return gone();
      onStep('pricing');
      const fresh = await requote();
      if (!fresh.ok) return stop('no_price', fresh.message);
      if (fresh.quote.wallet.toLowerCase() !== wallet || BigInt(fresh.quote.amountIn) !== amountIn) return stop('no_price', 'The new price was for another change, so nothing was sent. Get a price again.');
      if (BigInt(fresh.quote.minOutMinor) < BigInt(quote.minOutMinor)) return { state: 'price_changed', quote: fresh.quote };
      quote = fresh.quote;
    }
    if (coinCallProblem(coin, quote.swap, { wallet, amountIn, minOut: BigInt(quote.minOutMinor) }) !== null) return stop('bad_call', 'That change did not match the price you saw, so it was not sent. Get a new price.');
    if (!(await onChain(eth, chainId))) return wrongNetwork();
    if (!live()) return gone();

    onStep('sending');
    sending = true;
    const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: quote.swap.to, data: quote.swap.data, value: '0x0' }] });
    if (typeof hash !== 'string' || !EVM_TX_HASH.test(hash)) return stop('wallet_error', unsure(coin));
    return { state: 'sent', hash, quote };
  } catch (error) {
    const code = walletErrorCode(error);
    if (code === 4001) return stop('rejected', walletErrorWords(error));
    if (code === 4902) return stop('wrong_network', walletErrorWords(error));
    // A wallet that fails after it was asked to send may have sent it: never said to be nothing.
    return stop('wallet_error', sending && code !== -32002 ? unsure(coin) : walletErrorWords(error));
  }
}

const unsure = (coin: SwapCoin): string => `Your wallet did not say whether it sent that. Look at its activity before you try again: if the change went through, your ${coin.symbol} is already USDC in the same wallet.`;

export type CoinOutcome =
  | { state: 'arrived'; usdcMinor: bigint }
  | { state: 'failed' }
  /** It succeeded, but no USDC transfer to this wallet could be read from the receipt. */
  | { state: 'unread' }
  | { state: 'unseen' };

/** Follow a sent swap to its receipt, and read the USDC that reached the wallet. */
export async function followCoinSwap(coin: SwapCoin, eth: Eip1193, input: { hash: string; wallet: string; live?: () => boolean; sleep?: (ms: number) => Promise<void> }): Promise<CoinOutcome> {
  const receipt = await receiptOf(eth, input.hash, input.live ?? (() => true), input.sleep ?? pause);
  if (!receipt) return { state: 'unseen' };
  if (receipt.status !== '0x1') return { state: 'failed' };
  const usdcMinor = coinUsdcArrived(coin, receipt, input.wallet, input.hash);
  return usdcMinor === null ? { state: 'unread' } : { state: 'arrived', usdcMinor };
}
