/**
 * The company check's form: what is asked, what is refused and the words for
 * it. Pure and safe in the browser, so the form and the server run one rule.
 */

/** ISO 3166-1 alpha-2. Names come from Intl.DisplayNames. */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

/** The United States and its territories: not served (no US persons). */
export const US_CODES: readonly string[] = ['US', 'AS', 'GU', 'MP', 'PR', 'UM', 'VI'];

/** Countries under comprehensive sanctions or on the FATF call-for-action list. Staff decide anything else. */
export const SANCTIONED_CODES: readonly string[] = ['BY', 'CU', 'IR', 'KP', 'MM', 'RU', 'SY'];

/**
 * Countries Splashz is not open to by its own choice (Sky, 28 Dec 2026). Not a sanctions list, and it is about where the
 * company is registered: a person's nationality alone is never refused for it. Staff review all three lists against the
 * UN Security Council, FATF and Malaysian lists (docs/MAINNET-HANDOVER.md).
 */
export const CLOSED_CODES: readonly string[] = ['IL', 'KH'];

/** A country at war: paused, except a company run fully from one of RUN_FROM_CODES. Staff check that before approving. */
export const WAR_CODES: readonly string[] = ['UA'];
export const RUN_FROM_CODES: readonly string[] = ['GB'];

export const US_REFUSAL = 'Splashz is not available to US persons or companies in the United States.';
export const SANCTIONED_REFUSAL = 'Splashz cannot serve this country because of sanctions rules.';
export const CLOSED_REFUSAL = 'Splashz is not open to companies in this country yet.';
export const WAR_REFUSAL = 'Splashz is paused in this country during the war. A company run fully from the United Kingdom can still apply: choose that here.';

export function countryRefusal(code: string): string | null {
  const upper = code.trim().toUpperCase();
  if (US_CODES.includes(upper)) return US_REFUSAL;
  if (SANCTIONED_CODES.includes(upper)) return SANCTIONED_REFUSAL;
  return null;
}

/** The company's country, and where it is run from when that country is at war. */
export function companyRefusal(country: string, runFrom: string): { field: 'country' | 'runFrom'; message: string } | null {
  const code = country.trim().toUpperCase();
  const refused = countryRefusal(code) ?? (CLOSED_CODES.includes(code) ? CLOSED_REFUSAL : null);
  if (refused) return { field: 'country', message: refused };
  if (WAR_CODES.includes(code) && !RUN_FROM_CODES.includes(runFrom)) return { field: 'runFrom', message: WAR_REFUSAL };
  return null;
}

export const VOLUME_BANDS = [
  { value: 'under_10k', label: 'Under 10,000 USD a month' },
  { value: '10k_50k', label: '10,000 to 50,000 USD a month' },
  { value: '50k_250k', label: '50,000 to 250,000 USD a month' },
  { value: '250k_1m', label: '250,000 to 1,000,000 USD a month' },
  { value: 'over_1m', label: 'Over 1,000,000 USD a month' },
] as const;

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENTS = 20;
export const MAX_PEOPLE = 12;

export type DocumentKind = 'registration' | 'id' | 'address' | 'ownership';
export const DOCUMENT_KINDS: readonly DocumentKind[] = ['registration', 'id', 'address', 'ownership'];

export function documentLabel(kind: DocumentKind, country: string): string {
  if (kind === 'registration') return country === 'MY' ? 'Company registration (SSM certificate, Form 9 or Section 17)' : 'Company registration document';
  if (kind === 'id') return 'ID card or passport';
  if (kind === 'address') return 'Proof of company address';
  return 'Ownership chart (optional)';
}

export type PersonRole = 'director' | 'owner' | 'both';

export type CheckPerson = {
  id: string;
  role: PersonRole;
  fullName: string;
  /** YYYY-MM-DD */
  dateOfBirth: string;
  nationality: string;
  idNumber: string;
  /** Percent owned, as typed ('25', '33.34'). Empty for a director who owns less than 25 percent. */
  sharePercent: string;
};

export type Declarations = { truthful: boolean; notUsPerson: boolean; consent: boolean };

export type CompanyForm = {
  legalName: string;
  registrationNumber: string;
  country: string;
  /** Only for a country at war: where the company is run from ('GB'), or empty. */
  runFrom: string;
  addressLine: string;
  city: string;
  postcode: string;
  businessActivity: string;
  website: string;
  volumeBand: string;
  sourceOfFunds: string;
  people: CheckPerson[];
  declarations: Declarations;
};

export const emptyForm = (): CompanyForm => ({
  legalName: '', registrationNumber: '', country: '', runFrom: '', addressLine: '', city: '', postcode: '',
  businessActivity: '', website: '', volumeBand: '', sourceOfFunds: '', people: [],
  declarations: { truthful: false, notUsPerson: false, consent: false },
});

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Whatever was posted, as a form: strings trimmed and capped, nothing else kept. */
export function readForm(input: unknown): CompanyForm {
  const raw = (input ?? {}) as Record<string, unknown>;
  const declared = (raw.declarations ?? {}) as Record<string, unknown>;
  const people = Array.isArray(raw.people) ? raw.people.slice(0, MAX_PEOPLE) : [];
  const country = text(raw.country, 2).toUpperCase();
  return {
    legalName: text(raw.legalName, 200),
    registrationNumber: text(raw.registrationNumber, 60),
    country,
    runFrom: WAR_CODES.includes(country) ? text(raw.runFrom, 2).toUpperCase() : '',
    addressLine: text(raw.addressLine, 200),
    city: text(raw.city, 100),
    postcode: text(raw.postcode, 20),
    businessActivity: text(raw.businessActivity, 300),
    website: text(raw.website, 200),
    volumeBand: text(raw.volumeBand, 20),
    sourceOfFunds: text(raw.sourceOfFunds, 300),
    people: people.map((entry, index) => {
      const p = (entry ?? {}) as Record<string, unknown>;
      const id = text(p.id, 40);
      return {
        id: /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : `person_${index + 1}`,
        role: p.role === 'owner' || p.role === 'both' ? p.role : 'director',
        fullName: text(p.fullName, 150),
        dateOfBirth: text(p.dateOfBirth, 10),
        nationality: text(p.nationality, 2).toUpperCase(),
        idNumber: text(p.idNumber, 60),
        sharePercent: text(p.sharePercent, 6),
      };
    }),
    declarations: { truthful: declared.truthful === true, notUsPerson: declared.notUsPerson === true, consent: declared.consent === true },
  };
}

