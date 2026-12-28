/**
 * Transaction screening (KYT) behind one interface (v2 §4.3, §4.6, D8).
 *
 * What is screened: money arriving in a business wallet (the sender, with the
 * transaction), and every address a business pays — a self-custody wallet, an
 * exchange deposit address, a cross-chain USDC recipient. Providers:
 *
 *   elliptic               the contracted provider (D8): Elliptic's AML API,
 *                          wallet exposure, synchronous. Its risk score
 *                          decides (thresholds below).
 *   chainalysis_sanctions  the free sanctions list, the fallback until
 *                          Elliptic is contracted. A list lookup: CLEAR means
 *                          "not listed", not "low risk".
 *   ofac_sdn               OFAC's SDN list itself, Splash's own copy, refreshed
 *                          daily (lib/server/sanctions-list.ts). Free, no key,
 *                          and no address leaves Splash to be checked. On with
 *                          OFAC_SANCTIONS_LIST_ENABLED=true. A listing blocks
 *                          whatever any other provider says; alone it decides,
 *                          and CLEAR means "not on OFAC's list".
 *   sandbox                outside production only, deterministic, labelled.
 *   none                   production with nothing configured: no verdict.
 *
 * No verdict is ever asserted without a provider's answer. `verdict: null`
 * means unscreened: a timeout, an error, an answer without the provider's own
 * reference, a chain the provider was not asked about, or no provider at all.
 * Whatever reads a screening holds or refuses on null; nothing here turns
 * null into CLEAR.
 */

import { createHmac } from 'node:crypto';

import { isProductionRuntime } from '../server/runtime-mode.ts';
import { screenWalletAddress } from '../server/wallet-screening.ts';

export type KytVerdict = 'CLEAR' | 'BLOCK' | 'REVIEW';
export type KytProviderId = 'elliptic' | 'chainalysis_sanctions' | 'ofac_sdn' | 'sandbox' | 'none';

/** Splash's copy of OFAC's list (lib/server/sanctions-list.ts). null: no fresh list. */
export interface SanctionsListLookup {
  check(address: string): Promise<{ listed: { coin: string; entryUid: string; name: string } | null; publishedOn: string; refreshedAt: Date } | null>;
}

export type KytScreening = {
  provider: KytProviderId;
  verdict: KytVerdict | null;
  /** The provider's reference for the answer; null when there was none. */
  reference: string | null;
  detail: string;
  screenedAt: string | null;
  /** Elliptic's risk score (0 to 10) when it gave one. */
  riskScore?: number | null;
};

export type KytSubject = {
  /** 'SUI', 'SOLANA', or an EVM chain name. */
  chain: string;
  address: string;
  direction: 'deposit' | 'recipient';
  txRef?: string;
};

