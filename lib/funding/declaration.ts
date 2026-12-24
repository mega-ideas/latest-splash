/**
 * What a business declares each time it adds money: that the money is its
 * own, and where it comes from (decision of 2026-12-19). No I/O.
 *
 * A declaration is the business's own statement, kept with the top-up. It is
 * not a check: screening and the proof of the sending wallet are the checks.
 * It is what a reviewer reads first when a deposit is held, and what the
 * business is held to if the two disagree.
 *
 * The codes are the ones a payout already uses (lib/transfer/payee.ts
 * SOURCE_OPTIONS), so one business's money has one vocabulary coming in and
 * going out, plus trading proceeds, which only applies to money coming in.
 */

export const FUNDING_SOURCE_OPTIONS = [
  { code: 'business_revenue', label: 'Business revenue' },
  { code: 'retained_earnings', label: 'Retained earnings' },
  { code: 'capital_contribution', label: 'Capital contribution' },
  { code: 'loan_proceeds', label: 'Loan proceeds' },
  { code: 'investment_proceeds', label: 'Investment proceeds' },
  { code: 'trading_proceeds', label: 'Trading proceeds' },
  { code: 'sale_of_assets', label: 'Sale of assets' },
  { code: 'other', label: 'Other' },
] as const;

export type FundingSourceOfFunds = (typeof FUNDING_SOURCE_OPTIONS)[number]['code'];

export const DECLARATION_NOTE_MAX = 280;
/** "Other" has to say what: a note this short says nothing. */
export const DECLARATION_OTHER_NOTE_MIN = 10;

export type FundingDeclaration = {
  sourceOfFunds: FundingSourceOfFunds;
  /** The business's own words. Required for "Other". */
  note: string | null;
};

export type DeclarationResult =
  | { ok: true; declaration: FundingDeclaration }
  | { ok: false; field: 'ownFunds' | 'sourceOfFunds' | 'note'; error: string };

export function fundingSourceLabel(code: FundingSourceOfFunds): string {
  return FUNDING_SOURCE_OPTIONS.find((o) => o.code === code)!.label;
}

function cleanNote(value: unknown): string | null {
  if (value == null) return '';
  if (typeof value !== 'string') return null;
  // Control, invisible formatting and line-separator characters out; runs of white space to one space.
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Read a declaration from a request. The business must confirm the money is
 * its own: a top-up is never a way to bring in someone else's money.
 */
export function parseFundingDeclaration(input: unknown): DeclarationResult {
  const body = input && typeof input === 'object' ? (input as { ownFunds?: unknown; sourceOfFunds?: unknown; note?: unknown }) : {};
  if (body.ownFunds !== true) return { ok: false, field: 'ownFunds', error: 'Confirm that this money belongs to your business.' };
  const option = FUNDING_SOURCE_OPTIONS.find((o) => o.code === body.sourceOfFunds);
  if (!option) return { ok: false, field: 'sourceOfFunds', error: 'Choose where this money comes from.' };
  const note = cleanNote(body.note);
  if (note === null) return { ok: false, field: 'note', error: 'The note must be text.' };
  if (note.length > DECLARATION_NOTE_MAX) return { ok: false, field: 'note', error: `Keep the note to ${DECLARATION_NOTE_MAX} characters.` };
  if (option.code === 'other' && note.length < DECLARATION_OTHER_NOTE_MIN) return { ok: false, field: 'note', error: 'Say in a few words where this money comes from.' };
  return { ok: true, declaration: { sourceOfFunds: option.code, note: note || null } };
}

/** The sentence the business agrees to, as it is shown and as it is kept. */
export function declarationStatement(business: string, declaration: FundingDeclaration): string {
  const from = declaration.sourceOfFunds === 'other' ? declaration.note : fundingSourceLabel(declaration.sourceOfFunds).toLowerCase();
  return `${business} confirms this money is its own and comes from: ${from}.`;
}
