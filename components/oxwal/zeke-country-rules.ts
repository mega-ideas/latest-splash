/**
 * What each Southeast Asian bank-payout country asks to travel with a payment
 * (the travel rule), in plain words, for the Zeke page's rules view and the
 * Country rules card.
 *
 * Source: the 19 Dec 2026 design handoff, research/country-rules-sea.md
 * ("checked 18 Dec 2026"). The handoff says the rule text must be reviewed by
 * the compliance partner before launch, and the page says so. Myanmar,
 * Cambodia and Laos are left out on purpose. Bank payouts open in the
 * Philippines and Indonesia first (Q1 2027); the others save a recipient only.
 *
 * The status words are the fixed set from the handoff brief.
 */

export type CountryRuleStatus = 'Q1 2027' | 'Coming' | 'Later';

export type CountryRule = {
  code: string;
  country: string;
  /** When the full set of details applies. */
  when: string;
  /** The rule as it is shown to the person paying. */
  rule: string;
  /** When bank payouts open there. */
  status: CountryRuleStatus;
  /** The instrument the rule comes from. */
  source: string;
};

export const COUNTRY_RULES_REVIEWED = '18 Dec 2026';

export const COUNTRY_RULES_LEFT_OUT = 'Myanmar, Cambodia and Laos are not offered.';

export const COUNTRY_RULES: readonly CountryRule[] = [
  {
    code: 'PH',
    country: 'Philippines',
    when: 'PHP 50,000 or more for the full set',
    rule: 'Details travel with every transfer. The full set from PHP 50,000.',
    status: 'Q1 2027',
    source: 'BSP Circular No. 1108, widened to smaller transfers by Memorandum M-2023-042',
  },
  {
    code: 'ID',
    country: 'Indonesia',
    when: 'USD 1,000 or more, in rupiah',
    rule: 'Details travel with every transfer. More is asked from USD 1,000, counted in rupiah.',
    status: 'Q1 2027',
    source: 'OJK Regulation 27/2024, amended by OJK Regulation 23/2025',
  },
  {
    code: 'MY',
    country: 'Malaysia',
    when: 'Every transfer',
    rule: 'No minimum. Details travel with every transfer.',
    status: 'Coming',
    source: 'Securities Commission AML/CFT Guidelines, SC-GL/AML-2014 (R2-2021)',
  },
  {
    code: 'SG',
    country: 'Singapore',
    when: 'Above SGD 1,500 for more details',
    rule: 'Details travel with every transfer. More is asked above SGD 1,500.',
    status: 'Coming',
    source: 'MAS Notice PSN02, amended 30 June 2025',
  },
  {
    code: 'TH',
    country: 'Thailand',
    when: 'From 27 Feb 2027; more above THB 30,000',
    rule: "Thailand's crypto travel rule starts 27 Feb 2027, with extra checks above THB 30,000. We already send the full set.",
    status: 'Coming',
    source: 'SEC Thailand, Travel Rule for Digital Assets, announced 2 Sep 2026',
  },
  {
    code: 'VN',
    country: 'Vietnam',
    when: 'No threshold published',
    rule: "Vietnam's crypto market is a government pilot with no separate travel-rule threshold published yet. We send the full set on every payment.",
    status: 'Coming',
    source: 'Resolution 05/2025/NQ-CP pilot market, Decree 284/2026/ND-CP on penalties',
  },
  {
    code: 'BN',
    country: 'Brunei',
    when: 'Full set on every payment',
    rule: "AMBD's AML/CFT guidance covers virtual asset providers. We send the full set on every payment.",
    status: 'Later',
    source: 'AMBD AML/CFT guidance for virtual asset service providers',
  },
  {
    code: 'TL',
    country: 'Timor-Leste',
    when: 'Full set on every payment',
    rule: "No crypto travel rule yet. Bank payouts follow the central bank's wire-transfer rules. We send the full set on every payment.",
    status: 'Later',
    source: 'Banco Central de Timor-Leste Instruction No. 05/2017',
  },
];
