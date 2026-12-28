/**
 * A local stablecoin to USDC on its own chain, in the business's OWN wallet,
 * through Li.Fi. Pure: it builds the question, reads the answer and builds
 * calldata. No network, no key, nothing signed. Each coin is a record
 * (SwapCoin): IDRX on Base (idrx-swap.ts) and MYRC on Arbitrum (myrc-swap.ts).
 *
 * NEAR Intents takes neither coin on any chain, and a swap across chains would
 * make a router the payer, so the deposit could not be tied to the business.
 * So a business that holds one first changes it to USDC inside its own wallet,
 * and the USDC lands back in that same wallet; then it is an ordinary USDC
 * top-up from that chain (near-origins.ts, the coin's `arrivesAs`). Splash
 * never holds the money, never signs, takes no fee in the swap and names no
 * integrator.
 *
 * Li.Fi's answer is not trusted. It is refused unless it is exactly the change
 * that was asked for: the chain, both tokens, both addresses, the amount, Li.Fi's
 * own contract as spender and as target, no ETH attached, slippage of at most
 * 1%, and no more of the value lost than the coin's own cap. The transaction
 * itself is read too: who receives the USDC, the least it accepts, and which
 * coin and how much it takes from the wallet are words in its calldata, and
 * they must agree.
 *
 * Sources:
 *   - Li.Fi's contract: li.quest/v1/chains, `diamondAddress` of 8453 (read
 *     2026-12-26) and of 42161 (2026-12-27). It is the same address on both.
 *   - lifinance/contracts GenericSwapFacet and GenericSwapFacetV3, the three
 *     functions below: (bytes32 transactionId, string integrator, string
 *     referrer, address receiver, uint256 minAmountOut, SwapData), where
 *     SwapData is (address callTo, address approveTo, address sendingAssetId,
 *     address receivingAssetId, uint256 fromAmount, bytes callData, bool
 *     requiresDeposit).
 */
import { APPROVE_SELECTOR, EVM_BURN_CHAINS, addressWord, encodeApprove, type EvmCall } from './cctp-evm-burn.ts';

/** A coin a business changes to USDC in its own wallet before it sends that USDC in. */
export type SwapCoin = {
  /** Its name in the app: the route /api/wallet/funding/<id>, its entry in the Add funds options, and the form's field ids. */
  id: 'idrx' | 'myrc';
  symbol: string;
  address: string;
  /** Two or more. A person writes and reads the first two; anything finer is the chain's own. */
  decimals: number;
  /** The one chain it is changed on. That chain's id and Circle's own USDC there are in EVM_BURN_CHAINS. */
  chain: 'BASE' | 'ARBITRUM';
  /** The ordinary top-up its USDC comes in by afterwards. */
  arrivesAs: 'BASE_USDC' | 'ARB_USDC';
  /** The most of the money's value a change may lose, by Li.Fi's own dollar figures: fee, spread and price impact together. */
  maxValueLossBps: number;
  /**
   * Set for a coin whose Li.Fi price is not its money's worth. The loss is then
   * also measured against this public rate (FairRate), that is the loss shown,
   * it has a cap of its own, and without the rate there is no price.
   */
  fair?: { source: string; currency: string; maxLossBps: number };
  /** Decimals shown when a price is read as so many of this coin for one USDC. */
  rateDecimals: number;
  /** An ordinary amount, as the form and its messages write one. */
  example: string;
};

/** What a bank asks for one US dollar in the coin's own money, from a public source a business can look up itself. */
export type FairRate = {
  /** In ten-thousandths: 41590n is 4.1590. */
  perUsd: bigint;
  /** The day the source gave it for: "2026-12-24". */
  date: string;
};
const FAIR_RATE_DECIMALS = 4;

export const USDC_DECIMALS = 6;
/** Li.Fi's contract, at the same address on Base and on Arbitrum: the only spender and the only target ever accepted. */
export const LIFI_DIAMOND = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
export const LIFI_QUOTE_URL = 'https://li.quest/v1/quote';

/** Slippage asked for, and the most ever accepted. */
export const SWAP_SLIPPAGE_BPS = 50;
export const SWAP_MAX_SLIPPAGE_BPS = 100;
/** How long a price stands before it must be asked again. */
export const SWAP_QUOTE_TTL_MS = 60_000;

