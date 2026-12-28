/*
 * What the Treasury page offers, in one place (Jade handoff 19 Dec 2026,
 * Dashboard-Treasury).
 *
 * Only Tokenized T-bills is wired: USDY in the business's own Splash Wallet,
 * quoted and sent to the owners through /api/treasury/wallet (v2 D9, brief
 * 5.7). Its issuer is named by the server (lib/partners/signed-partners.ts:
 * the name once signed, the role until then), never here.
 *
 * The other three carry the wording the landing already ships for them
 * (components/landing/jade/TreasuryModal.tsx, "Treasury on Splash"): no partner, no
 * rate, no sample figures. Their status words are the brief's fixed ones:
 * Treasury is Q1 2027 (brief §7), and borrowing, which has no date, is
 * Coming. Every interest-based product carries the label from brief §2.4.
 */

export type ProductId = 'tbills' | 'vault' | 'lending' | 'borrow';
export type ProductStatus = 'Live' | 'Q1 2027' | 'Coming';

export const INTEREST_LABEL = 'Interest-based, not Shariah-compliant in our assessment';

export type StaticProduct = {
  id: Exclude<ProductId, 'tbills'>;
  name: string;
  /** The line under the name. */
  sub: string;
  body: string;
  rows: ReadonlyArray<{ label: string; value: string }>;
  /** A risk the product carries, said before anything else. */
  risk?: string;
  status: Exclude<ProductStatus, 'Live'>;
};

export const STATIC_PRODUCTS: Record<StaticProduct['id'], StaticProduct> = {
  vault: {
    id: 'vault',
    name: 'Stablecoin vault',
    sub: 'Variable yield, shown before you deposit',
    body: 'Move USDC you don’t need this month into the vault. The yield is variable and shown before you deposit, and you take it back to your balance when you need it.',
    rows: [
      { label: 'You move', value: 'USDC from your balance' },
      { label: 'Yield', value: 'Shown before you deposit' },
      { label: 'Withdraw', value: 'Back to your Splashz balance' },
    ],
    status: 'Q1 2027',
  },
  lending: {
    id: 'lending',
    name: 'Lending',
    sub: 'Lend USDC to borrowers',
    body: 'Lend USDC to borrowers and earn interest at a variable rate, shown before you approve.',
    rows: [
      { label: 'You lend', value: 'USDC from your balance' },
      { label: 'Rate', value: 'Shown before you approve' },
    ],
    status: 'Q1 2027',
  },
  borrow: {
    id: 'borrow',
    name: 'Borrow against USDC',
    sub: 'Cash when you need it',
    body: 'Borrow USDC against what you hold to pay a supplier or run payroll, and repay when your customers pay.',
    rows: [
      { label: 'Borrow limit', value: 'Shown before you borrow' },
      { label: 'Rate', value: 'Shown before you approve' },
      { label: 'Repay', value: 'From your Splashz balance' },
    ],
    risk: 'If what you borrowed against falls in value, part of it can be sold to repay the loan.',
    status: 'Coming',
  },
};

/** The order the products are shown in: the wired one first. */
export const PRODUCT_ORDER: readonly ProductId[] = ['tbills', 'vault', 'lending', 'borrow'];
