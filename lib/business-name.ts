/**
 * A business's name on Splashz, "acme@splashz" (Sky, 28 Dec 2026): what a customer or supplier types instead of a wallet
 * address. It is Splashz's own list, so nothing has to be bought for it to work.
 *
 * The letters allowed are those of Sui's name service, where "acme@splashz" is how acme.splashz.sui is written: if
 * Splashz ever owns that name there, each of these can be published under it as it stands.
 *
 * Pure and client-safe.
 */
export const NAME_SUFFIX = '@splashz';
export const NAME_MIN = 3;
export const NAME_MAX = 30;
/** Names one business may ever take. An old one stays its own, so this is a cap on hoarding. */
export const NAMES_PER_BUSINESS = 3;

/** Names that would read as Splashz itself, a coin, or an official body. */
const RESERVED = new Set([
  'splash', 'splashz', 'zeke', 'bulan', 'treasury', 'support', 'help', 'admin', 'staff', 'security', 'team', 'official', 'payments', 'payment', 'pay', 'wallet', 'bank', 'finance', 'legal', 'compliance',
  'billing', 'invoice', 'invoices', 'refund', 'refunds', 'fees', 'root', 'system', 'test', 'usdc', 'usdt', 'usdg', 'usdy', 'idrx', 'myrc', 'sui', 'circle', 'tether', 'near', 'binance',
]);

export const shownName = (name: string): string => `${name}${NAME_SUFFIX}`;

/** What somebody typed, as the name itself: "Acme@Splashz", "acme.splashz.sui" and "acme" are all "acme". */
export function plainName(typed: string): string {
  return typed.trim().toLowerCase().replace(/^@/, '').replace(/(@splashz(\.sui|\.xyz)?|\.splashz\.sui)$/, '');
}

/** Whether they typed it as a Splashz name, and not as a company's name. */
export const typedAsName = (typed: string): boolean => /@splashz(\.sui|\.xyz)?$|\.splashz\.sui$/i.test(typed.trim());

/** Why this name cannot be used, or null. */
export function nameProblem(name: string): string | null {
  if (name.length < NAME_MIN) return `Use at least ${NAME_MIN} letters or numbers.`;
  if (name.length > NAME_MAX) return `Use ${NAME_MAX} letters or fewer.`;
  if (!/^[a-z0-9-]+$/.test(name)) return 'Use only the letters a to z, numbers and a hyphen.';
  if (name.startsWith('-') || name.endsWith('-') || name.includes('--')) return 'A hyphen goes between letters, one at a time.';
  if (!/[a-z]/.test(name)) return 'Use at least one letter.';
  if (RESERVED.has(name) || name.includes('splashz')) return 'That name is kept back. Choose another.';
  return null;
}

/** A first suggestion from the registered name: without its company ending, joined with hyphens. */
export function suggestedName(company: string): string {
  const words = company
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f.'\u2019]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w, i) => !(i === 0 && ['pt', 'cv'].includes(w)) && !['sdn', 'bhd', 'pte', 'ltd', 'limited', 'inc', 'llc', 'llp', 'plc', 'corp', 'corporation', 'co', 'company', 'tbk', 'pty', 'gmbh', 'the', ''].includes(w));
  let name = '';
  for (const word of words) {
    const next = name ? `${name}-${word}` : word;
    if (next.length > NAME_MAX) break;
    name = next;
  }
  return nameProblem(name) ? '' : name;
}
