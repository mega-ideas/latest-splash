/**
 * The free sanctions-list check (Sky, 19 Dec 2026: paid screening is too
 * expensive for now). OFAC's Specially Designated Nationals list, read from
 * the US Treasury's own download, names the digital-currency addresses of
 * listed people and groups: Tron (TRX), USDT, Ethereum, Bitcoin, Solana and
 * others (checked 19 Dec 2026: 1,082 addresses in the 18 Dec list, 273 of
 * them TRX and 94 USDT).
 *
 * What this check is and is not:
 *   - A match is a listed address: the money is blocked.
 *   - No match means "not on OFAC's list", nothing more. It is not a risk
 *     score: an address one hop from a listed one is not on the list.
 *   - Splash keeps its own copy, refreshed daily, so no business's sender
 *     address is sent to anyone to be checked.
 *
 * A download that does not read as a whole list (no date, a record count that
 * does not match, no addresses) is refused, so a broken download never
 * replaces a good list.
 */
import { createHash } from 'node:crypto';

export const OFAC_SDN_XML_URL = 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML';
/** The list was about 30 MB on 19 Dec 2026; anything far larger is not it. */
const MAX_BYTES = 96 * 1024 * 1024;

export class OfacListError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'OfacListError';
    this.code = code;
  }
}

export type SanctionedAddress = {
  /** The address as it is compared: see sanctionsKey. */
  key: string;
  /** The address as OFAC wrote it. */
  address: string;
  /** OFAC's coin label: TRX, USDT, ETH, XBT, SOL… */
  coin: string;
  entryUid: string;
  name: string;
};

export type SdnList = {
  /** OFAC's publish date, as YYYY-MM-DD. */
  publishedOn: string;
  recordCount: number;
  addresses: SanctionedAddress[];
};

/**
 * The form an address is compared in. Hex (0x…) and bech32 (bc1…) addresses
 * do not depend on letter case, so they are lower-cased; base58 addresses
 * (Tron, Solana, older Bitcoin) do, so they are kept exactly.
 */
export function sanctionsKey(address: string): string {
  const a = address.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(a)) return a.toLowerCase();
  if (/^(bc1|tb1|ltc1)[0-9a-zA-Z]+$/i.test(a)) return a.toLowerCase();
  return a;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => XML_ENTITIES[e]).trim();
const first = (xml: string, tag: string) => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? text(m[1]) : null;
};

/** Read OFAC's SDN.XML. Refused unless it reads as one whole list. */
export function parseSdnList(xml: string): SdnList {
  const head = /<publshInformation>([\s\S]*?)<\/publshInformation>/.exec(xml)?.[1] ?? '';
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(first(head, 'Publish_Date') ?? '');
  if (!date) throw new OfacListError('The list has no publish date.', 'bad_list');
  const recordCount = Number(first(head, 'Record_Count'));
  const entries = xml.split('<sdnEntry>').slice(1);
  if (!Number.isSafeInteger(recordCount) || recordCount <= 0 || entries.length !== recordCount) {
    throw new OfacListError(`The list says ${first(head, 'Record_Count') ?? 'nothing'} records and holds ${entries.length}: not a whole list.`, 'bad_list');
  }
  const addresses: SanctionedAddress[] = [];
  const seen = new Set<string>();
  for (const chunk of entries) {
    const entry = chunk.slice(0, chunk.indexOf('</sdnEntry>'));
    const ids = [...entry.matchAll(/<id>([\s\S]*?)<\/id>/g)];
    if (ids.length === 0) continue;
    const entryUid = first(entry, 'uid') ?? '';
    const name = [first(entry, 'firstName'), first(entry, 'lastName')].filter(Boolean).join(' ');
    for (const [, id] of ids) {
      const type = /^Digital Currency Address - ([A-Za-z0-9]+)$/.exec(first(id, 'idType') ?? '');
      const address = first(id, 'idNumber');
      if (!type || !address || /\s/.test(address)) continue;
      const key = sanctionsKey(address);
      if (seen.has(key)) continue;
      seen.add(key);
      addresses.push({ key, address, coin: type[1].toUpperCase(), entryUid, name: name.slice(0, 200) });
    }
  }
  if (addresses.length === 0) throw new OfacListError('The list holds no digital-currency addresses: not a whole list.', 'bad_list');
  return { publishedOn: `${date[3]}-${date[1]}-${date[2]}`, recordCount, addresses };
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Download the list from the Treasury. Returns the text and its sha256. */
export async function downloadSdnList(fetcher: Fetcher = fetch): Promise<{ xml: string; sha256: string }> {
  let res: Response;
  try {
    res = await fetcher(OFAC_SDN_XML_URL, { headers: { Accept: 'application/xml' }, signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new OfacListError('OFAC\'s list could not be downloaded just now.', 'unavailable');
  }
  if (!res.ok) throw new OfacListError(`OFAC's list answered ${res.status}.`, 'unavailable');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new OfacListError('The download is far larger than OFAC\'s list: not used.', 'bad_list');
  return { xml: new TextDecoder().decode(bytes), sha256: createHash('sha256').update(bytes).digest('hex') };
}
