/**
 * The staff log: every change a staff member makes, as one sentence with a name and a time (Sky, 29 Dec 2026: "every changes must
 * also have a log saying this one is being changed by, updated by"). Shared by the server and the pages. No I/O.
 *
 * An action not in this list cannot be written: `STAFF_ACTIONS` is the type of `staffDid` (lib/server/staff-log.ts), and
 * tests/staff-log.test.mjs fails when a staff route changes something without calling it.
 */

/** The page of the console a change belongs to. A page shows its own last change; the log can show one page only. */
export const STAFF_PARTS = {
  support: 'Support',
  kyb: 'KYB Review',
  'lost-codes': 'Lost codes',
  'lost-keys': 'Lost keys',
  'profile-requests': 'Profile requests',
  memberships: 'Workspace access',
  deposits: 'Held money',
  limits: 'Limit requests',
  billing: 'Billing',
  treasury: 'Treasury links',
  contracts: 'Contract config',
  staff: 'Staff',
  'sign-in': 'Signing in',
} as const;
export type StaffPart = keyof typeof STAFF_PARTS;
export const isStaffPart = (value: unknown): value is StaffPart => typeof value === 'string' && Object.hasOwn(STAFF_PARTS, value);

/** Parts that are a page of the menu, so the log can link to them. */
const PAGES: ReadonlySet<StaffPart> = new Set(['support', 'kyb', 'lost-codes', 'lost-keys', 'profile-requests', 'memberships', 'deposits', 'limits', 'contracts', 'staff']);
export const pageOfPart = (part: StaffPart): string | null => (PAGES.has(part) ? `/admin/${part}` : null);

/** What the sentence may name: who did it, the business, the person, and a short note such as which limit. */
export type StaffLogFacts = { by: string; business: string | null; person: string | null; about: string | null; note: string | null };

const of = (f: StaffLogFacts): string => (f.business ? ` of ${f.business}` : '');
const forWhom = (f: StaffLogFacts): string => f.person ?? 'somebody';
const about = (f: StaffLogFacts): string => f.about ?? 'someone';
const note = (f: StaffLogFacts): string => (f.note ? `: ${f.note}` : '');

type Entry = { part: StaffPart; says: (f: StaffLogFacts) => string };

