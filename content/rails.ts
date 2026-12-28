/**
 * The rails and standards Splash runs on, for the landing's partners strip
 * while no partner agreement is signed (v2 brief section 6). These are
 * networks and payment systems, not companies Splash has a contract with,
 * so naming them claims no partnership.
 *
 * The one file the copy guard lets name Walrus (scripts/copy-rules.mjs).
 */
export type Rail = { name: string; role: string };

export const LANDING_RAILS: readonly Rail[] = Object.freeze([
  { name: 'Sui', role: 'Where each payment settles' },
  { name: 'USDC', role: 'The one payment asset' },
  { name: 'Walrus', role: 'Where receipts are kept' },
  { name: 'InstaPay and PESONet', role: 'Philippine bank transfers' },
  { name: 'BI-FAST', role: 'Indonesian bank transfers' },
]);

/** tall: the height, in px, at which this logo reads as the same size as the others in one row (the next landing). */
export type BuiltWith = { name: string; img: string; w: number; h: number; tall: number; wordmark: boolean };

/**
 * The Jade landing's "Built with" row (handoff BRIEF §2: built-with tech may
 * be named; no partnership is claimed). The copy guard lets this file name
 * Walrus and Seal for this row only.
 */
export const BUILT_WITH: readonly BuiltWith[] = Object.freeze([
  { name: 'Sui', img: '/jade/landing/logo-sui.webp', w: 36, h: 36, tall: 35, wordmark: false },
  { name: 'Walrus', img: '/jade/landing/logo-walrus.webp', w: 108, h: 25, tall: 28, wordmark: true },
  { name: 'Seal', img: '/jade/landing/img-logo-seal.webp', w: 40, h: 29, tall: 42, wordmark: false },
  { name: 'NEAR Intents', img: '/jade/landing/logo-near-intents.webp', w: 150, h: 18, tall: 23, wordmark: true },
  { name: 'BNB Chain', img: '/jade/landing/logo-bnb-chain.webp', w: 26, h: 26, tall: 31, wordmark: false },
  { name: 'DeepBook', img: '/jade/landing/img-deepbook-white.webp', w: 130, h: 21, tall: 26, wordmark: true },
  { name: 'Circle', img: '/jade/landing/circle-logo-white.svg', w: 97, h: 25, tall: 30, wordmark: true },
]);

/**
 * The first letter of the Walrus wordmark, which is also the mark on its
 * token, as a shape (traced from logo-walrus.webp). It stands on the proof
 * cabinet in the hero drawing (Sky, 25 Dec 2026).
 */
export const RECEIPT_MARK = { w: 147, h: 88, d: 'M0 0H32.5L34 14.8 38 34.6 45.1 57 48.9 65.8 50.4 66.1 52.9 64.4 58.9 0H88.4L94.8 64.4 95.6 65.9 98.1 66.1 104.9 50.1 109.8 33.6 115.1 0H147L122.9 88H81L75 44.9 73.2 44 66.5 88H24.9Z' } as const;

export type PoweredBy = { name: string; img: string; w: number; h: number; wordmark: boolean; job: string; detail: string };

/**
 * The "What moves your money" modal (Sky, 22 Dec 2026): one job per network,
 * opened from money in, in How it works. Kept here because this
 * is the one file the copy guard lets name Walrus.
 */
export const POWERED_BY: readonly PoweredBy[] = Object.freeze([
  {
    name: 'Sui',
    img: '/jade/landing/logo-sui.webp',
    w: 28,
    h: 28,
    wordmark: false,
    job: 'Settles every payment',
    detail: 'Your business wallet and approval rules live on Sui. Once your owners approve, a payment settles in seconds. Splashz never holds your money.',
  },
  {
    name: 'Walrus',
    img: '/jade/landing/logo-walrus.webp',
    w: 108,
    h: 25,
    wordmark: true,
    job: 'Keeps the proof',
    detail: "Each payment's record is encrypted and stored on Walrus, so you can always show who approved what, and when.",
  },
  {
    name: 'NEAR Intents',
    img: '/jade/landing/logo-near-intents.webp',
    w: 150,
    h: 18,
    wordmark: true,
    job: 'Brings money in from other chains',
    detail: 'Send USDT or USDC from Tron, Solana, Arbitrum or BNB Chain. It arrives as USDC in your wallet, at a rate you see before you send.',
  },
  {
    name: 'BNB Chain',
    img: '/jade/landing/logo-bnb-chain.webp',
    w: 26,
    h: 26,
    wordmark: false,
    job: 'Reaches suppliers on BNB Chain',
    detail: 'Pay a supplier who wants USDT or USDC on BNB Chain, straight from your one balance. The route fee is shown before you approve.',
  },
]);
