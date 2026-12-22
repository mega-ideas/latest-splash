/**
 * Dollar stablecoins issued on Sui itself that the business wallet keeps as
 * they are (Sky, 20 Dec 2026): a payer sends one on Sui straight to the
 * business's Sui wallet, nothing wraps or converts it, and the wallet shows it
 * as its own balance line. Pure and client-safe.
 *
 * Coin types are copied from Sui's own list of stablecoins eligible for
 * gasless transfers (docs.sui.io/develop/transaction-payment/gasless-stablecoin-transfers,
 * read 2026-12-20), which also states every coin on it has 6 decimals. They
 * are never built from parts. Mainnet types: on testnet none of these exist.
 *
 * NEAR Intents delivers only USDC on Sui (its token list, 2026-12-20), so a
 * payer on another chain cannot land any of these coins in the wallet as
 * that coin; they go through the receiving account and become USDC.
 *
 * USDC is listed for completeness of the wallet's balance lines; it is the
 * wallet's working coin and is handled everywhere already. Payments out
 * remain USDC: a held coin is shown and accounted for, never spent by Splash.
 */

export type SuiHeldStable = 'SUI_USDE' | 'FDUSD' | 'USDB' | 'AUSD';

export type SuiStableDef = {
  asset: SuiHeldStable;
  /** What the business sees. */
  symbol: string;
  name: string;
  issuer: string;
  coinType: string;
  decimals: number;
  /** Null when taken. When set, the coin is not offered and arrivals of it are not counted as a top-up; the reason says why. */
  paused: string | null;
};

export const SUI_HELD_STABLES: ReadonlyArray<SuiStableDef> = [
  {
    asset: 'SUI_USDE', symbol: 'suiUSDe', name: 'Ethena USDe on Sui', issuer: 'Ethena',
    coinType: '0x41d587e5336f1c86cad50d38a7136db99333bb9bda91cea4ba69115defeb1402::sui_usde::SUI_USDE', decimals: 6, paused: null,
  },
  {
    asset: 'FDUSD', symbol: 'FDUSD', name: 'First Digital USD', issuer: 'First Digital',
    coinType: '0xf16e6b723f242ec745dfd7634ad072c42d5c1d9ac9d62a39c381303eaa57693a::fdusd::FDUSD', decimals: 6, paused: null,
  },
  {
    asset: 'USDB', symbol: 'USDB', name: 'Bucket USD', issuer: 'Bucket Protocol',
    coinType: '0xe14726c336e81b32328e92afc37345d159f5b550b09fa92bd43640cfdd0a0cfd::usdb::USDB', decimals: 6, paused: null,
  },
  {
    // Agora said on its own account that AUSD's redemption window on Sui
    // closed on 30 Nov 2026 (Sui only). A business could be left holding a
    // coin it cannot redeem, so it is not offered until Sky decides.
    asset: 'AUSD', symbol: 'AUSD', name: 'Agora USD', issuer: 'Agora',
    coinType: '0x2053d08c1e2bd02791056171aab0fd12bd7cd7efad2ab8f6b9c8902f14df2ff2::ausd::AUSD', decimals: 6,
    paused: 'Agora closed redemption of AUSD on Sui on 30 Nov 2026, so it is not taken.',
  },
];

export function suiHeldStable(asset: unknown): SuiStableDef | null {
  const a = String(asset ?? '').trim().toUpperCase();
  return SUI_HELD_STABLES.find((s) => s.asset === a || s.symbol.toUpperCase() === a) ?? null;
}

/** The coins a payer may send on Sui to be kept as they are. */
export function takenSuiHeldStables(): SuiStableDef[] {
  return SUI_HELD_STABLES.filter((s) => s.paused === null);
}

export function isSuiHeldStable(asset: unknown): asset is SuiHeldStable {
  return SUI_HELD_STABLES.some((s) => s.asset === asset);
}
