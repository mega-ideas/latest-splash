/**
 * The coins and chains Splash takes in by NEAR Intents' 1Click route, as
 * data. Pure and client-safe: no I/O, no key, no Node module. The wire format
 * and the address checks are in near-intents.ts; the landing reads this list
 * so it never offers a coin the product does not take.
 *
 * Asset ids and token contracts are copied from the route's own token list
 * (GET https://1click.chaindefuser.com/v0/tokens): Tron and Solana on
 * 2026-12-19, Arbitrum ('arb') and Robinhood Chain ('hood') on 2026-12-20,
 * BNB Chain ('bsc', chain id 56) on 2026-12-22. They are never built from
 * parts. BNB Chain's ids end in .omdep.near, not .omft.near, and its token
 * list also carries a "(DEPRECATED)" twin of each coin (nep245:v2_1.omni.hot.tg:56_...)
 * on the same contract: only the nep141 ids below are taken, and the server
 * confirms them against the live list before the lane is offered
 * (lib/funding/route-tokens.ts checkLaneTokenList). Native BNB ('bnb.omdep.near')
 * and ETH on Ethereum ('eth', chain id 1) are from the same list on 2026-12-22.
 * USDC, ETH and WETH on Base ('base', chain id 8453) are from the list of 2026-12-26.
 *
 * BNB Chain is a lane of its own: offered only when FUNDING_NEAR_INTENTS_ENABLED
 * and FUNDING_NEAR_BSC_ENABLED are both on and that check has passed
 * (LANE_FLAG, CHECKED_LANES below). USDT, USDC and the chain's own BNB are
 * taken there, all with 18 decimals. Ethereum is a lane of its own in the same
 * way (FUNDING_NEAR_ETHEREUM_ENABLED), for ETH only: USDC on Ethereum comes in
 * by Circle. Base is a lane of its own in the same way
 * (FUNDING_NEAR_BASE_ENABLED), for USDC, ETH and WETH: USDC on Base may also
 * come in by Circle, as USDC on Arbitrum does. IDRX is not on the route's list
 * on any chain: a business changes it to USDC in its own wallet first
 * (idrx-swap.ts), and that USDC comes in here. MYRC is the same, on Arbitrum
 * (myrc-swap.ts).
 *
 * Dollar stablecoins, and (Sky, 20 Dec 2026) coins whose price moves: ETH,
 * WETH, ARB, GMX, SWEAT, BNB, and native TRX on Tron and SOL on Solana
 * ('volatile'). Memecoins are not taken (Sky, 20 Dec 2026): a payer swaps
 * them to TRX or SOL first, and pays in that. A coin
 * whose price moves is taken only through a quote that locks its USDC out
 * (EXACT_INPUT, the same slippage cap and deadline, refunded to the sending
 * wallet if the route cannot deliver), under the lower caps in
 * PRICE_EXPOSED_LIMITS, and the USDC shown is an estimate until it lands.
 * USDG is on the route's list only on Robinhood Chain (not on Solana or
 * Arbitrum), so it is taken only there. USDe stays off everywhere off Sui
 * (Sky, 20 Dec 2026); Ethena's coin on Sui is kept as it is
 * (sui-stablecoins.ts), not through this route.
 */

export type OriginChain = 'TRON' | 'SOLANA' | 'ARBITRUM' | 'ROBINHOOD' | 'BSC' | 'ETHEREUM' | 'BASE';
export type EvmOriginChain = 'ARBITRUM' | 'ROBINHOOD' | 'BSC' | 'ETHEREUM' | 'BASE';
export const EVM_ORIGIN_CHAINS: readonly EvmOriginChain[] = ['ARBITRUM', 'ROBINHOOD', 'BSC', 'ETHEREUM', 'BASE'];

export function isEvmOriginChain(chain: unknown): chain is EvmOriginChain {
  return typeof chain === 'string' && (EVM_ORIGIN_CHAINS as readonly string[]).includes(chain);
}

/** The route's own name for each chain (its token list's `blockchain`, and its deposit address list). */
export const ROUTE_CHAIN: Readonly<Record<OriginChain, string>> = { TRON: 'tron', SOLANA: 'sol', ARBITRUM: 'arb', ROBINHOOD: 'hood', BSC: 'bsc', ETHEREUM: 'eth', BASE: 'base' };