/** A percent with up to two decimals, as hundredths ('25' is 2500). Null when it is not one. */
export function shareHundredths(value: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const hundredths = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return hundredths <= 10_000 ? hundredths : null;
}

function ageOn(dateOfBirth: string, now: Date): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== dateOfBirth) return null;
  const hadBirthday = now.toISOString().slice(5, 10) >= dateOfBirth.slice(5);
  return now.getUTCFullYear() - born.getUTCFullYear() - (hadBirthday ? 0 : 1);
}

export type FieldErrors = Record<string, string>;
export type DocumentRef = { kind: string; personId: string | null };

/** The name of a person's field in the errors. */
export const personField = (id: string, field: string): string => `people.${id}.${field}`;

/**
 * Everything that stops a form being sent, by field. A draft is saved whatever
 * this says, except a blocked country, which is refused at once (blockedErrors).
 */
export function checkForm(form: CompanyForm, documents: DocumentRef[], now: Date = new Date()): FieldErrors {
  const errors: FieldErrors = {};
  const need = (key: keyof CompanyForm, message: string) => {
    if (!form[key]) errors[key] = message;
  };
  need('legalName', 'Enter the company legal name.');
  need('registrationNumber', 'Enter the registration number.');
  need('addressLine', 'Enter the registered address.');
  need('city', 'Enter the town or city.');
  need('postcode', 'Enter the postcode.');
  need('businessActivity', 'Say what the business does.');
  need('sourceOfFunds', 'Say where the money comes from.');
  if (!COUNTRY_CODES.includes(form.country)) errors.country = 'Choose the country the company is registered in.';
  if (!VOLUME_BANDS.some((band) => band.value === form.volumeBand)) errors.volumeBand = 'Choose the expected monthly volume.';
  if (form.website && !/^(https?:\/\/)?[^\s/]+\.[^\s]{2,}$/i.test(form.website)) errors.website = 'Enter a web address, or leave it empty.';

  if (!form.people.some((p) => p.role !== 'owner')) errors.people = 'Add at least one director.';
  let owned = 0;
  for (const person of form.people) {
    const set = (field: string, message: string) => (errors[personField(person.id, field)] = message);
    if (!person.fullName) set('fullName', 'Enter the full name.');
    if (!person.idNumber) set('idNumber', 'Enter the ID or passport number.');
    const age = ageOn(person.dateOfBirth, now);
    if (age === null) set('dateOfBirth', 'Enter the date of birth.');
    else if (age < 18 || age > 120) set('dateOfBirth', 'This person must be 18 or older.');
    if (!COUNTRY_CODES.includes(person.nationality)) set('nationality', 'Choose the nationality.');
    const share = person.sharePercent === '' ? null : shareHundredths(person.sharePercent);
    if (person.sharePercent !== '' && share === null) set('sharePercent', 'Enter a percent from 0 to 100.');
    else if (person.role !== 'director' && (share === null || share < 2500)) set('sharePercent', 'An owner holds 25 percent or more.');
    owned += share ?? 0;
    if (!documents.some((d) => d.kind === 'id' && d.personId === person.id)) set('document', 'Add this person’s ID card or passport.');
  }
  if (owned > 10_000) errors.people = 'The shares add up to more than 100 percent.';

  if (!documents.some((d) => d.kind === 'registration')) errors['documents.registration'] = 'Add the company registration document.';
  if (!documents.some((d) => d.kind === 'address')) errors['documents.address'] = 'Add a proof of company address.';

  if (!form.declarations.truthful) errors['declarations.truthful'] = 'Confirm that the information is true.';
  if (!form.declarations.notUsPerson) errors['declarations.notUsPerson'] = 'Confirm that nobody here is a US person or acting for one.';
  if (!form.declarations.consent) errors['declarations.consent'] = 'Agree to the check to send it.';

  return { ...errors, ...blockedErrors(form) };
}

/** Countries that stop a form being saved: for the company, and (US and sanctions only) for each person. */
export function blockedErrors(form: CompanyForm): FieldErrors {
  const errors: FieldErrors = {};
  const company = companyRefusal(form.country, form.runFrom);
  if (company) errors[company.field] = company.message;
  for (const person of form.people) {
    const refused = countryRefusal(person.nationality);
    if (refused) errors[personField(person.id, 'nationality')] = refused;
  }
  return errors;
}

export type MediaType = 'application/pdf' | 'image/jpeg' | 'image/png';

/** What the file really is, by its first bytes. The name and the declared type are not trusted. */
export function sniffMediaType(bytes: Uint8Array): MediaType | null {
  const starts = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  return null;
}
