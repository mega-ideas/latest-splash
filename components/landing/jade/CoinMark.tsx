import Image from 'next/image';

/* Logos already in public/. A coin without one gets a neutral ticker badge. */
export const COIN_ICON: Record<string, string> = {
  USDC: '/jade/landing/coin-usdc.webp',
  USDT: '/jade/landing/coin-usdt.webp',
  MYRC: '/jade/landing/coin-myrc.webp',
  PYUSD: '/jade/landing/img-logo-pyusd.webp',
  RLUSD: '/jade/landing/img-logo-rlusd.webp',
  USDG: '/jade/landing/img-logo-usdg.webp',
  /* Issuer marks (Sky approved the download, 21 Dec 2026). FDUSD and USDB are the
     icon URLs the issuers set in their Sui coin metadata; suiUSDe's metadata link
     is dead, so it carries the USDe mark from ethena.fi. */
  suiUSDe: '/jade/landing/coin-suiusde.svg',
  FDUSD: '/jade/landing/coin-fdusd.svg',
  USDB: '/jade/landing/coin-usdb.svg',
  /* The issuer's own symbol from idrx.co/en/brand (Sky approved the download, 26 Dec 2026).
     Its rules: never recoloured, stretched, turned or given effects, and 24 px or more. */
  IDRX: '/jade/landing/coin-idrx.webp',
  SOL: '/jade/landing/img-logo-solana.webp',
  ETH: '/jade/landing/coin-eth.webp',
  TRX: '/jade/landing/coin-tron.webp',
  ARB: '/jade/landing/logo-arbitrum.webp',
};
const BADGE_SHORT: Record<string, string> = { SoFiUSD: 'SoFi', suiUSDe: 'USDe', FDUSD: 'FD', USDB: 'USDB' };
/* These two logos carry a quarter of empty margin round the coin; the others fill their square. */
const PADDED = new Set(['USDC', 'USDT']);

/**
 * A coin's mark: its logo, or a neutral badge carrying the ticker. Decorative:
 * the ticker is always written beside it or announced. `short` writes a short
 * ticker in the round badge (the travelling coin) instead of its first letter.
 */
export function CoinMark({ coin, size, short = false }: { coin: string; size: number; short?: boolean }) {
  const src = COIN_ICON[coin];
  if (src) return <Image src={src} alt="" width={size} height={size} unoptimized={src.endsWith('.svg')} className={PADDED.has(coin) ? 'jlc-coin-img jlc-coin-pad' : 'jlc-coin-img'} />;
  return (
    <span className={short ? 'jlc-badge jlc-badge-short' : 'jlc-badge'} style={{ width: size, height: size }} aria-hidden>
      {short ? (BADGE_SHORT[coin] ?? coin.slice(0, 4)) : coin.charAt(0)}
    </span>
  );
}