export const STAFF_ACTIONS = {
  // Who comes and goes.
  signed_in: { part: 'sign-in', says: (f) => `${f.by} signed in` },
  signed_out: { part: 'sign-in', says: (f) => `${f.by} signed out` },
  shared_login_used: { part: 'sign-in', says: () => 'Someone signed in with the shared login' },
  // Who is staff (lib/server/staff-accounts.ts).
  asked: { part: 'staff', says: (f) => `${f.by} asked to add ${about(f)}` },
  added: { part: 'staff', says: (f) => `${f.by} added ${about(f)}` },
  approved: { part: 'staff', says: (f) => `${f.by} approved ${about(f)}` },
  declined: { part: 'staff', says: (f) => `${f.by} said no to ${about(f)}` },
  link_sent: { part: 'staff', says: (f) => `${f.by} sent ${about(f)} a new link` },
  password_set: { part: 'staff', says: (f) => `${about(f)} set a password` },
  removed: { part: 'staff', says: (f) => `${f.by} removed ${about(f)}` },
  // New customers (lib/server/company-check.ts writes the first five).
  company_approved: { part: 'kyb', says: (f) => `${f.by} approved the company check${of(f)}` },
  company_rejected: { part: 'kyb', says: (f) => `${f.by} rejected the company check${of(f)}` },
  company_more_needed: { part: 'kyb', says: (f) => `${f.by} asked ${f.business ?? 'a company'} for more` },
  business_paused: { part: 'kyb', says: (f) => `${f.by} paused ${f.business ?? 'a company'}` },
  business_unpaused: { part: 'kyb', says: (f) => `${f.by} unpaused ${f.business ?? 'a company'}` },
  case_changed: { part: 'kyb', says: (f) => `${f.by} changed the case${of(f)}${note(f)}` },
  accounts_prepared: { part: 'kyb', says: (f) => `${f.by} made the paper to sign for new accounts${note(f)}` },
  accounts_checked: { part: 'kyb', says: (f) => `${f.by} checked Sui and turned on accounts${note(f)}` },
  // Account problems.
  codes_checked: { part: 'lost-codes', says: (f) => `${f.by} made sure it is ${forWhom(f)}${of(f)}, who gets new codes after 24 hours` },
  codes_refused: { part: 'lost-codes', says: (f) => `${f.by} stopped the request for new codes from ${forWhom(f)}${of(f)}` },
  key_checked: { part: 'lost-keys', says: (f) => `${f.by} made sure it is ${forWhom(f)}${of(f)}, who lost a key` },
  key_refused: { part: 'lost-keys', says: (f) => `${f.by} stopped the lost key request from ${forWhom(f)}${of(f)}` },
  profile_approved: { part: 'profile-requests', says: (f) => `${f.by} approved a profile change of ${forWhom(f)}` },
  profile_rejected: { part: 'profile-requests', says: (f) => `${f.by} rejected a profile change of ${forWhom(f)}` },
  access_given: { part: 'memberships', says: (f) => `${f.by} gave ${forWhom(f)} access to ${f.business ?? 'a workspace'}${note(f)}` },
  access_taken: { part: 'memberships', says: (f) => `${f.by} took away the access of ${forWhom(f)}` },
  // Money.
  deposit_released: { part: 'deposits', says: (f) => `${f.by} released held money${of(f)}` },
  deposit_refused: { part: 'deposits', says: (f) => `${f.by} refused held money${of(f)}` },
  limit_first_yes: { part: 'limits', says: (f) => `${f.by} said the first yes to a limit${of(f)}${note(f)}` },
  limit_approved: { part: 'limits', says: (f) => `${f.by} approved a limit${of(f)}${note(f)}` },
  limit_declined: { part: 'limits', says: (f) => `${f.by} declined a limit${of(f)}${note(f)}` },
  plan_saved: { part: 'billing', says: (f) => `${f.by} saved a price plan${note(f)}` },
  pull_sent: { part: 'billing', says: (f) => `${f.by} sent a signed plan payment` },
  fund_link_released: { part: 'treasury', says: (f) => `${f.by} released the treasury account link${of(f)}` },
  // Messages and settings.
  ticket_replied: { part: 'support', says: (f) => `${f.by} answered a message${of(f)}` },
  ticket_changed: { part: 'support', says: (f) => `${f.by} changed a message${of(f)}${note(f)}` },
  contracts_changed: { part: 'contracts', says: (f) => `${f.by} changed the contract settings${note(f)}` },
  controls_changed: { part: 'contracts', says: (f) => `${f.by} changed the payment safety settings${note(f)}` },
} as const satisfies Record<string, Entry>;

export type StaffAction = keyof typeof STAFF_ACTIONS;
export const isStaffAction = (value: unknown): value is StaffAction => typeof value === 'string' && Object.hasOwn(STAFF_ACTIONS, value);

/** The actions of one part, for asking the database. */
export const actionsOf = (part: StaffPart): StaffAction[] => (Object.keys(STAFF_ACTIONS) as StaffAction[]).filter((a) => STAFF_ACTIONS[a].part === part);

/** The part a page of the console shows, from its address on either host: `/admin/lost-codes` and `/lost-codes` read the same. */
export function partOfPage(pathname: string): StaffPart | null {
  const section = pathname.split(/[?#]/)[0].replace(/^\/admin(?=\/|$)/, '').split('/')[1] ?? '';
  return isStaffPart(section) && PAGES.has(section) ? section : null;
}

/** One line of the log, as a sentence. */
export const staffLogWords = (action: string, facts: StaffLogFacts): string => (isStaffAction(action) ? STAFF_ACTIONS[action].says(facts) : `${facts.by} changed something`);

/** Someone is here while their console asked in this time: a tab at the back asks once a minute. */
export const HERE_FOR_MS = 150_000;
/** How often an open console says it is there. */
export const HERE_EVERY_MS = 20_000;

export type StaffLogLine = { seq: number; words: string; by: string; part: StaffPart | null; at: string };
export type StaffLogPage = { lines: StaffLogLine[]; more: boolean };
export type StaffHerePerson = { key: string; name: string; me: boolean; here: boolean; page: string | null; seenAt: string };
export type StaffHereWire = { people: StaffHerePerson[]; last: StaffLogLine | null };

/** "just now", "12 minutes ago", "3 hours ago": for something of today. Null when it is older, and the date says it better. */
export function agoWords(at: number, now: number): string | null {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : null;
}
