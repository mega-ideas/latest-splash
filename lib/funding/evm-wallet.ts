/**
 * The browser's EVM wallet (MetaMask, Rabby, Coinbase Wallet), as the pages
 * that ask it to sign use it (components/wallet/CctpTopUp.tsx, IdrxSwap.tsx).
 * Words and small helpers only: nothing here signs or sends by itself.
 */

export type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

export const EVM_TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export const NO_WALLET_WORDS = 'No wallet was found in this browser. Open this page in a browser with your wallet (MetaMask, Rabby, Coinbase Wallet), or in your wallet’s own browser.';

/** The wallet this browser has, or null. */
export function browserWallet(): Eip1193 | null {
  return typeof window === 'undefined' ? null : (window as unknown as { ethereum?: Eip1193 }).ethereum ?? null;
}

export const shortAddress = (v: string): string => `${v.slice(0, 6)}…${v.slice(-4)}`;

export const walletErrorCode = (error: unknown): number | null => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' ? code : null;
};

/** What the wallet said, in words a person can act on. Never the raw error. */
export function walletErrorWords(error: unknown): string {
  const code = walletErrorCode(error);
  if (code === 4001) return 'You declined it in your wallet. Nothing was sent.';
  if (code === 4902) return 'Your wallet does not have this network yet. Add it in your wallet, then try again.';
  if (code === -32002) return 'Your wallet is already waiting for you. Open it to continue.';
  return 'Your wallet did not complete that. Nothing was sent; try again.';
}