/** keccak256("Transfer(address,address,uint256)"). */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BALANCE_OF_SELECTOR = '0x70a08231';
const ALLOWANCE_SELECTOR = '0xdd62ed3e';
/** Li.Fi's functions that take an ERC-20 and pay out an ERC-20 on one chain. `list` when the swaps are an array. */
export const LIFI_SWAP_SELECTORS: Readonly<Record<string, { name: string; list: boolean }>> = {
  '0x5fd9ae2e': { name: 'swapTokensMultipleV3ERC20ToERC20', list: true },
  '0x4666fc80': { name: 'swapTokensSingleV3ERC20ToERC20', list: false },
  '0x4630a0d8': { name: 'swapTokensGeneric', list: true },
};

/**
 * Why there is no price. `thin_market`: too much of the value would be lost.
 * `no_price`: no dollar figures to judge it by. `fair_loss` and
 * `no_fair_rate`: the same two against the coin's public rate, for a coin that
 * has one. `answer_refused`: the answer is
 * not the change that was asked for. The message is for the server's log, and
 * names no address.
 */
export type CoinSwapRefusal = 'bad_request' | 'thin_market' | 'no_price' | 'fair_loss' | 'no_fair_rate' | 'answer_refused';

export class CoinSwapError extends Error {
  readonly code: CoinSwapRefusal;
  constructor(message: string, code: CoinSwapRefusal) {
    super(message);
    this.name = 'CoinSwapError';
    this.code = code;
  }
}

const same = (a: unknown, b: string): boolean => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a) && a.toLowerCase() === b.toLowerCase();

/** The address as Li.Fi and the chain take it, or null: 0x and 40 hex digits, a good checksum if it has one, and not the zero address. */
export function evmWalletOf(value: unknown): string | null {
  if (typeof value !== 'string' || /^0x0{40}$/.test(value)) return null;
  try {
    return `0x${addressWord(value).slice(24)}`;
  } catch {
    return null;
  }
}

// ─── Amounts ────────────────────────────────────────────────────────────────

/** "4000000", "4,000,000" or "4,000,000.50" of the coin in its smallest unit, or null. Never a float. */
export function parseCoin(coin: SwapCoin, text: unknown): bigint | null {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const hundredths = BigInt(m[1].replace(/,/g, '')) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  return hundredths > 0n ? hundredths * perHundredth(coin) : null;
}

/** The coin's smallest units in a hundredth of it: 1 for IDRX (2 decimals), 10^16 for MYRC (18). */
const perHundredth = (coin: SwapCoin): bigint => 10n ** BigInt(coin.decimals - 2);
const grouped = (whole: bigint): string => whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fixed = (units: bigint, places: number): string => {
  const one = 10n ** BigInt(places);
  return `${grouped(units / one)}.${(units % one).toString().padStart(places, '0')}`;
};

/** The coin to its hundredth: 400000050n IDRX is "4,000,000.50". Anything finer is rounded down, or up for a cost. */
export function formatCoin(coin: SwapCoin, minor: bigint, round: 'down' | 'up' = 'down'): string {
  const unit = perHundredth(coin);
  return fixed(round === 'up' ? (minor + unit - 1n) / unit : minor / unit, 2);
}

