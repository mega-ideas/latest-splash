/**
 * The statements a person ticks before USDC goes into Tokenized T-bills
 * (Treasury's subscribe and add-money flows). Shared by the page, which shows
 * them, and the server, which refuses a swap unless every one was ticked
 * against the current version. Pure: no I/O.
 *
 * Ids are stable. Change a statement's meaning and the version moves, so a
 * tick given against older words is refused and asked for again.
 */

export const TREASURY_ACK_VERSION = '2026-12-20';

export const TREASURY_ACKS = [
  { id: 'variable_rate', text: 'The rate is variable and not promised. USDY’s price moves with US Treasury yields.' },
  { id: 'market_depth', text: 'A swap runs through the Sui market, which can be thin at size. Every quote shows the market before anything moves.' },
  { id: 'not_shariah', text: 'Not Shariah-compliant: its return is interest from Treasury bills.' },
  { id: 'own_wallet', text: 'Splashz never holds the money. USDY sits in your own Splashz Wallet, and your owners sign every swap.' },
] as const;

export type TreasuryAckId = (typeof TREASURY_ACKS)[number]['id'];

/** What an order records: the version, the ids ticked, who ticked them and when. */
export type TreasuryAckRecord = { version: string; ids: TreasuryAckId[]; by: string; at: string };

export type AckCheck =
  | { ok: true; version: string; ids: TreasuryAckId[] }
  | { ok: false; code: 'acknowledgements_missing' | 'acknowledgements_invalid' | 'acknowledgements_stale' | 'acknowledgements_incomplete'; error: string };

const KNOWN = new Set<string>(TREASURY_ACKS.map((a) => a.id));

/** The body's `acknowledgements`, `{ version, ids }`, checked against the current statements. */
export function checkTreasuryAcknowledgements(input: unknown): AckCheck {
  if (input === undefined || input === null) {
    return { ok: false, code: 'acknowledgements_missing', error: 'Read the risks and tick each statement before you subscribe.' };
  }
  const value = input as { version?: unknown; ids?: unknown };
  if (typeof input !== 'object' || typeof value.version !== 'string' || !Array.isArray(value.ids) || !value.ids.every((id) => typeof id === 'string')) {
    return { ok: false, code: 'acknowledgements_invalid', error: 'The ticked statements could not be read. Go back to the risks step and tick them again.' };
  }
  const ids = value.ids as string[];
  if (ids.some((id) => !KNOWN.has(id))) {
    return { ok: false, code: 'acknowledgements_invalid', error: 'The ticked statements could not be read. Go back to the risks step and tick them again.' };
  }
  if (value.version !== TREASURY_ACK_VERSION) {
    return { ok: false, code: 'acknowledgements_stale', error: 'The risk statements have changed since you ticked them. Read them again and tick each one.' };
  }
  const ticked = new Set(ids);
  if (TREASURY_ACKS.some((a) => !ticked.has(a.id))) {
    return { ok: false, code: 'acknowledgements_incomplete', error: 'Not every risk statement was ticked. Tick each one, then send again.' };
  }
  // In the statements' own order, each once.
  return { ok: true, version: value.version, ids: TREASURY_ACKS.map((a) => a.id) };
}
