/**
 * "Talk to us", "Join early access" and "Become a partner" on the landing
 * (Sky, 25 Dec 2026). One form with three doors. It goes straight to the
 * team's inbox (app/api/ask), and the subject starts with the kind of request,
 * so the inbox can sort them: "[Partner] Bank or payout company | ...".
 * Pure, so the form and the route check the same rules.
 */
export type AskKind = 'builder' | 'partner' | 'talk';

export const ASK: Record<AskKind, { tab: string; title: string; lead: string; tag: string; pick: string; options: readonly string[]; hint: string }> = {
  builder: {
    tab: 'Builder',
    title: 'Join early access',
    lead: 'Prepare payments from your own system. Your owners still approve every one in Splashz.',
    tag: 'Builder',
    pick: 'What do you want to build?',
    options: ['Payments inside our own system', 'A marketplace or platform', 'Payroll or HR software', 'Accounting or ERP connection', 'An AI agent that prepares payments', 'A checkout or online shop', 'Something else'],
    hint: 'What should it do, and how many payments do you expect in a month?',
  },
  partner: {
    tab: 'Partner',
    title: 'Become a partner',
    lead: 'Plug in once and reach every business on Splashz.',
    tag: 'Partner',
    pick: 'What kind of partner are you?',
    options: ['Bank or payout company', 'Wallet or exchange', 'Stablecoin issuer', 'Card or payment gateway', 'Accounting or ERP software', 'Identity and compliance checks', 'Audit firm', 'Blockchain or infrastructure', 'Referral or reseller', 'Something else'],
    hint: 'What do you offer, and in which countries?',
  },
  talk: {
    tab: 'Question',
    title: 'Talk to us',
    lead: 'Tell us about your business and how you pay or get paid today.',
    tag: 'Question',
    pick: 'What is it about?',
    options: ['Opening an account', 'Paying suppliers or a team', 'Getting paid by customers', 'Treasury and Bulan', 'Security and approvals', 'Press', 'Something else'],
    hint: 'Ask us anything about Splashz.',
  },
};

export type AskFields = { name: string; email: string; company: string; country: string; about: string; website: string; message: string };
export const ASK_MESSAGE_MAX = 1200;

/** One plain address: no spaces, commas or brackets, so it is safe as the address a reply goes to. */
const EMAIL_RE = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]{2,}$/;

/** What is missing, by field, in the words shown under it. Empty when the form can go. */
export function askErrors(f: AskFields): Partial<Record<keyof AskFields, string>> {
  const e: Partial<Record<keyof AskFields, string>> = {};
  if (!f.name.trim()) e.name = 'Add your name.';
  if (!EMAIL_RE.test(f.email.trim())) e.email = 'Add a work email, like you@company.com.';
  if (!f.company.trim()) e.company = 'Add your company name.';
  if (!f.country) e.country = 'Pick your country.';
  if (!f.about) e.about = 'Pick the closest one.';
  if (f.message.trim().length < 10) e.message = 'Tell us a little more, at least 10 characters.';
  return e;
}

/** One line of a header or a label: no line breaks, so a field cannot add a line of its own. */
const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();

export function askEmail(kind: AskKind, f: AskFields): { subject: string; body: string; text: string } {
  const a = ASK[kind];
  const country = countryName(f.country);
  const rows: [string, string][] = [
    ['Request', a.tag],
    ['Type', f.about],
    ['Name', f.name],
    ['Work email', f.email],
    ['Company', f.company],
    ['Country', country],
    ['Website', f.website],
  ];
  const told = rows.filter(([, v]) => oneLine(v)).map(([k, v]) => `${k}: ${oneLine(v)}`);
  const message = f.message.trim().slice(0, ASK_MESSAGE_MAX);
  return {
    subject: `[${a.tag}] ${[f.about, f.company, country].map(oneLine).filter(Boolean).join(' | ')}`,
    /** To copy: one fact a line. */
    body: `${told.join('\n')}\n\n${message}\n`,
    /** To send: a blank line between, so the HTML copy keeps every line apart (lib/auth/email-transport.ts). */
    text: [...told, ...message.split(/\s*\n\s*/)].join('\n\n'),
  };
}


/** Where Splash is used most comes first; then every other country, by name. */
const NEAR = ['MY', 'SG', 'ID', 'PH', 'TH', 'VN', 'HK', 'AE'];
const REST =
  'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV KY CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GI GR GD GT GG GN GW GY HT HN HU IS IN IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PS PA PG PY PE PL PT PR QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TL TG TO TT TN TR TM TV UG UA GB US UY UZ VU VA VE VG YE ZM ZW'.split(' ');

export type Country = { code: string; name: string };
let regions: Intl.DisplayNames | null = null;
/** A country is kept as its two letters: a browser and the server may spell its name differently. */
export function countryName(code: string): string {
  regions ??= new Intl.DisplayNames(['en'], { type: 'region' });
  return isCountry(code) ? (regions.of(code) ?? code) : '';
}
const isCountry = (code: string) => NEAR.includes(code) || REST.includes(code);

export function askCountries(): { near: Country[]; rest: Country[] } {
  const list = (codes: string[]) => codes.map((code) => ({ code, name: countryName(code) }));
  return { near: list(NEAR), rest: list(REST).sort((a, b) => a.name.localeCompare(b.name, 'en')) };
}

const FIELDS = ['name', 'email', 'company', 'country', 'about', 'website', 'message'] as const;
/** The longest a field may be. */
export const ASK_MAX: Record<keyof AskFields, number> = { name: 120, email: 200, company: 160, country: 2, about: 80, website: 200, message: ASK_MESSAGE_MAX };

export type ParsedAsk = { ok: true; kind: AskKind; fields: AskFields; spam: boolean } | { ok: false; errors: Partial<Record<keyof AskFields, string>> };

/**
 * What arrived, checked the way the form checks it. The type and the country
 * must be ones the form offers. `fax` is a trap: a person never sees it, a bot
 * fills it, and a filled one is answered like success and sent nowhere.
 */
export function parseAsk(body: Record<string, unknown>): ParsedAsk {
  const kind = body.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(ASK, kind)) return { ok: false, errors: { about: 'Pick the closest one.' } };
  const fields = Object.fromEntries(FIELDS.map((k) => [k, typeof body[k] === 'string' ? (body[k] as string).trim() : ''])) as AskFields;
  const errors = askErrors(fields);
  for (const k of FIELDS) if (fields[k].length > ASK_MAX[k]) errors[k] = `Keep this under ${ASK_MAX[k]} characters.`;
  if (!errors.about && !ASK[kind as AskKind].options.includes(fields.about)) errors.about = 'Pick the closest one.';
  if (!errors.country && !isCountry(fields.country)) errors.country = 'Pick your country.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, kind: kind as AskKind, fields, spam: typeof body.fax === 'string' && body.fax.trim() !== '' };
}