export const CHAIN_LABEL: Readonly<Record<OriginChain, string>> = { TRON: 'Tron', SOLANA: 'Solana', ARBITRUM: 'Arbitrum', ROBINHOOD: 'Robinhood Chain', BSC: 'BNB Chain', ETHEREUM: 'Ethereum', BASE: 'Base' };

/**
 * The route's asset ids. `contract` is the token contract on an EVM chain,
 * from the same list: the origin reader takes a transfer only from it.
 */
export const ONE_CLICK_ASSETS = {
  TRON_USDT: { assetId: 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near', chain: 'TRON', symbol: 'USDT', decimals: 6 },
  SOL_USDC: { assetId: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near', chain: 'SOLANA', symbol: 'USDC', decimals: 6 },
  SOL_USDT: { assetId: 'nep141:sol-c800a4bd850783ccb82c2b2c7e84175443606352.omft.near', chain: 'SOLANA', symbol: 'USDT', decimals: 6 },
  // Native TRX and SOL, from the same list on 2026-12-20. No token contract or mint: the reader takes the transfer's own value.
  TRON_TRX: { assetId: 'nep141:tron.omft.near', chain: 'TRON', symbol: 'TRX', decimals: 6 },
  SOL_SOL: { assetId: 'nep141:sol.omft.near', chain: 'SOLANA', symbol: 'SOL', decimals: 9 },
  ARB_USDC: { assetId: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', chain: 'ARBITRUM', symbol: 'USDC', decimals: 6, contract: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' },
  ARB_USDT0: { assetId: 'nep141:arb-0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9.omft.near', chain: 'ARBITRUM', symbol: 'USDT0', decimals: 6, contract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9' },
  HOOD_USDG: { assetId: 'nep141:hood-0x5fc5360d0400a0fd4f2af552add042d716f1d168.omft.near', chain: 'ROBINHOOD', symbol: 'USDG', decimals: 6, contract: '0x5fc5360d0400a0fd4f2af552add042d716f1d168' },
  // Coins whose price moves. Native ETH has no contract: the reader takes the transaction's own value.
  ARB_ETH: { assetId: 'nep141:arb.omft.near', chain: 'ARBITRUM', symbol: 'ETH', decimals: 18 },
  ARB_WETH: { assetId: 'nep141:arb-0x82af49447d8a07e3bd95bd0d56f35241523fbab1.omft.near', chain: 'ARBITRUM', symbol: 'WETH', decimals: 18, contract: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1' },
  ARB_ARB: { assetId: 'nep141:arb-0x912ce59144191c1204e64559fe8253a0e49e6548.omft.near', chain: 'ARBITRUM', symbol: 'ARB', decimals: 18, contract: '0x912ce59144191c1204e64559fe8253a0e49e6548' },
  ARB_GMX: { assetId: 'nep141:arb-0xfc5a1a6eb076a2c7ad06ed22c90d7e710e35ad0a.omft.near', chain: 'ARBITRUM', symbol: 'GMX', decimals: 18, contract: '0xfc5a1a6eb076a2c7ad06ed22c90d7e710e35ad0a' },
  ARB_SWEAT: { assetId: 'nep141:arb-0xca7dec8550f43a5e46e3dfb95801f64280e75b27.omft.near', chain: 'ARBITRUM', symbol: 'SWEAT', decimals: 18, contract: '0xca7dec8550f43a5e46e3dfb95801f64280e75b27' },
  HOOD_ETH: { assetId: 'nep141:hood.omft.near', chain: 'ROBINHOOD', symbol: 'ETH', decimals: 18 },
  HOOD_WETH: { assetId: 'nep141:hood-0x0bd7d308f8e1639fab988df18a8011f41eacad73.omft.near', chain: 'ROBINHOOD', symbol: 'WETH', decimals: 18, contract: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
  // BNB Chain, from the same list on 2026-12-22. 18 decimals, not 6. Never the "(DEPRECATED)" nep245 twins.
  BSC_USDT: { assetId: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near', chain: 'BSC', symbol: 'USDT', decimals: 18, contract: '0x55d398326f99059ff775485246999027b3197955' },
  BSC_USDC: { assetId: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near', chain: 'BSC', symbol: 'USDC', decimals: 18, contract: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d' },
  // The chains' own coins, from the same list on 2026-12-22. No contract: the reader takes the transaction's own value.
  BSC_BNB: { assetId: 'nep141:bnb.omdep.near', chain: 'BSC', symbol: 'BNB', decimals: 18 },
  ETH_ETH: { assetId: 'nep141:eth.omft.near', chain: 'ETHEREUM', symbol: 'ETH', decimals: 18 },
  // Base, from the same list on 2026-12-26. USDC is Circle's own there. Native ETH has no contract: the reader takes the transaction's own value.
  BASE_USDC: { assetId: 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near', chain: 'BASE', symbol: 'USDC', decimals: 6, contract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
  BASE_ETH: { assetId: 'nep141:base.omft.near', chain: 'BASE', symbol: 'ETH', decimals: 18 },
  BASE_WETH: { assetId: 'nep141:base-0x4200000000000000000000000000000000000006.omft.near', chain: 'BASE', symbol: 'WETH', decimals: 18, contract: '0x4200000000000000000000000000000000000006' },
  SUI_USDC: { assetId: 'nep141:sui-c1b81ecaf27933252d31a963bc5e9458f13c18ce.omft.near', chain: 'SUI', symbol: 'USDC', decimals: 6 },
} as const;

export type OneClickOrigin =
  | 'TRON_USDT' | 'SOL_USDC' | 'SOL_USDT' | 'ARB_USDC' | 'ARB_USDT0' | 'HOOD_USDG'
  | 'TRON_TRX' | 'SOL_SOL'
  | 'ARB_ETH' | 'ARB_WETH' | 'ARB_ARB' | 'ARB_GMX' | 'ARB_SWEAT'
  | 'HOOD_ETH' | 'HOOD_WETH'
  | 'BSC_USDT' | 'BSC_USDC' | 'BSC_BNB'
  | 'ETH_ETH'
  | 'BASE_USDC' | 'BASE_ETH' | 'BASE_WETH';

/**
 * A dollar stablecoin, a coin whose price moves, or a small coin or memecoin
 * (thin markets, sharper moves). No memecoin is on the list today (Sky, 20 Dec
 * 2026); the 'meme' tier and its limit stay in config for when one is.
 */
export type OriginKind = 'stable' | 'volatile' | 'meme';

export type OneClickOriginDef = {
  id: OneClickOrigin;
  chain: OriginChain;
  /** What the business picks and sees. USDT0 on Arbitrum is shown as USDT, with a note. */
  token: string;
  label: string;
  chainLabel: string;
  decimals: number;
  kind: OriginKind;
  note?: string;
};

export const ONE_CLICK_ORIGINS: ReadonlyArray<OneClickOriginDef> = [
  { id: 'TRON_USDT', chain: 'TRON', token: 'USDT', label: 'USDT on Tron', chainLabel: 'Tron', decimals: 6, kind: 'stable' },
  { id: 'SOL_USDC', chain: 'SOLANA', token: 'USDC', label: 'USDC on Solana', chainLabel: 'Solana', decimals: 6, kind: 'stable' },
  { id: 'SOL_USDT', chain: 'SOLANA', token: 'USDT', label: 'USDT on Solana', chainLabel: 'Solana', decimals: 6, kind: 'stable' },
  { id: 'TRON_TRX', chain: 'TRON', token: 'TRX', label: 'TRX on Tron', chainLabel: 'Tron', decimals: 6, kind: 'volatile' },
  { id: 'SOL_SOL', chain: 'SOLANA', token: 'SOL', label: 'SOL on Solana', chainLabel: 'Solana', decimals: 9, kind: 'volatile' },
  { id: 'ARB_USDC', chain: 'ARBITRUM', token: 'USDC', label: 'USDC on Arbitrum', chainLabel: 'Arbitrum', decimals: 6, kind: 'stable' },
  { id: 'ARB_USDT0', chain: 'ARBITRUM', token: 'USDT', label: 'USDT on Arbitrum', chainLabel: 'Arbitrum', decimals: 6, kind: 'stable', note: 'USDT on Arbitrum is USDT0, the USDT most Arbitrum wallets hold.' },
  { id: 'HOOD_USDG', chain: 'ROBINHOOD', token: 'USDG', label: 'USDG on Robinhood Chain', chainLabel: 'Robinhood Chain', decimals: 6, kind: 'stable' },
  { id: 'ARB_ETH', chain: 'ARBITRUM', token: 'ETH', label: 'ETH on Arbitrum', chainLabel: 'Arbitrum', decimals: 18, kind: 'volatile' },
  { id: 'ARB_WETH', chain: 'ARBITRUM', token: 'WETH', label: 'WETH on Arbitrum', chainLabel: 'Arbitrum', decimals: 18, kind: 'volatile' },
  { id: 'ARB_ARB', chain: 'ARBITRUM', token: 'ARB', label: 'ARB on Arbitrum', chainLabel: 'Arbitrum', decimals: 18, kind: 'volatile' },
  { id: 'ARB_GMX', chain: 'ARBITRUM', token: 'GMX', label: 'GMX on Arbitrum', chainLabel: 'Arbitrum', decimals: 18, kind: 'volatile' },
  { id: 'ARB_SWEAT', chain: 'ARBITRUM', token: 'SWEAT', label: 'SWEAT on Arbitrum', chainLabel: 'Arbitrum', decimals: 18, kind: 'volatile' },
  { id: 'HOOD_ETH', chain: 'ROBINHOOD', token: 'ETH', label: 'ETH on Robinhood Chain', chainLabel: 'Robinhood Chain', decimals: 18, kind: 'volatile' },
  { id: 'HOOD_WETH', chain: 'ROBINHOOD', token: 'WETH', label: 'WETH on Robinhood Chain', chainLabel: 'Robinhood Chain', decimals: 18, kind: 'volatile' },
  { id: 'BSC_USDT', chain: 'BSC', token: 'USDT', label: 'USDT on BNB Chain', chainLabel: 'BNB Chain', decimals: 18, kind: 'stable' },
  { id: 'BSC_USDC', chain: 'BSC', token: 'USDC', label: 'USDC on BNB Chain', chainLabel: 'BNB Chain', decimals: 18, kind: 'stable' },
  { id: 'BSC_BNB', chain: 'BSC', token: 'BNB', label: 'BNB on BNB Chain', chainLabel: 'BNB Chain', decimals: 18, kind: 'volatile' },
  { id: 'ETH_ETH', chain: 'ETHEREUM', token: 'ETH', label: 'ETH on Ethereum', chainLabel: 'Ethereum', decimals: 18, kind: 'volatile', note: 'ETH. Its price moves, so the USDC you get is an estimate until it lands. Ethereum takes about 15 minutes to make a payment final, and the money is held until then.' },
  { id: 'BASE_USDC', chain: 'BASE', token: 'USDC', label: 'USDC on Base', chainLabel: 'Base', decimals: 6, kind: 'stable', note: 'USDC. Base takes about 20 minutes to make a payment final, and the money is held until then.' },
  { id: 'BASE_ETH', chain: 'BASE', token: 'ETH', label: 'ETH on Base', chainLabel: 'Base', decimals: 18, kind: 'volatile', note: 'ETH. Its price moves, so the USDC you get is an estimate until it lands. Base takes about 20 minutes to make a payment final, and the money is held until then.' },
  { id: 'BASE_WETH', chain: 'BASE', token: 'WETH', label: 'WETH on Base', chainLabel: 'Base', decimals: 18, kind: 'volatile', note: 'WETH. Its price moves, so the USDC you get is an estimate until it lands. Base takes about 20 minutes to make a payment final, and the money is held until then.' },
];

/**
 * The limits on a coin whose price moves, in one place (Sky, 20 Dec 2026;
 * volatile set to 5,000 USDC a top-up on the same day):
 * the most USDC one top-up or one move out of the receiving account may be
 * quoted to deliver, and the most of the coin's dollar value the route's
 * quote may lose to price impact. These are starting values for Sky to set,
 * not fees: the route's own cost is what it quotes. A stablecoin is under the
 * wallet's general top-up limit and its own peg checks instead.
 */
export const PRICE_EXPOSED_LIMITS: Readonly<Record<Exclude<OriginKind, 'stable'>, { maxOutMinor: bigint; maxValueLossBps: number }>> = {
  volatile: { maxOutMinor: 5_000n * 1_000_000n, maxValueLossBps: 300 },
  meme: { maxOutMinor: 2_500n * 1_000_000n, maxValueLossBps: 300 },
};

export function isPriceExposed(kind: OriginKind): kind is Exclude<OriginKind, 'stable'> {
  return kind !== 'stable';
}

/** The origin for a chain and a coin, as the business names them (any letter case), or null. */
export function oneClickOriginOf(chain: unknown, token: unknown): OneClickOriginDef | null {
  const c = String(chain ?? '').trim().toUpperCase();
  const t = String(token ?? '').trim().toUpperCase();
  return ONE_CLICK_ORIGINS.find((o) => o.chain === c && o.token.toUpperCase() === t) ?? null;
}

export function originById(id: unknown): OneClickOriginDef | null {
  return ONE_CLICK_ORIGINS.find((o) => o.id === id) ?? null;
}

/** The token contract an EVM origin's money must come through, lower-cased. Null on Tron and Solana, and for a chain's native coin (ETH, BNB). */
export function originContract(id: OneClickOrigin): string | null {
  const a = ONE_CLICK_ASSETS[id] as { contract?: string };
  return a.contract ?? null;
}

/** Where the node for an EVM chain is set, and its public default when there is a well-known one. */
export const EVM_RPC_SETTING: Readonly<Record<EvmOriginChain, string>> = { ARBITRUM: 'ARBITRUM_RPC_URL', ROBINHOOD: 'ROBINHOOD_CHAIN_RPC_URL', BSC: 'BSC_RPC_URL', ETHEREUM: 'ETHEREUM_RPC_URL', BASE: 'BASE_RPC_URL' };
/**
 * Each chain's own public node. Robinhood Chain's is the one its docs list
 * (docs.robinhood.com/chain/connecting, chain id 4663). Both are rate-limited
 * public endpoints: at volume set a paid provider in the setting above. An
 * Arbitrum One node cannot stand in for Robinhood Chain: it is another chain
 * (id 42161) and does not hold Robinhood Chain's transactions. BNB Chain's is
 * the BNB Chain dataseed node its docs list (chain id 56), also rate-limited.
 * Ethereum has no node of its own to list: PublicNode's is used, also rate-limited.
 * Base's is the public node its docs list (docs.base.org, chain id 8453), also rate-limited.
 */
export const EVM_RPC_DEFAULT: Readonly<Partial<Record<EvmOriginChain, string>>> = {
  ARBITRUM: 'https://arb1.arbitrum.io/rpc',
  ROBINHOOD: 'https://rpc.mainnet.chain.robinhood.com',
  BSC: 'https://bsc-dataseed.bnbchain.org',
  ETHEREUM: 'https://ethereum-rpc.publicnode.com',
  BASE: 'https://mainnet.base.org',
};

/**
 * The chain id a chain's node must answer (eth_chainId) before its receipts
 * are read. A node set to another chain is refused and the deposit stays
 * held, so a wrong setting cannot read a payer from the wrong chain.
 * Arbitrum One is 42161, Robinhood Chain 4663 (docs.robinhood.com/chain/connecting),
 * BNB Chain 56, Ethereum 1, Base 8453.
 */
export const EVM_CHAIN_ID: Readonly<Record<EvmOriginChain, number>> = { ARBITRUM: 42161, ROBINHOOD: 4663, BSC: 56, ETHEREUM: 1, BASE: 8453 };

/**
 * How many blocks deep a payment must be before it is read as final, on top
 * of the node's own `finalized` block (which is still required). BNB Chain:
 * 15 blocks by default (BSC_CONFIRMATIONS). Arbitrum, Robinhood Chain and
 * Base: 20 by default (ARBITRUM_CONFIRMATIONS, ROBINHOOD_CHAIN_CONFIRMATIONS,
 * BASE_CONFIRMATIONS). Ethereum: 32 (ETHEREUM_CONFIRMATIONS); its finalized
 * block is about 64 or more behind the newest, so that block is what a payment
 * there waits for. The same holds on Base, whose finalized block follows
 * Ethereum's: read on 2026-12-26 it was 16 to 22 minutes behind the newest,
 * and 20 of its blocks are about 4 seconds.
 */
export const EVM_CONFIRMATIONS_SETTING: Readonly<Record<EvmOriginChain, string>> = { ARBITRUM: 'ARBITRUM_CONFIRMATIONS', ROBINHOOD: 'ROBINHOOD_CHAIN_CONFIRMATIONS', BSC: 'BSC_CONFIRMATIONS', ETHEREUM: 'ETHEREUM_CONFIRMATIONS', BASE: 'BASE_CONFIRMATIONS' };
export const EVM_CONFIRMATIONS_DEFAULT: Readonly<Record<EvmOriginChain, number>> = { ARBITRUM: 20, ROBINHOOD: 20, BSC: 15, ETHEREUM: 32, BASE: 20 };

/** The block count a payment on `chain` must reach, beside `finalized`. A setting that is not a whole number from 1 to 1000 keeps the default. */
export function evmConfirmations(chain: EvmOriginChain, env: Record<string, string | undefined>): number {
  const fallback = EVM_CONFIRMATIONS_DEFAULT[chain] ?? 0;
  const setting = EVM_CONFIRMATIONS_SETTING[chain];
  const raw = setting ? (env[setting] ?? '').trim() : '';
  if (!/^\d{1,4}$/.test(raw)) return fallback;
  const n = Number(raw);
  return n >= 1 && n <= 1000 ? n : fallback;
}

/**
 * A chain that is a lane of its own: offered only when its own switch is on,
 * as well as FUNDING_NEAR_INTENTS_ENABLED. Off unless the value is true.
 */
export const LANE_FLAG: Readonly<Partial<Record<OriginChain, string>>> = { BSC: 'FUNDING_NEAR_BSC_ENABLED', ETHEREUM: 'FUNDING_NEAR_ETHEREUM_ENABLED', BASE: 'FUNDING_NEAR_BASE_ENABLED' };

/**
 * A chain whose route asset ids the server confirms against the route's live
 * token list before it is offered (lib/server/funding-near.ts confirmedLanes).
 * Until that check has passed on this server, the chain is not offered.
 */
export const CHECKED_LANES: readonly OriginChain[] = ['BSC', 'ETHEREUM', 'BASE'];

const isOn = (raw: string | undefined) => (raw ?? '').trim().toLowerCase() === 'true';

/** Whether a chain with a lane switch has it, and the NEAR Intents switch, on. True for a chain with no switch of its own. */
export function laneSwitchedOn(chain: OriginChain, env: Record<string, string | undefined>): boolean {
  const flag = LANE_FLAG[chain];
  if (!flag) return true;
  return isOn(env.FUNDING_NEAR_INTENTS_ENABLED) && isOn(env[flag]);
}

/** The https node Splash reads an EVM chain from, or null when none is set. */
export function evmRpcUrl(chain: EvmOriginChain, env: Record<string, string | undefined>): string | null {
  const raw = (env[EVM_RPC_SETTING[chain]] ?? '').trim();
  if (/^https:\/\/[^\s]+$/.test(raw)) return raw.replace(/\/+$/, '');
  return EVM_RPC_DEFAULT[chain] ?? null;
}

/**
 * Whether Splash can read, on its chain, which wallet paid this origin. An
 * origin it cannot read is not offered: its money could never leave its hold.
 * A lane with its own switch (LANE_FLAG) is offered only with it on, and a
 * lane in CHECKED_LANES only once `confirmed` (the chains whose asset ids
 * the server has confirmed against the route's live token list) names it.
 */
export function originReadable(id: OneClickOrigin, env: Record<string, string | undefined>, confirmed?: ReadonlySet<OriginChain>): boolean {
  const def = originById(id);
  if (!def) return false;
  if (!laneSwitchedOn(def.chain, env)) return false;
  if (CHECKED_LANES.includes(def.chain) && !confirmed?.has(def.chain)) return false;
  return isEvmOriginChain(def.chain) ? evmRpcUrl(def.chain, env) !== null : true;
}
