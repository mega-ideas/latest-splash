import { formatRate } from '../fees/copy.ts';

/**
 * The landing's "how Splash compares" strip (Sky, 20 Dec 2026).
 *
 * Splash's own figures never live here: the landing reads them from the fee
 * schedule in force (lib/fees/fee-config.ts). This file holds only the
 * outside figures, each a provider CATEGORY (never a named provider), each
 * read from one public, dated dataset that the page cites beside them. A
 * category without a published average is shown in words, with no number.
 *
 * Source: World Bank, Remittance Prices Worldwide Quarterly, Issue 54
 * (September 2025, Q3 2025 data), "Key findings", page 3:
 *   - banks, average cost 14.99 percent;
 *   - International MTO Index, 5.52 percent;
 *   - Digital-only MTO Index, 3.54 percent.
 * All three are the total cost of sending USD 200.
 */

export const FEE_COMPARISON_SOURCE = {
  name: 'World Bank, Remittance Prices Worldwide, Issue 54',
  url: 'https://remittanceprices.worldbank.org/sites/default/files/2026-04/RPW_main_report_and_annex_Q325.pdf',
  /** Publication month of the issue. */
  published: 'September 2025',
  /** The quarter the figures describe. */
  period: 'Q3 2025',
  /** What the figure measures. */
  basis: 'average total cost of sending USD 200',
} as const;

export type ComparisonCategory = {
  id: 'bank' | 'remittance' | 'fintech' | 'brokerage';
  label: string;
  /** Average total cost in basis points, or null when no public average exists. */
  costBps: bigint | null;
  /** Shown under the figure; for a category without one, the words in its place. */
  note: string;
};

export const FEE_COMPARISON: readonly ComparisonCategory[] = [
  { id: 'bank', label: 'Bank transfer', costBps: 1499n, note: 'Banks, the dearest way to send' },
  { id: 'remittance', label: 'Remittance services', costBps: 552n, note: 'The large international money transfer operators' },
  { id: 'fintech', label: 'Cross-border fintech apps', costBps: 354n, note: 'Digital-only money transfer apps' },
  { id: 'brokerage', label: 'Brokerage', costBps: null, note: 'Spread plus fees, set per broker. No public average.' },
];

/** The figure for a category, as the page shows it: "14.99%", or null. */
export function comparisonFigure(c: ComparisonCategory): string | null {
  return c.costBps === null ? null : formatRate(c.costBps);
}
