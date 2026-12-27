/**
 * What one US dollar costs in ringgit, from Bank Negara Malaysia's public
 * OpenAPI. No key, and nothing about anyone is sent: one fixed address, asked
 * at most once an hour. The answer is not trusted: it is refused unless it is
 * a dollar in ringgit, for one dollar, in a sane range and at most a week old.
 *
 * Read live on 2026-12-27:
 *   {"data":{"currency_code":"USD","unit":1,"rate":{"date":"2026-12-24",
 *     "buying_rate":4.1340,"selling_rate":4.1590,"middle_rate":null}},
 *    "meta":{"quote":"rm","session":"1130",...}}
 * `quote=rm` is ringgit for `unit` of the currency. The session is named, so a
 * change of their default cannot change what is read. The selling rate is what
 * a bank asks for a dollar, and the 11:30 and 17:00 sessions both had it at
 * 4.1590; the middle rate is missing from the 11:30 one.
 */
import type { FairRate } from '../funding/coin-swap.ts';

type Fetcher = typeof fetch;

export const BANK_NEGARA_USD_URL = 'https://api.bnm.gov.my/public/exchange-rate/USD?session=1130&quote=rm';
const HTTP_TIMEOUT_MS = 5_000;
const MAX_ANSWER_CHARS = 10_000;
const KEEP_MS = 60 * 60 * 1000;
/** A failure is remembered for a moment, so an outage does not hold up every request for the whole timeout. */
const KEEP_FAILURE_MS = 60 * 1000;
/** Weekends and long holidays have no new rate. */
const MAX_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Malaysia is eight hours ahead of UTC all year. */
const MYT_MS = 8 * 60 * 60 * 1000;
/** Ringgit for a dollar, in ten-thousandths: 3 to 6. Outside it the answer is wrong, or the cap is due another look. */
const LOWEST = 30_000n;
const HIGHEST = 60_000n;

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** "4.1590" in ten-thousandths, or null. */
function tenThousandths(v: unknown): bigint | null {
  const m = typeof v === 'string' ? /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(v) : null;
  return m ? BigInt(m[1]) * 10_000n + BigInt((m[2] ?? '').padEnd(4, '0')) : null;
}

/** Days from `date` to today in Malaysia, or null when it is no calendar day. */
function ageInDays(date: unknown, now: Date): number | null {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) return null;
  return Math.floor((now.getTime() + MYT_MS) / DAY_MS) - at / DAY_MS;
}

const recent = (date: unknown, now: Date): boolean => {
  const age = ageInDays(date, now);
  return age !== null && age >= 0 && age <= MAX_AGE_DAYS;
};

/** Bank Negara's answer as a rate, or why it is refused. */
export function parseBankNegaraUsd(text: string, now: Date): { ok: true; rate: FairRate } | { ok: false; reason: string } {
  const refuse = (reason: string) => ({ ok: false as const, reason });
  if (text.length > MAX_ANSWER_CHARS) return refuse('the answer is too long');
  let body: unknown;
  try {
    // The rates are JSON numbers. They are taken as the text they were sent as, so none is ever a float.
    body = JSON.parse(text.replace(/"(buying_rate|selling_rate)"\s*:\s*(\d+(?:\.\d+)?)/g, '"$1":"$2"'));
  } catch {
    return refuse('the answer is not JSON');
  }
  const data = obj(obj(body).data);
  const meta = obj(obj(body).meta);
  const rate = obj(data.rate);
  if (data.currency_code !== 'USD') return refuse('another currency');
  if (data.unit !== 1) return refuse('another unit');
  if (meta.quote !== 'rm' || meta.session !== '1130') return refuse('another kind of quote');
  const buying = tenThousandths(rate.buying_rate);
  const selling = tenThousandths(rate.selling_rate);
  if (buying === null || selling === null) return refuse('a rate that cannot be read');
  if (buying < LOWEST || selling > HIGHEST || buying > selling) return refuse('a rate out of range');
  if (!recent(rate.date, now)) return refuse('a rate that is too old, or has no good date');
  return { ok: true, rate: { perUsd: selling, date: rate.date as string } };
}

let kept: { rate: FairRate | null; at: number } | null = null;

/** Forget the rate. For tests. */
export function resetBankNegaraRate(): void {
  kept = null;
}

/** Bank Negara's selling rate for a dollar, or null when there is none that can be trusted now. */
export async function bankNegaraUsdRate(now: Date, fetcher: Fetcher = fetch): Promise<FairRate | null> {
  const age = kept ? now.getTime() - kept.at : -1;
  if (kept && age >= 0 && age < (kept.rate ? KEEP_MS : KEEP_FAILURE_MS)) {
    if (!kept.rate || recent(kept.rate.date, now)) return kept.rate;
  }
  let rate: FairRate | null = null;
  try {
    const response = await fetcher(BANK_NEGARA_USD_URL, {
      method: 'GET',
      headers: { Accept: 'application/vnd.BNM.API.v1+json', 'User-Agent': 'rate-reader' },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      cache: 'no-store',
      redirect: 'error',
    });
    const read = response.status === 200 ? parseBankNegaraUsd(await response.text(), now) : { ok: false as const, reason: `status ${response.status}` };
    if (read.ok) rate = read.rate;
    else console.warn(`[funding] Bank Negara's dollar rate was refused: ${read.reason}`);
  } catch {
    console.warn('[funding] Bank Negara could not be reached for its dollar rate.');
  }
  kept = { rate, at: now.getTime() };
  return rate;
}
