/**
 * What others charge (Sky, 20 and 26 Dec 2026): the last floor of Routes, and
 * the section after it.
 *
 * Splash's own figures never live here: the landing reads them from the fee
 * schedule in force (lib/fees/fee-config.ts). This file holds only the
 * outside figures, each a provider CATEGORY (never a named provider), from
 * public, dated sources that the page cites beside them.
 *
 * The payment is 10,000 dollars, because Splash is for businesses (Sky, 26 Dec
 * 2026: nobody runs one on 200 dollars). The World Bank measures 200 and 500
 * only, so its shares may not be used here.
 *
 * Source: ACCC, Australia's competition and consumer regulator, "Transparency
 * and competition in international money transfer services" (July 2024),
 * figures 1 and 8: what 10,000 Australian dollars cost to send, fee and
 * exchange margin together, from 26 February to 3 March 2024, by group: the big
 * four banks and seven transfer apps ("fintechs"). A share is the same in any
 * dollar, so 3.81 per cent of 10,000 dollars is 381 dollars.
 *
 *  - Average: over the three routes it measured.
 *  - To the United States on its own. Its route to the Philippines is left out
 *    (Sky, 26 Dec 2026): we do not pay to a bank there yet, so there is nothing
 *    of ours to hold beside it.
 *
 * It read prices anyone gets online. What firms are charged is close to it: the
 * Bank of Canada finds 2 to 3.5 per cent at banks (Staff Analytical Paper
 * 2026-49, October 2026).
 */

/** The payment both sides are compared on: 10,000 dollars, the amount the ACCC measured. */
export const COMPARED_MINOR = 10_000_000_000n;

export const FEE_COMPARISON_SOURCE = {
  name: 'ACCC',
  url: 'https://www.accc.gov.au/system/files/transparency-competition-international-money-transferservices.pdf',
  /** Where the money was sent from. */
  from: 'Australia',
  /** When the prices were read. */
  period: '2024',
} as const;

/**
 * What a business payment abroad costs on average in the whole world, whoever
 * sends it: 1.5 per cent (Financial Stability Board, G20 progress report of
 * November 2026, table 2, payments of small and medium firms, March 2026).
 */
export const WORLD_AVERAGE = {
  bps: 150n,
  name: 'Financial Stability Board',
  url: 'https://www.fsb.org/uploads/P161126.pdf',
} as const;

export const COMPARED_ROUTES = ['Average', 'To the US'] as const;

export type ComparisonCategory = {
  id: 'bank' | 'transfer';
  label: string;
  /** Average cost of sending 10,000 dollars, in basis points, for each of COMPARED_ROUTES. */
  costBps: readonly [bigint, bigint];
};

export const FEE_COMPARISON: readonly ComparisonCategory[] = [
  { id: 'bank', label: 'Banks', costBps: [381n, 351n] },
  { id: 'transfer', label: 'Transfer apps', costBps: [90n, 89n] },
];

/** The rate as its source prints it, without a nought at the end. */
export const comparisonRate = (bps: bigint) => `${Number(bps) / 100}%`;

/** What that is on the compared amount, in whole dollars. */
export const comparisonCost = (bps: bigint): number => Number((bps * COMPARED_MINOR) / 10_000n / 1_000_000n);