export interface KytProvider {
  id: KytProviderId;
  /** True only for the labelled sandbox, which never runs in production. */
  sandbox?: boolean;
  screen(subject: KytSubject): Promise<KytScreening>;
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

// ─── What is screened: the subject kinds and the address formats ────────────

/** What a stored screening was about (lib/server/kyt-screenings.ts). */
export const SCREENING_KINDS = ['deposit', 'wallet_recipient', 'exchange_recipient', 'cross_chain_recipient'] as const;
export type ScreeningKind = (typeof SCREENING_KINDS)[number];
export const isScreeningKind = (v: unknown): v is ScreeningKind => typeof v === 'string' && (SCREENING_KINDS as readonly string[]).includes(v);

/**
 * The chains a recipient may be on: Sui itself, CCTP V2's USDC chains (D5c),
 * and BNB Chain (BSC, chain id 56), where a supplier is paid USDT or USDC
 * through NEAR Intents (lib/server/bsc-payouts.ts). BSC is screened here only;
 * it is not a CCTP chain (lib/recipients/wallet-recipients.ts keeps its own list).
 */
export const EVM_CHAINS = ['ETHEREUM', 'BASE', 'ARBITRUM', 'OPTIMISM', 'POLYGON', 'AVALANCHE', 'BSC'] as const;
export const SCREENING_CHAINS = ['SUI', 'SOLANA', ...EVM_CHAINS] as const;
export type ScreeningChain = (typeof SCREENING_CHAINS)[number];

export class ScreeningSubjectError extends Error {
  readonly code: 'unsupported_chain' | 'bad_address' | 'wrong_chain_for_kind';
  constructor(code: ScreeningSubjectError['code'], message: string) {
    super(message);
    this.name = 'ScreeningSubjectError';
    this.code = code;
  }
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * One address, checked against its chain's format and put in the one form
 * Splash stores: a Sui address as 0x + 64 lower-case hex, an EVM address as
 * 0x + 40 lower-case hex, a Solana address as given (base58 is
 * case-sensitive). A wrong format is refused, never screened: a provider's
 * "not listed" for a mistyped address is a CLEAR about nobody.
 */
export function normalizeScreeningSubject(chainInput: unknown, addressInput: unknown, kind?: ScreeningKind): { chain: ScreeningChain; address: string } {
  const chain = typeof chainInput === 'string' ? chainInput.trim().toUpperCase() : '';
  const raw = typeof addressInput === 'string' ? addressInput.trim() : '';
  if (!(SCREENING_CHAINS as readonly string[]).includes(chain)) {
    throw new ScreeningSubjectError('unsupported_chain', `Splashz screens addresses on ${SCREENING_CHAINS.join(', ')}.`);
  }
  if (kind === 'cross_chain_recipient' && chain === 'SUI') {
    throw new ScreeningSubjectError('wrong_chain_for_kind', 'A cross-chain recipient is on another chain than Sui.');
  }
  if ((kind === 'wallet_recipient' || kind === 'exchange_recipient') && chain !== 'SUI') {
    throw new ScreeningSubjectError('wrong_chain_for_kind', 'A wallet or exchange recipient on another chain is a cross-chain recipient.');
  }
  if (chain === 'SUI') {
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(raw)) throw new ScreeningSubjectError('bad_address', 'A Sui address is 0x followed by up to 64 hex characters.');
    return { chain, address: `0x${raw.slice(2).toLowerCase().padStart(64, '0')}` };
  }
  if (chain === 'SOLANA') {
    if (raw.length < 32 || raw.length > 44 || !BASE58.test(raw)) throw new ScreeningSubjectError('bad_address', 'A Solana address is 32 to 44 base58 characters.');
    return { chain, address: raw };
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw new ScreeningSubjectError('bad_address', `An address on ${chain} is 0x followed by 40 hex characters.`);
  return { chain: chain as ScreeningChain, address: raw.toLowerCase() };
}

/**
 * Is this screening a provider's answer here? Only with a verdict, the
 * provider's own reference and the time it answered; and the labelled
 * sandbox's never is in production, whatever else is set (a sandbox CLEAR
 * kept by a non-production server writing to the same database is not an
 * answer about anyone). Only the runtime mode decides.
 */
export function isProviderAnswer(
  s: { provider: string; verdict: KytVerdict | string | null; reference: string | null; screenedAt: string | Date | null } | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!s || s.verdict === null || !s.reference || !s.screenedAt) return false;
  return !(s.provider === 'sandbox' && isProductionRuntime(env));
}

/** The screening as a decision may read it: anything that is not a provider's answer here has no verdict. */
export function asProviderAnswer(s: KytScreening, env: NodeJS.ProcessEnv = process.env): KytScreening {
  if (isProviderAnswer(s, env) || s.verdict === null) return s;
  return { ...s, verdict: null, detail: `${s.detail} This is not a provider's answer here, so it was not taken as screened.`.slice(0, 500) };
}

/** A payment to this screening may go ahead: CLEAR only. REVIEW waits for a person; null is unscreened. */
export function screeningPermitsPayment(s: Pick<KytScreening, 'verdict'> | null | undefined): boolean {
  return s?.verdict === 'CLEAR';
}

// ─── Elliptic ────────────────────────────────────────────────────────────────

/**
 * Splash's starting thresholds on Elliptic's 0 to 10 risk score, until
 * compliance sets them at contract (ELLIPTIC_REVIEW_SCORE,
 * ELLIPTIC_BLOCK_SCORE): at or above BLOCK the address is refused, at or
 * above REVIEW a person looks first, below it the address is clear.
 */
export const ELLIPTIC_DEFAULT_REVIEW_SCORE = 3;
export const ELLIPTIC_DEFAULT_BLOCK_SCORE = 7;
export const ELLIPTIC_DEFAULT_BASE_URL = 'https://aml-api.elliptic.co';
const ELLIPTIC_WALLET_PATH = '/v2/wallet/synchronous';

/**
 * Elliptic's request signature: HMAC-SHA256, keyed by the base64-decoded
 * secret, over timestamp (ms) + method + lower-cased path + body, in base64.
 */
export function ellipticSignature(secretBase64: string, timestampMs: string, method: string, path: string, body: string): string {
  return createHmac('sha256', Buffer.from(secretBase64, 'base64')).update(`${timestampMs}${method.toUpperCase()}${path.toLowerCase()}${body}`).digest('base64');
}

export type EllipticConfig = { apiKey: string; apiSecret: string; baseUrl: string; reviewScore: number; blockScore: number };

function scoreSetting(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

/** Elliptic's settings, or why they cannot be used. Nothing is guessed. */
export function ellipticConfig(env: NodeJS.ProcessEnv): { ok: true; config: EllipticConfig } | { ok: false; reason: string } | null {
  const apiKey = (env.ELLIPTIC_API_KEY ?? '').trim();
  const apiSecret = (env.ELLIPTIC_API_SECRET ?? '').trim();
  if (!apiKey && !apiSecret) return null;
  if (!apiKey || !apiSecret) return { ok: false, reason: 'Elliptic needs both its API key and its secret.' };
  // Elliptic issues the secret base64-encoded; a value that decodes to fewer
  // than 16 bytes is not one of its secrets, and every request would be refused.
  if (!/^[A-Za-z0-9+/=_-]+$/.test(apiSecret) || Buffer.from(apiSecret, 'base64').length < 16) {
    return { ok: false, reason: 'The Elliptic secret is not a base64 secret Elliptic issues.' };
  }
  const reviewScore = scoreSetting(env.ELLIPTIC_REVIEW_SCORE, ELLIPTIC_DEFAULT_REVIEW_SCORE);
  const blockScore = scoreSetting(env.ELLIPTIC_BLOCK_SCORE, ELLIPTIC_DEFAULT_BLOCK_SCORE);
  if (reviewScore === null || blockScore === null || reviewScore > blockScore) {
    return { ok: false, reason: 'The Elliptic thresholds must be numbers from 0 to 10, review no higher than block.' };
  }
  return { ok: true, config: { apiKey, apiSecret, baseUrl: (env.ELLIPTIC_BASE_URL ?? '').trim() || ELLIPTIC_DEFAULT_BASE_URL, reviewScore, blockScore } };
}

function unanswered(provider: KytProviderId, detail: string): KytScreening {
  return { provider, verdict: null, reference: null, detail, screenedAt: null };
}

/** Elliptic configured in a way that cannot work: it says so instead of answering. */
function ellipticMisconfigured(reason: string): KytProvider {
  return { id: 'elliptic', async screen() { return unanswered('elliptic', `${reason} This was not screened.`); } };
}

/**
 * Elliptic's wallet exposure, synchronous. The verdict comes only from its
 * answer: an answer without its own id, or without a numeric score, is not
 * one. A null score (Elliptic holds no exposure for the address) is REVIEW,
 * not CLEAR: a fresh address is exactly what an unknown payee looks like.
 */
export function ellipticProvider(config: EllipticConfig, deps: { fetcher?: Fetcher; now?: () => Date } = {}): KytProvider {
  const fetcher = deps.fetcher ?? fetch;
  return {
    id: 'elliptic',
    async screen(subject) {
      const now = deps.now?.() ?? new Date();
      const body = JSON.stringify({
        subject: { asset: 'holistic', blockchain: 'holistic', type: 'address', hash: subject.address },
        type: 'wallet_exposure',
        customer_reference: subject.txRef ? `${subject.direction}:${subject.txRef}`.slice(0, 120) : subject.direction,
      });
      const ts = String(now.getTime());
      let res: Response;
      try {
        res = await fetcher(`${config.baseUrl}${ELLIPTIC_WALLET_PATH}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-access-key': config.apiKey,
            'x-access-sign': ellipticSignature(config.apiSecret, ts, 'POST', ELLIPTIC_WALLET_PATH, body),
            'x-access-timestamp': ts,
          },
          body,
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        return unanswered('elliptic', 'Elliptic could not be reached, so this was not screened.');
      }
      if (!res.ok) return unanswered('elliptic', `Elliptic answered ${res.status}, so this was not screened.`);
      let answer: { id?: unknown; risk_score?: unknown; error?: unknown };
      try {
        answer = (await res.json()) as typeof answer;
      } catch {
        return unanswered('elliptic', 'Elliptic sent an answer Splashz could not read, so this was not screened.');
      }
      const id = typeof answer.id === 'string' && /^[A-Za-z0-9-]{6,80}$/.test(answer.id) ? answer.id : null;
      if (!id || answer.error) return unanswered('elliptic', 'Elliptic did not complete the analysis, so this was not screened.');
      const at = now.toISOString();
      if (answer.risk_score === null || answer.risk_score === undefined) {
        return { provider: 'elliptic', verdict: 'REVIEW', reference: `elliptic:${id}`, detail: 'Elliptic holds no risk score for this address. A person reviews it first.', screenedAt: at, riskScore: null };
      }
      const score = typeof answer.risk_score === 'number' && Number.isFinite(answer.risk_score) ? answer.risk_score : null;
      if (score === null || score < 0 || score > 10) return unanswered('elliptic', 'Elliptic sent a risk score Splashz could not read, so this was not screened.');
      const verdict: KytVerdict = score >= config.blockScore ? 'BLOCK' : score >= config.reviewScore ? 'REVIEW' : 'CLEAR';
      const detail = verdict === 'BLOCK' ? `Elliptic risk score ${score}: refused.` : verdict === 'REVIEW' ? `Elliptic risk score ${score}: a person reviews it first.` : `Elliptic risk score ${score}.`;
      return { provider: 'elliptic', verdict, reference: `elliptic:${id}`, detail, screenedAt: at, riskScore: score };
    },
  };
}

// ─── Chainalysis sanctions list, sandbox, none ───────────────────────────────

function chainalysisSanctions(apiKey: string, fetcher?: Fetcher, now?: () => Date): KytProvider {
  return {
    id: 'chainalysis_sanctions',
    async screen(subject) {
      const result = await screenWalletAddress(subject.address, { apiKey, fetcher, now: now?.() });
      const verdict = result.verdict === 'CLEAR' ? 'CLEAR' : result.verdict === 'BLOCK' ? 'BLOCK' : null;
      return {
        provider: 'chainalysis_sanctions',
        verdict,
        // The list's reference is a time, not an analysis of this address:
        // the address is added so one answer is never another address's.
        reference: verdict && result.reference ? `${result.reference}:${subject.chain}:${subject.address}` : null,
        detail: result.detail,
        screenedAt: verdict && result.screenedAt ? result.screenedAt.toISOString() : null,
      };
    },
  };
}

/**
 * The sandbox: an address ending in `dead` is a sanctions hit, one ending in
 * `beef` needs review, anything else is clear. Never in production.
 */
function sandbox(now?: () => Date): KytProvider {
  return {
    id: 'sandbox',
    sandbox: true,
    async screen(subject) {
      const a = subject.address.toLowerCase();
      const verdict: KytVerdict = a.endsWith('dead') ? 'BLOCK' : a.endsWith('beef') ? 'REVIEW' : 'CLEAR';
      const at = (now?.() ?? new Date()).toISOString();
      return { provider: 'sandbox', verdict, reference: `sandbox:${verdict.toLowerCase()}:${a.slice(-8)}:${at}`, detail: 'Sandbox screening: not a real provider.', screenedAt: at };
    },
  };
}

/** OFAC's SDN list, from Splash's own copy. A stale or unreadable copy answers nothing. */
function ofacSdn(lookup: SanctionsListLookup | null, now?: () => Date): KytProvider {
  return {
    id: 'ofac_sdn',
    async screen(subject) {
      if (!lookup) return unanswered('ofac_sdn', 'OFAC\'s list is switched on but this server path cannot read it, so this was not screened.');
      let answer;
      try {
        answer = await lookup.check(subject.address);
      } catch {
        return unanswered('ofac_sdn', 'Splashz\'s copy of OFAC\'s list could not be read, so this was not screened.');
      }
      if (!answer) return unanswered('ofac_sdn', 'Splashz\'s copy of OFAC\'s list has not been refreshed in the last two days, so this was not screened.');
      const at = (now?.() ?? new Date()).toISOString();
      if (answer.listed) {
        return {
          provider: 'ofac_sdn',
          verdict: 'BLOCK',
          reference: `ofac-sdn:${answer.publishedOn}:${answer.listed.entryUid}:${subject.chain}:${subject.address}`.slice(0, 500),
          detail: `On OFAC's SDN list (${answer.listed.coin}): ${answer.listed.name}.`.slice(0, 500),
          screenedAt: at,
        };
      }
      return {
        provider: 'ofac_sdn',
        verdict: 'CLEAR',
        reference: `ofac-sdn:${answer.publishedOn}:${subject.chain}:${subject.address}`.slice(0, 500),
        detail: `Not on OFAC's SDN list (published ${answer.publishedOn}). A list check, not a risk score.`,
        screenedAt: at,
      };
    },
  };
}

function none(): KytProvider {
  return { id: 'none', async screen() { return unanswered('none', 'No screening provider is configured on this server.'); } };
}

/**
 * The main provider decides, and a sanctions list can only make it stricter:
 * a listed address is BLOCK whatever the main provider says, and anything
 * else is the main provider's verdict, but only when the list answered too: a
 * list that is down leaves the screening unanswered. A sanctions-list CLEAR
 * ("not listed") is never taken for the main provider's answer.
 */
function withSanctionsList(main: KytProvider, list: KytProvider): KytProvider {
  return {
    id: main.id,
    async screen(subject) {
      // Both at once: each has its own deadline, so the pair is held no
      // longer than the slower one, not the sum of the two.
      const [listed, answer] = await Promise.all([list.screen(subject), main.screen(subject)]);
      if (listed.verdict === 'BLOCK') return listed;
      // A list that gave no answer is not "not listed": the main verdict
      // alone never stands for a screening that was meant to include it.
      if (listed.verdict === null) {
        return unanswered(main.id, 'The sanctions list gave no answer, so this was not screened.');
      }
      return { ...answer, detail: `${answer.detail} Sanctions list: ${listed.verdict}.` };
    },
  };
}

/**
 * The provider this server screens with. Elliptic, the contracted provider
 * (D8), decides when it is configured; with Chainalysis's sanctions list also
 * configured, a listing still blocks. Chainalysis alone is the fallback until
 * Elliptic is contracted. With neither, production answers no verdict and
 * development uses the sandbox. `USE_MOCK_APIS` never brings the sandbox into
 * production: only the runtime mode decides.
 */
export function kytProviderFromEnv(env: NodeJS.ProcessEnv = process.env, deps: { fetcher?: Fetcher; now?: () => Date; sanctionsList?: SanctionsListLookup } = {}): KytProvider {
  const e = ellipticConfig(env);
  const elliptic = e === null ? null : e.ok ? ellipticProvider(e.config, deps) : ellipticMisconfigured(e.reason);
  const chainalysis = (env.CHAINALYSIS_SANCTIONS_API_KEY ?? '').trim();
  const list = chainalysis ? chainalysisSanctions(chainalysis, deps.fetcher, deps.now) : null;
  const main = elliptic && list ? withSanctionsList(elliptic, list) : elliptic ?? list;
  // OFAC's own list: on by setting. Switched on, a path without the database answers nothing rather than skipping it.
  const ofac = (env.OFAC_SANCTIONS_LIST_ENABLED ?? '').trim().toLowerCase() === 'true' ? ofacSdn(deps.sanctionsList ?? null, deps.now) : null;
  if (ofac) return main ? withSanctionsList(main, ofac) : ofac;
  return main ?? (isProductionRuntime(env) ? none() : sandbox(deps.now));
}