/** USDC in its smallest unit as a plain decimal for an amount field: 216582901n is "216.582901". */
export function usdcField(minor: bigint): string {
  const frac = (minor % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${minor / 1_000_000n}${frac ? `.${frac}` : ''}`;
}

/** How many of the coin one USDC costs at this price. Rounded up, so it never looks better than it is. */
export function coinPerUsdc(coin: SwapCoin, amountIn: bigint, usdcOut: bigint): string | null {
  if (amountIn <= 0n || usdcOut <= 0n) return null;
  const over = usdcOut * 10n ** BigInt(coin.decimals);
  return fixed((amountIn * 10n ** BigInt(USDC_DECIMALS + coin.rateDecimals) + over - 1n) / over, coin.rateDecimals);
}

// ─── The question ───────────────────────────────────────────────────────────

/** The one request made to Li.Fi: the same wallet on both sides, no integrator and no fee of ours. */
export function coinQuoteUrl(coin: SwapCoin, input: { amountIn: bigint; wallet: string; slippageBps?: number }): string {
  const { chainId, usdc } = EVM_BURN_CHAINS[coin.chain];
  const slippageBps = input.slippageBps ?? SWAP_SLIPPAGE_BPS;
  const wallet = evmWalletOf(input.wallet);
  if (!wallet) throw new CoinSwapError('Not an EVM address.', 'bad_request');
  if (input.amountIn <= 0n) throw new CoinSwapError('No amount.', 'bad_request');
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > SWAP_MAX_SLIPPAGE_BPS) throw new CoinSwapError('Slippage out of range.', 'bad_request');
  const query = new URLSearchParams({
    fromChain: String(chainId),
    toChain: String(chainId),
    fromToken: coin.address,
    toToken: usdc,
    fromAmount: input.amountIn.toString(),
    fromAddress: wallet,
    toAddress: wallet,
    slippage: (slippageBps / 10_000).toString(),
  });
  return `${LIFI_QUOTE_URL}?${query.toString()}`;
}

// ─── The transaction, read back ─────────────────────────────────────────────

export type SwapCalldata = {
  receiver: string;
  minOut: bigint;
  /** What the first swap takes: Li.Fi's contract pulls it from the wallet. */
  takes: { token: string; amount: bigint };
  /** True when a later swap would pull something from the wallet too. */
  takesMore: boolean;
  /** The coin the last swap pays out. */
  pays: string;
};

const MAX_CALLDATA_BYTES = 128 * 1024;
const MAX_SWAPS = 32;

/** Read Li.Fi's calldata, or null when it is not one of the functions above or does not read cleanly. */
export function readSwapCalldata(data: unknown): SwapCalldata | null {
  if (typeof data !== 'string' || !/^0x[0-9a-fA-F]+$/.test(data) || data.length % 2 !== 0 || data.length > 2 + MAX_CALLDATA_BYTES * 2) return null;
  const fn = Object.hasOwn(LIFI_SWAP_SELECTORS, data.slice(0, 10).toLowerCase()) ? LIFI_SWAP_SELECTORS[data.slice(0, 10).toLowerCase()] : null;
  if (!fn) return null;
  const body = data.slice(10).toLowerCase();
  /** The 32-byte word at a byte offset. */
  const at = (offset: number): bigint | null => {
    if (!Number.isInteger(offset) || offset < 0 || (offset + 32) * 2 > body.length) return null;
    return BigInt(`0x${body.slice(offset * 2, (offset + 32) * 2)}`);
  };
  const pointer = (offset: number): number | null => {
    const v = at(offset);
    return v !== null && v <= BigInt(MAX_CALLDATA_BYTES) ? Number(v) : null;
  };
  const address = (offset: number): string | null => {
    const v = at(offset);
    return v !== null && v < 1n << 160n ? `0x${v.toString(16).padStart(40, '0')}` : null;
  };
  const receiver = address(3 * 32);
  const minOut = at(4 * 32);
  const start = pointer(5 * 32);
  if (receiver === null || minOut === null || start === null) return null;
  const tuples: number[] = [];
  if (fn.list) {
    const count = pointer(start);
    if (count === null || count < 1 || count > MAX_SWAPS) return null;
    for (let i = 0; i < count; i += 1) {
      const p = pointer(start + 32 + i * 32);
      if (p === null) return null;
      tuples.push(start + 32 + p);
    }
  } else {
    tuples.push(start);
  }
  const swaps: Array<{ token: string; pays: string; amount: bigint; deposit: boolean }> = [];
  for (const t of tuples) {
    const token = address(t + 2 * 32);
    const pays = address(t + 3 * 32);
    const amount = at(t + 4 * 32);
    const deposit = at(t + 6 * 32);
    if (token === null || pays === null || amount === null || (deposit !== 0n && deposit !== 1n)) return null;
    swaps.push({ token, pays, amount, deposit: deposit === 1n });
  }
  return { receiver, minOut, takes: { token: swaps[0].token, amount: swaps[0].amount }, takesMore: swaps.slice(1).some((s) => s.deposit), pays: swaps[swaps.length - 1].pays };
}

/**
 * What is wrong with a swap transaction, or null when it is exactly this
 * change. Asked on the server when the price is read, and again in the browser
 * just before the wallet is asked to send it.
 */
export function coinCallProblem(coin: SwapCoin, call: { chainId: unknown; to: unknown; data: unknown; value: unknown }, want: { wallet: string; amountIn: bigint; minOut: bigint }): string | null {
  const { chainId, usdc } = EVM_BURN_CHAINS[coin.chain];
  if (call.chainId !== chainId) return 'the transaction is for another chain';
  if (!same(call.to, LIFI_DIAMOND)) return 'the transaction goes to another contract';
  if (typeof call.value !== 'string' || !/^(0x0{1,64}|0)$/.test(call.value)) return 'the transaction sends ETH with it';
  const read = readSwapCalldata(call.data);
  if (!read) return 'the transaction could not be read';
  if (!same(read.receiver, want.wallet)) return 'the transaction pays another wallet';
  if (!same(read.takes.token, coin.address)) return 'the transaction takes another coin';
  if (read.takes.amount !== want.amountIn) return 'the transaction takes another amount';
  if (read.takesMore) return 'the transaction takes more than one payment';
  if (!same(read.pays, usdc)) return 'the transaction pays another coin';
  if (want.minOut <= 0n || read.minOut < want.minOut) return 'the transaction accepts less than the price shown';
  return null;
}

// ─── The answer ─────────────────────────────────────────────────────────────

/** What a change loses against the coin's public rate, and the rate, as they are shown. */
export type FairLoss = { source: string; currency: string; perUsd: string; date: string; /** In basis points, rounded up. */ lossBps: number };

export type CoinSwapQuote = {
  wallet: string;
  /** The coin in its smallest unit. */
  amountIn: bigint;
  /** USDC in its smallest unit (6 decimals): expected, and the least the transaction accepts. */
  estimatedOut: bigint;
  minOut: bigint;
  /** Li.Fi's own fee, in the coin, already inside the price. */
  feeIn: bigint;
  /** Value lost by Li.Fi's own dollar figures, in basis points, rounded up. */
  valueLostBps: number;
  /** Only for a coin with a public rate. */
  fair?: FairLoss;
  slippageBps: number;
  /** Li.Fi's gas limit, only to tell whether the wallet has enough ETH. Null when it gave none that can be read. */
  gasLimit: bigint | null;
  approve: EvmCall;
  swap: EvmCall;
};

/** A price as the browser is sent it: every amount a string in the coin's smallest unit. */
export type CoinQuoteView = {
  wallet: string;
  amountIn: string;
  estimatedOutMinor: string;
  minOutMinor: string;
  feeIn: string;
  valueLostBps: number;
  fair?: FairLoss;
  slippageBps: number;
  gasLimit: string | null;
  expiresAt: string;
  swap: EvmCall;
};

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const uint = (v: unknown): bigint | null => (typeof v === 'string' && /^\d{1,30}$/.test(v) ? BigInt(v) : null);

/** A dollar figure ("217.2057") in millionths of a dollar, or null. Rounded down. */
function usdMicros(v: unknown): bigint | null {
  const m = typeof v === 'string' ? /^(\d{1,12})(?:\.(\d{1,40}))?$/.exec(v) : null;
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').slice(0, 6).padEnd(6, '0')) : null;
}

/** What `amountIn` of the coin loses when it becomes `usdcOut`, against the coin's public rate, with a USDC as one dollar. */
function fairLossOf(fair: NonNullable<SwapCoin['fair']>, coin: SwapCoin, amountIn: bigint, usdcOut: bigint, rate: FairRate | null | undefined): FairLoss {
  if (!rate || rate.perUsd <= 0n) throw new CoinSwapError('no public rate to judge it by', 'no_fair_rate');
  // Both sides in the coin's own money, brought to the same number of decimals.
  const paid = amountIn * 10n ** BigInt(USDC_DECIMALS + FAIR_RATE_DECIMALS);
  const worth = usdcOut * rate.perUsd * 10n ** BigInt(coin.decimals);
  const lost = paid > worth ? paid - worth : 0n;
  if (lost * 10_000n > paid * BigInt(fair.maxLossBps)) throw new CoinSwapError('too much of the value is lost against the public rate', 'fair_loss');
  return { source: fair.source, currency: fair.currency, perUsd: fixed(rate.perUsd, FAIR_RATE_DECIMALS), date: rate.date, lossBps: Number((lost * 10_000n + paid - 1n) / paid) };
}

/** Li.Fi's answer to `asked`, or a refusal. Nothing in it is used that was not checked. */
export function parseCoinQuote(coin: SwapCoin, body: unknown, asked: { amountIn: bigint; wallet: string; slippageBps?: number; fairRate?: FairRate | null }): CoinSwapQuote {
  const { chainId, usdc } = EVM_BURN_CHAINS[coin.chain];
  const refuse = (why: string): never => { throw new CoinSwapError(why, 'answer_refused'); };
  const slippageBps = asked.slippageBps ?? SWAP_SLIPPAGE_BPS;
  const wallet = evmWalletOf(asked.wallet) ?? refuse('no wallet was asked for');
  const quote = obj(body);
  const action = obj(quote.action);
  const estimate = obj(quote.estimate);
  const request = obj(quote.transactionRequest);
  const from = obj(action.fromToken);
  const to = obj(action.toToken);

  if (action.fromChainId !== chainId || action.toChainId !== chainId || from.chainId !== chainId || to.chainId !== chainId) refuse('another chain');
  if (!same(from.address, coin.address) || from.decimals !== coin.decimals) refuse('another coin to change');
  if (!same(to.address, usdc) || to.decimals !== USDC_DECIMALS) refuse('another coin to receive');
  if (!same(action.fromAddress, wallet) || !same(action.toAddress, wallet)) refuse('another wallet');
  if (uint(action.fromAmount) !== asked.amountIn || uint(estimate.fromAmount) !== asked.amountIn) refuse('another amount');
  if (!same(estimate.approvalAddress, LIFI_DIAMOND)) refuse('another contract to allow');

  const slippage = action.slippage;
  if (typeof slippage !== 'number' || !Number.isFinite(slippage) || slippage < 0 || slippage > SWAP_MAX_SLIPPAGE_BPS / 10_000 || slippage > slippageBps / 10_000 + 1e-9) refuse('more slippage than was asked for');
  const estimatedOut = uint(estimate.toAmount) ?? refuse('no amount to receive');
  const minOut = uint(estimate.toAmountMin) ?? refuse('no least amount to receive');
  // The least must be the expected amount less the slippage, to a unit of rounding.
  if (minOut <= 0n || minOut > estimatedOut || (minOut + 1n) * 10_000n < estimatedOut * BigInt(10_000 - slippageBps)) refuse('a least amount that does not match the slippage');

  // Fees: only ones already inside the price, and none for an integrator.
  let feeIn = 0n;
  for (const raw of Array.isArray(estimate.feeCosts) ? estimate.feeCosts : []) {
    const fee = obj(raw);
    if (fee.included !== true) refuse('a fee outside the price');
    const split = obj(fee.feeSplit);
    if (split.integratorFee !== undefined && uint(split.integratorFee) !== 0n) refuse('an integrator fee');
    const amount = uint(fee.amount) ?? refuse('a fee that cannot be read');
    if (same(obj(fee.token).address, coin.address)) feeIn += amount;
  }
  if (feeIn >= asked.amountIn) refuse('a fee as large as the amount');

  if (request.from !== undefined && !same(request.from, wallet)) refuse('a transaction from another wallet');
  const swap = { chainId: request.chainId, to: request.to, data: request.data, value: request.value };
  const problem = coinCallProblem(coin, swap, { wallet, amountIn: asked.amountIn, minOut });
  if (problem) refuse(problem);

  // The value lost, by their own dollar figures. A USDC is never counted as more than a dollar.
  const usdIn = usdMicros(estimate.fromAmountUSD);
  const usdOut = usdMicros(estimate.toAmountUSD);
  if (usdIn === null || usdOut === null || usdIn <= 0n || usdOut <= 0n) throw new CoinSwapError('no dollar figures', 'no_price');
  const fair = coin.fair ? fairLossOf(coin.fair, coin, asked.amountIn, estimatedOut, asked.fairRate) : undefined;
  const worth = usdOut < estimatedOut ? usdOut : estimatedOut;
  const lost = usdIn > worth ? usdIn - worth : 0n;
  if (lost * 10_000n > usdIn * BigInt(coin.maxValueLossBps)) throw new CoinSwapError('too much of the value is lost', 'thin_market');

  const gas = typeof request.gasLimit === 'string' && /^0x[0-9a-fA-F]{1,10}$/.test(request.gasLimit) ? BigInt(request.gasLimit) : null;
  return {
    wallet, amountIn: asked.amountIn, estimatedOut, minOut, feeIn, slippageBps,
    valueLostBps: Number((lost * 10_000n + usdIn - 1n) / usdIn),
    ...(fair ? { fair } : {}),
    gasLimit: gas !== null && gas > 0n && gas <= 60_000_000n ? gas : null,
    approve: coinApproveCall(coin, asked.amountIn),
    swap: { chainId, to: LIFI_DIAMOND, data: request.data as string, value: '0x0' },
  };
}

// ─── What the wallet is asked to read and sign ──────────────────────────────

/** Let Li.Fi's contract take exactly `amountIn` of the coin, and no more. */
export function coinApproveCall(coin: SwapCoin, amountIn: bigint): EvmCall {
  return { chainId: EVM_BURN_CHAINS[coin.chain].chainId, to: coin.address, data: encodeApprove(LIFI_DIAMOND, amountIn), value: '0x0' };
}

/** eth_call: the wallet's balance of the coin, and what Li.Fi's contract may already take of it. */
export const coinBalanceCall = (coin: SwapCoin, wallet: string) => ({ to: coin.address, data: BALANCE_OF_SELECTOR + addressWord(wallet) });
export const coinAllowanceCall = (coin: SwapCoin, wallet: string) => ({ to: coin.address, data: ALLOWANCE_SELECTOR + addressWord(wallet) + addressWord(LIFI_DIAMOND) });

/** A uint256 answered by eth_call, or null. */
export function readUint256(result: unknown): bigint | null {
  return typeof result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(result) ? BigInt(result) : null;
}

/** A quantity answered by a node ("0x5b8d80"), or null. */
export function readQuantity(result: unknown): bigint | null {
  return typeof result === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(result) ? BigInt(result) : null;
}

/** The amount an approve() call allows, or null when it is not an approval of Li.Fi's contract. */
export function approvedAmount(data: string): bigint | null {
  const head = APPROVE_SELECTOR + addressWord(LIFI_DIAMOND);
  return data.length === head.length + 64 && data.toLowerCase().startsWith(head.toLowerCase()) ? readUint256(`0x${data.slice(head.length)}`) : null;
}

/**
 * The USDC that reached `wallet` in this transaction, from the receipt's own
 * Transfer logs of the USDC on the coin's chain. Null when the transaction did
 * not succeed, is another one, or paid the wallet nothing.
 */
export function coinUsdcArrived(coin: SwapCoin, receipt: unknown, wallet: string, txHash?: string): bigint | null {
  const r = obj(receipt);
  if (r.status !== '0x1') return null;
  if (txHash !== undefined && (typeof r.transactionHash !== 'string' || r.transactionHash.toLowerCase() !== txHash.toLowerCase())) return null;
  const mine = `0x${addressWord(wallet)}`;
  let total = 0n;
  for (const raw of Array.isArray(r.logs) ? r.logs : []) {
    const log = obj(raw);
    const topics = Array.isArray(log.topics) ? log.topics.map((t) => String(t).toLowerCase()) : [];
    if (log.removed === true || !same(log.address, EVM_BURN_CHAINS[coin.chain].usdc) || topics.length !== 3 || topics[0] !== TRANSFER_TOPIC) continue;
    const amount = readUint256(log.data);
    if (amount === null) continue;
    if (topics[2] === mine && topics[1] !== mine) total += amount;
  }
  return total > 0n ? total : null;
}
