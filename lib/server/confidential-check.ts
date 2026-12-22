/**
 * The confidential check, a developer tool: can the NEAR Intents account that
 * a passkey controls hold a Confidential balance, read it, and pay from it to
 * BNB Chain? Behind /dev/confidential-check. Not available to US persons.
 *
 * It answers 404 in production, and to everyone who is not signed in with an
 * email in CONFIDENTIAL_CHECK_ALLOWED_EMAILS (empty: nobody).
 *
 * This file is the only place that talks to NEAR for it. The partner key is
 * read here, sent as X-API-Key as the funding code sends it
 * (lib/server/funding-near.ts), and removed from everything that is kept or
 * returned, with the user's session and the passkey's signature.
 *
 * It moves no money by itself. R2 is money the person sends from their own
 * wallet; R4, R5 and BACK move only what their own passkey signs. P2 signs a
 * real payout too, and is offered only while the balance reads zero. What is held on
 * the server, in memory only, is the record of the run and NEAR's 15-minute
 * session for reading the balance.
 *
 * Rules kept here, not only on the page:
 *   - steps run in order, and nothing runs after a failure, except BACK,
 *     which sends what is in the balance to the person's own Sui address
 *   - no step may move more than 5 USDT or 5 USDC (CAPS)
 *   - a quote is dry until the person confirms the amount, coin and recipient
 *   - nothing is retried
 */
import { ALL_STEPS, newStep, shortened, STEP_ORDER, unitsText, type Confirm, type ConfirmShown, type Exchange, type Minimum, type Practice, type RunView, type StepId } from '../confidential-check/result.ts';
import { suiScanTxUrlOn } from '../explorer.ts';
import { checkBscTokenList } from '../funding/bsc.ts';
import { confidentialQuoteRequest, isConfidentialMovePayload, type ConfidentialLane, type ConfidentialQuoteRequest } from '../funding/confidential-move.ts';
import { IntentsAccountError, intentsAccountOfP256, ownershipPayload, readPasskeyAssertion, webauthnChallenge, type PasskeyAssertion } from '../funding/intents-account.ts';
import { closesAt, isEvmAddress, isIntentsAccount, ONE_CLICK_ASSETS, ONE_CLICK_BASE_URL, ONE_CLICK_DEPOSIT_WINDOW_MS, OneClickError, parseOneClickQuote, type OneClickQuoteRequest } from '../funding/near-intents.ts';
import { ONE_CLICK_SIGNING_KEY, verifyOneClickQuote } from '../funding/near-intents-signature.ts';

type Fetcher = typeof fetch;

export type CheckUser = { email: string; userId: string };
export type CheckPasskey = { publicKey: Uint8Array; rpId: string };

/** What the browser is asked to sign. */
export type SignRequest = { payload: string; challenge: string; rpId: string };

/** The steps that ask for a real payout quote and a passkey signature. */
type PayStep = 'P2' | 'R4' | 'R5' | 'BACK';

type Pending =
  | { kind: 'sign-in'; step: 'R3' | 'sign-in'; payload: string; confirm: Confirm }
  | { kind: 'quote'; step: 'R2' | PayStep; amount: bigint; confirm: Confirm }
  | { kind: 'sign'; step: PayStep; amount: bigint; payload: string; confirm: Confirm }
  | { kind: 'accept'; step: 'P2'; confirm: Confirm };

type Run = {
  view: RunView;
  pending: Pending | null;
  /** A call is running: a second click is refused, so nothing is asked for twice. */
  busy: boolean;
  /** The deposit address of the step that is waiting. */
  depositAddress: string | null;
  /** What R2 delivered, in USDC units. */
  delivered: bigint | null;
};
/** `issued` is every token NEAR gave this account, kept only so that none can come back in an answer. */
type Session = { token: string; until: number; issued: string[] };
export type CheckMemory = { runs: Map<string, Run>; sessions: Map<string, Session> };
export const newMemory = (): CheckMemory => ({ runs: new Map(), sessions: new Map() });

const held = globalThis as typeof globalThis & { __splashConfidentialCheck?: CheckMemory };
/** Kept across the dev server's reloads of this file. A restart clears it. */
const defaultMemory = (): CheckMemory => (held.__splashConfidentialCheck ??= newMemory());

export type CheckDeps = {
  env: NodeJS.ProcessEnv;
  fetcher: Fetcher;
  now: () => Date;
  random: (bytes: number) => Uint8Array;
  /** The NEAR node read for the contract's salt. */
  rpcUrl: string;
  /** The signed-in person, or null. Read only after the production check. */
  user: () => Promise<CheckUser | null>;
  /** This person's own passkey on this site, or null. */
  passkey: (userId: string) => Promise<CheckPasskey | null>;
  memory?: CheckMemory;
  /** NEAR's quote signing key, for tests; the published one otherwise. */
  signingKey?: string;
};

const USDT = ONE_CLICK_ASSETS.BSC_USDT;
const USDC = ONE_CLICK_ASSETS.SUI_USDC;
/** The most any step may move, in smallest units. */
export const CAPS = { USDT: 5_000_000_000_000_000_000n, USDC: 5_000_000n } as const;
export const DEFAULT_IN = '3000000000000000000';
export const DEFAULT_OUT = '2000000';
/** "About zero" for R5: under one US cent. */
const DUST = 10_000n;
const HTTP_TIMEOUT_MS = 30_000;
/** 1%, as in the live BNB Chain test of 22 Dec 2026. */
const SLIPPAGE_BPS = 100;
const PAYOUT_WINDOW_MS = 20 * 60 * 1000;
const REMOVED = '[removed]';
/** NEAR's session lasts 15 minutes. It is dropped a little early, so no quote goes out on one about to end. */
const SESSION_MAX_MS = 15 * 60 * 1000;
const SESSION_MARGIN_MS = 30 * 1000;
const NO_STORE = { 'Cache-Control': 'no-store' };
/** What the minimum check tries, in coins, going down. */
const MINIMUM_TRIES = ['2', '1', '0.5', '0.1', '0.05', '0.02'];

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const notFound = () => json({ error: 'Not found' }, 404);

/** A refusal made here, with nothing sent that could move money. It does not fail the step. */
class Refused extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, code: string, status = 409) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The step has failed: the run stops. `near` is NEAR's own words, when it spoke. */
class StepFailed extends Error {
  readonly near: string | null;
  constructor(message: string, near: string | null = null) {
    super(message);
    this.near = near;
  }
}

// ─── Who may use it ──────────────────────────────────────────────────────

/** The allowlist, lower case. Missing or empty: nobody. */
export function allowedEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CONFIDENTIAL_CHECK_ALLOWED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter((e) => e.length > 0);
}

/** May this email use the page and its route here? Never in production. */
export function checkAllowed(env: NodeJS.ProcessEnv, email: string | null | undefined): boolean {
  if (env.NODE_ENV === 'production') return false;
  const who = (email ?? '').trim().toLowerCase();
  return who.length > 0 && allowedEmails(env).includes(who);
}

/** For the page: production is answered before the session is read. */
export async function pageAllowed(env: NodeJS.ProcessEnv, email: () => Promise<string | null | undefined>): Promise<boolean> {
  if (env.NODE_ENV === 'production') return false;
  return checkAllowed(env, await email().catch(() => null));
}

async function gate(deps: CheckDeps): Promise<CheckUser | null> {
  if (deps.env.NODE_ENV === 'production') return null;
  const user = await deps.user().catch(() => null);
  return user && checkAllowed(deps.env, user.email) ? user : null;
}

// ─── Limits ──────────────────────────────────────────────────────────────

/** A whole number of smallest units, above zero and within the cap. Anything else is refused before a request is made. */
export function amountWithinCap(value: unknown, coin: keyof typeof CAPS): bigint {
  if (typeof value !== 'string' || !/^[1-9]\d{0,29}$/.test(value)) throw new Refused(`The ${coin} amount must be a whole number in the coin's smallest unit, with no decimal point. Nothing was sent.`, 'bad_amount', 400);
  const n = BigInt(value);
  if (n > CAPS[coin]) throw new Refused(`This tool moves at most 5 ${coin} in one step. Nothing was sent.`, 'over_cap', 400);
  return n;
}

// ─── What is kept of a call ──────────────────────────────────────────────

/** Every occurrence of a secret replaced, as it is and as JSON or a URL writes it. */
export function scrub<T>(value: T, secrets: string[]): T {
  let text = JSON.stringify(value);
  if (text === undefined) return value;
  for (const s of secrets) {
    if (s.length < 4) continue;
    for (const form of new Set([s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s)])) text = text.split(form).join(REMOVED);
  }
  return JSON.parse(text) as T;
}

function shownHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => {
    const name = k.toLowerCase();
    return [k, name === 'x-api-key' ? REMOVED : name === 'authorization' ? `Bearer ${REMOVED}` : v];
  }));
}

const HIDDEN = new Set(['accessToken', 'refreshToken', 'client_data_json', 'authenticator_data']);

/** The user's session and what the passkey made are not kept. NEAR's own signature on a quote is. */
function shownBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  return Object.fromEntries(Object.entries(body as Record<string, unknown>).map(([k, v]) => {
    if (HIDDEN.has(k)) return [k, REMOVED];
    if (k === 'signedData' && v && typeof v === 'object') return [k, { ...(shownBody(v) as object), signature: REMOVED }];
    return [k, v];
  }));
}

/** NEAR's own words from a refusal. */
function nearWords(status: number, body: unknown): string {
  if (status === 0) return 'No answer: NEAR could not be reached (network error or timeout).';
  const message = body && typeof body === 'object' ? (body as { message?: unknown }).message : body;
  const text = typeof message === 'string' && message ? message : JSON.stringify(body);
  return `HTTP ${status}: ${(text ?? '').slice(0, 2000)}`;
}

const ok = (status: number) => status >= 200 && status < 300;
/** Answers that mean "not shown to you", which is not the same as "nothing there". */
const hidden = (status: number): boolean => [401, 403, 404].includes(status);

const NOTHING: Confirm = { amount: '0', asset: 'none', recipient: 'none' };
const aboutBalance = (words: string) => /balance|insufficient|not enough/i.test(words);

/** What NEAR's refusal of a signed payout from an empty balance was about, by its own words. Both, or neither, is unclear. */
export function practiceOutcome(words: string): Practice {
  const signature = /signature|webauthn|\bstandard\b|public.?key/i.test(words);
  if (aboutBalance(words) === signature) return 'unclear';
  return signature ? 'signature' : 'balance';
}

const sameConfirm = (a: Confirm, b: unknown): boolean => {
  const v = (b ?? {}) as Partial<Confirm>;
  return v.amount === a.amount && v.asset === a.asset && v.recipient === a.recipient;
};

function readAssertion(value: unknown): PasskeyAssertion {
  const v = (value ?? {}) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' && x.length <= 8192 ? x : '');
  return { clientDataJSON: s(v.clientDataJSON), authenticatorData: s(v.authenticatorData), signature: s(v.signature) };
}

/** Is Sui USDC still on NEAR's list as this tool uses it? The reason when not. */
function suiUsdcProblem(body: unknown): string | null {
  const list = (Array.isArray(body) ? body : []) as Array<{ assetId?: unknown; symbol?: unknown; decimals?: unknown; blockchain?: unknown } | null>;
  const found = list.filter((t) => t?.assetId === USDC.assetId);
  const [t] = found;
  if (found.length !== 1 || !t) return `USDC on Sui (${USDC.assetId}) is not on NEAR's token list exactly once.`;
  if (typeof t.symbol !== 'string' || /deprecated/i.test(t.symbol) || t.symbol.toUpperCase() !== 'USDC') return 'USDC on Sui is marked deprecated or listed under another name.';
  if (t.decimals !== USDC.decimals || t.blockchain !== 'sui') return 'USDC on Sui is listed with other decimals or on another chain.';
  return null;
}

/** "0.05" with 6 decimals is 50000. */
function toUnits(text: string, decimals: number): bigint {
  const [whole, part = ''] = text.split('.');
  return BigInt(whole + part.padEnd(decimals, '0'));
}

// ─── One request to this tool ────────────────────────────────────────────

/** GET: who is signed in, their passkey account, what is set, and the run so far. Never the key itself. */
export async function confidentialCheckGet(deps: CheckDeps): Promise<Response> {
  const user = await gate(deps);
  if (!user) return notFound();
  const passkey = await deps.passkey(user.userId);
  const accountId = passkey ? intentsAccountOfP256(passkey.publicKey) : null;
  const memory = deps.memory ?? defaultMemory();
  return json({
    email: user.email,
    account: passkey ? { accountId, rpId: passkey.rpId } : null,
    apiKeySet: (deps.env.NEAR_INTENTS_API_KEY ?? '').trim().length > 0,
    defaults: { amountIn: DEFAULT_IN, amountOut: DEFAULT_OUT },
    run: accountId ? memory.runs.get(`${user.userId}|${accountId}`)?.view ?? null : null,
  });
}

/**
 * POST { action, step?, confirm?, assertion?, ... }: one action of one step.
 *   start     a new run, which passes R1
 *   sign-in   the empty intent to sign, for NEAR's 15-minute session
 *   begin     the dry part of a step (R3: the empty intent to sign)
 *   confirm   the real quote for P2, R2, R4, R5 or BACK, after the person
 *             confirmed it; or going on from a P2 that gave no clear answer
 *   signed    what the passkey signed, after the person confirmed it
 *   status    look a waiting step up at NEAR
 *   resume    R2 from a deposit address already paid in an earlier run
 *   minimum   dry quotes going down, to find the least NEAR takes
 */
export async function confidentialCheckPost(request: Request, deps: CheckDeps): Promise<Response> {
  const user = await gate(deps);
  if (!user) return notFound();
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  const passkey = await deps.passkey(user.userId);
  if (!passkey) return json({ error: 'You have no passkey on this site yet. Set one up first.', code: 'no_passkey' }, 409);
  return new Check(deps, user, passkey).handle(body);
}

class Check {
  private readonly deps: CheckDeps;
  private readonly memory: CheckMemory;
  private readonly passkey: CheckPasskey;
  private readonly accountId: string;
  private readonly key: string;
  private readonly partnerKey: string;
  private readonly base: string;
  private readonly secrets: string[] = [];

  constructor(deps: CheckDeps, user: CheckUser, passkey: CheckPasskey) {
    this.deps = deps;
    this.memory = deps.memory ?? defaultMemory();
    this.passkey = passkey;
    this.accountId = intentsAccountOfP256(passkey.publicKey);
    this.key = `${user.userId}|${this.accountId}`;
    this.partnerKey = (deps.env.NEAR_INTENTS_API_KEY ?? '').trim();
    if (this.partnerKey) this.secrets.push(this.partnerKey);
    // Known before it is used, so no answer can carry it back.
    const session = this.memory.sessions.get(this.key);
    if (session) this.secrets.push(...session.issued);
    this.base = ((deps.env.NEAR_INTENTS_API_URL ?? '').trim() || ONE_CLICK_BASE_URL).replace(/\/+$/, '');
  }

  private at(): string {
    return this.deps.now().toISOString();
  }

  async handle(body: Record<string, unknown>): Promise<Response> {
    let run = this.memory.runs.get(this.key) ?? null;
    let locked: Run | null = null;
    try {
      if (run?.busy) throw new Refused('A step is still running. Wait for it to finish.', 'busy');
      if (body.action === 'start') run = this.start(body, run);
      if (!run) throw new Refused('Start a run first.', 'no_run');
      run.busy = true;
      locked = run;
      if (body.action !== 'start') await this.act(run, body);
      return this.answer(run);
    } catch (error) {
      if (error instanceof Refused) return this.answer(run, { error: error.message, code: error.code }, error.status);
      if (error instanceof IntentsAccountError) return this.answer(run, { error: `${error.message} Nothing was sent.`, code: error.code }, 400);
      // Its text could hold anything, so it is neither shown nor logged.
      return this.answer(run, { error: 'Something went wrong on this server. Look at the log before doing anything else.', code: 'server_error' }, 500);
    } finally {
      if (locked) locked.busy = false;
    }
  }

  private answer(run: Run | null, extra: Record<string, unknown> = {}, status = 200): Response {
    const p = run?.pending;
    const sign: SignRequest | null = p && (p.kind === 'sign' || p.kind === 'sign-in') ? { payload: p.payload, challenge: webauthnChallenge(p.payload), rpId: this.passkey.rpId } : null;
    return json(scrub({ ...extra, run: run?.view ?? null, sign }, this.secrets), status);
  }

  // ─── The run ───────────────────────────────────────────────────────────

  private start(body: Record<string, unknown>, before: Run | null): Run {
    if (before && body.discard !== true && ALL_STEPS.some((s) => before.view.steps[s].status === 'waiting')) throw new Refused('A step of the last run is still waiting for NEAR, and money may be on its way. Check its status first.', 'still_waiting');
    // A quick tunnel's name is gone when it closes, and the passkey made for it, with the money, goes too.
    if (/(^|\.)trycloudflare\.com$/i.test(this.passkey.rpId)) throw new Refused('This site address is temporary. A passkey made for it stops working when the address goes, and the money with it. Open the page on localhost.', 'temporary_site');
    const amountIn = amountWithinCap(body.amountIn ?? DEFAULT_IN, 'USDT');
    const amountOut = amountWithinCap(body.amountOut ?? DEFAULT_OUT, 'USDC');
    const typed = typeof body.bnbAddress === 'string' ? body.bnbAddress.trim() : '';
    if (!isEvmAddress(typed)) throw new Refused('Enter your own BNB Chain address: 0x and 40 hex digits.', 'bad_address', 400);
    const bnbAddress = typed.toLowerCase();
    if (bnbAddress === this.accountId) throw new Refused('That is the passkey account at NEAR, not a wallet. It cannot receive on BNB Chain.', 'bad_address', 400);
    const suiAddress = typeof body.suiAddress === 'string' ? body.suiAddress.trim().toLowerCase() : '';
    if (!/^0x[0-9a-f]{64}$/.test(suiAddress) || /^0x0{64}$/.test(suiAddress)) throw new Refused('Enter your own Sui address: 0x and 64 hex digits.', 'bad_address', 400);
    const now = this.at();
    const steps = Object.fromEntries(ALL_STEPS.map((s) => [s, newStep()])) as RunView['steps'];
    steps.R1 = { ...newStep(), status: 'passed', startedAt: now, endedAt: now, notes: [`The account is ${shortened(this.accountId)}, made from your passkey for ${this.passkey.rpId}. Only that passkey can move what is in it.`] };
    const run: Run = {
      view: { startedAt: now, accountId: this.accountId, bnbAddress, suiAddress, amountIn: amountIn.toString(), amountOut: amountOut.toString(), steps, stoppedAt: null, confirm: null, deposit: null, privateBalance: null, practice: null, minimums: [], log: [] },
      pending: null,
      busy: false,
      depositAddress: null,
      delivered: null,
    };
    this.memory.runs.set(this.key, run);
    return run;
  }

  /** May this step run now? In order, once, and never after a failure. */
  private ready(run: Run, step: StepId): void {
    const busy = ALL_STEPS.find((s) => run.view.steps[s].status === 'waiting');
    if (busy) throw new Refused(`${busy} is waiting for NEAR. Check its status instead.`, 'waiting');
    // The way out: open after a failure too, and as often as it takes.
    if (step === 'BACK') return;
    if (run.view.stoppedAt) throw new Refused(`The run stopped at ${run.view.stoppedAt}. Nothing after it runs.`, 'stopped');
    const open = STEP_ORDER.slice(0, STEP_ORDER.indexOf(step)).find((s) => !['passed', 'noted'].includes(run.view.steps[s].status));
    if (open) throw new Refused(`${open} has not passed yet.`, 'out_of_order');
    const { status } = run.view.steps[step];
    if (status === 'passed' || status === 'noted') throw new Refused(`${step} is already done.`, 'done');
  }

  private async act(run: Run, body: Record<string, unknown>): Promise<void> {
    const step = ALL_STEPS.find((s) => s === body.step) ?? null;
    const paying = step === 'P2' || step === 'R4' || step === 'R5' || step === 'BACK' ? step : null;
    const real = step === 'R2' ? step : paying;
    if (body.action === 'sign-in') return this.prepareSignIn(run, 'sign-in');
    if (body.action === 'minimum') return this.minimum(run);
    if (body.action === 'resume') return this.inStep(run, 'R2', () => this.resume(run, body.depositAddress));
    if (body.action === 'begin' && step && step !== 'R1') return this.inStep(run, step, () => this.begin(run, step));
    if (body.action === 'confirm' && step === 'P2' && run.pending?.kind === 'accept') return this.inStep(run, step, async () => this.goOn(run, body.confirm));
    if (body.action === 'confirm' && real) return this.inStep(run, real, () => this.realQuote(run, real, body.confirm));
    if (body.action === 'signed' && body.step === 'sign-in') return this.openSession(run, 'sign-in', body);
    if (body.action === 'signed' && step === 'R3') return this.inStep(run, step, () => this.readBalance(run, body));
    if (body.action === 'signed' && paying) return this.inStep(run, paying, () => this.submit(run, paying, body));
    if (body.action === 'status' && real && real !== 'P2') return this.status(run, real);
    throw new Refused('Unknown action.', 'unknown_action', 400);
  }

  private async inStep(run: Run, step: StepId, work: () => Promise<void>): Promise<void> {
    this.ready(run, step);
    try {
      run.view.steps[step].startedAt ??= this.at();
      await work();
    } catch (error) {
      if (!(error instanceof StepFailed)) throw error;
      this.fail(run, step, error);
    }
  }

  private clear(run: Run): void {
    run.pending = null;
    run.view.confirm = null;
  }

  private fail(run: Run, step: StepId, why: StepFailed): void {
    const s = run.view.steps[step];
    s.status = 'failed';
    s.endedAt = this.at();
    s.nearError = why.near === null ? null : scrub(why.near, this.secrets);
    s.notes.push(why.message);
    run.view.stoppedAt ??= step;
    run.view.deposit = null;
    this.clear(run);
  }

  private pass(run: Run, step: StepId, note: string): void {
    const s = run.view.steps[step];
    s.status = 'passed';
    s.endedAt = this.at();
    s.notes.push(note);
    run.view.deposit = null;
    this.clear(run);
  }

  private askConfirm(run: Run, pending: Pending, shown: Omit<ConfirmShown, keyof Confirm>): void {
    run.pending = pending;
    run.view.confirm = { ...pending.confirm, ...shown, step: pending.step, action: pending.kind === 'sign-in' ? 'sign' : pending.kind };
    if (pending.step !== 'sign-in') run.view.steps[pending.step].status = 'needs_confirm';
  }

  /** The prepared item this click confirms. */
  private take<K extends Pending['kind']>(run: Run, kind: K, step: StepId | 'sign-in', confirm: unknown): Extract<Pending, { kind: K }> {
    const p = run.pending;
    if (!p || p.kind !== kind || p.step !== step) throw new Refused('There is nothing prepared for this step to confirm. Start the step again.', 'nothing_pending');
    if (!sameConfirm(p.confirm, confirm)) throw new Refused('What was confirmed is not what this step would do. Nothing was sent.', 'not_confirmed');
    return p as Extract<Pending, { kind: K }>;
  }

  // ─── Calls ─────────────────────────────────────────────────────────────

  private async ask(run: Run, step: string, label: string, url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown }, keep: (body: unknown) => unknown = (b) => b): Promise<{ status: number; body: unknown }> {
    let status = 0;
    let body: unknown = null;
    try {
      const response = await this.deps.fetcher(url, { method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(HTTP_TIMEOUT_MS), cache: 'no-store' });
      const text = await response.text();
      status = response.status;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text.slice(0, 4000);
      }
    } catch {
      status = 0;
      body = null;
    }
    const kept: Exchange = {
      at: this.at(),
      step,
      label,
      request: { method: init.method, url, headers: shownHeaders(init.headers), ...(init.body === undefined ? {} : { body: shownBody(init.body) }) },
      response: status === 0 ? { error: 'NEAR could not be reached (network error or timeout).' } : { status, body: ok(status) ? keep(shownBody(body)) : shownBody(body) },
    };
    run.view.log.push(scrub(kept, this.secrets));
    return { status, body };
  }

  private partnerHeaders(withBody: boolean): Record<string, string> {
    return { Accept: 'application/json', ...(withBody ? { 'Content-Type': 'application/json' } : {}), ...(this.partnerKey ? { 'X-API-Key': this.partnerKey } : {}) };
  }

  private session(): string | null {
    const s = this.memory.sessions.get(this.key);
    if (!s) return null;
    return s.until > this.deps.now().getTime() ? s.token : null;
  }

  private needSession(): string {
    const session = this.session();
    if (!session) throw new Refused('Sign in to NEAR with your passkey first. Nothing was sent.', 'sign_in_first');
    return session;
  }

  /** A Confidential quote carries the partner key and the user's session. Without either, nothing is sent. */
  private quoteHeaders(): Record<string, string> {
    if (!this.partnerKey) throw new Refused('NEAR_INTENTS_API_KEY is not set on this server. A Confidential quote needs it. Nothing was sent.', 'no_partner_key');
    return { ...this.partnerHeaders(true), Authorization: `Bearer ${this.needSession()}` };
  }

  private laneOf(run: Run, step: 'S1' | 'S2' | 'R2' | PayStep): ConfidentialLane {
    const { accountId } = this;
    if (step === 'S1' || step === 'R2') return { lane: 'in', accountId, bnbAddress: run.view.bnbAddress };
    if (step === 'R5' || step === 'BACK') return { lane: 'out_sui', accountId, suiAddress: run.view.suiAddress };
    return { lane: 'out_bnb', accountId, bnbAddress: run.view.bnbAddress };
  }

  private async quote(run: Run, step: string, label: string, lane: ConfidentialLane, amount: bigint, dry: boolean) {
    // Again here, whatever was checked before: nothing above the cap leaves this server.
    amountWithinCap(amount.toString(), lane.lane === 'in' ? 'USDT' : 'USDC');
    const headers = this.quoteHeaders();
    const asked = new Date(this.deps.now().getTime() + (lane.lane === 'in' ? ONE_CLICK_DEPOSIT_WINDOW_MS : PAYOUT_WINDOW_MS));
    const sent = confidentialQuoteRequest({ ...lane, dry, amount, slippageBps: SLIPPAGE_BPS, deadline: asked });
    const { status, body } = await this.ask(run, step, label, `${this.base}/v0/quote`, { method: 'POST', headers, body: sent });
    const session = this.memory.sessions.get(this.key);
    if (status === 401 && session) session.until = 0;
    return { status, body, sent, asked };
  }

  /** The amounts of a quote that is the one asked for. Anything else fails the step. */
  private readQuote(status: number, body: unknown, sent: ConfidentialQuoteRequest) {
    if (!ok(status)) throw new StepFailed(status === 401 ? 'NEAR did not accept the partner key and your sign-in together. Nothing moved.' : 'NEAR did not give a quote. Nothing moved.', nearWords(status, body));
    try {
      const b = body as { quoteRequest?: Record<string, unknown> } | null;
      if (b?.quoteRequest?.dry !== sent.dry) throw new OneClickError('The route answered for a different dry than was asked.', 'mismatch');
      // Funding's reader, as for a price only: it checks every field that decides where money goes.
      const read = parseOneClickQuote({ ...b, quoteRequest: { ...b.quoteRequest, dry: true } }, { ...sent, dry: true } as unknown as OneClickQuoteRequest);
      return { read, signed: verifyOneClickQuote(body, this.deps.signingKey ?? ONE_CLICK_SIGNING_KEY) };
    } catch (error) {
      if (error instanceof OneClickError) throw new StepFailed(`${error.message} Nothing moved.`);
      throw error;
    }
  }

  private async dry(run: Run, step: 'S1' | 'S2' | 'R2' | PayStep, amount: bigint): Promise<void> {
    const { status, body, sent } = await this.quote(run, step, 'dry quote', this.laneOf(run, step), amount, true);
    const { read, signed } = this.readQuote(status, body, sent);
    const from = step === 'S1' || step === 'R2' ? USDT : USDC;
    const to = step === 'S2' || step === 'P2' || step === 'R4' ? USDT : USDC;
    const text = (n: bigint, coin: { decimals: number; symbol: string }) => `${unitsText(n.toString(), coin.decimals)} ${coin.symbol}`;
    const { notes } = run.view.steps[step];
    notes.push(`Dry quote: ${text(amount, from)} in, about ${text(read.estimatedOutMinor, to)} out, at least ${text(read.minOutMinor, to)}${read.timeEstimateSeconds === null ? '' : `, about ${read.timeEstimateSeconds} s`}. Nothing moved.`);
    if (!signed) notes.push('NEAR’s signature on this dry quote could not be checked. A real quote with that problem is refused.');
  }

  // ─── The dry part of each step ─────────────────────────────────────────

  private async begin(run: Run, step: Exclude<StepId, 'R1'>): Promise<void> {
    if (step === 'R3') return this.prepareSignIn(run, 'R3');
    if (step === 'P1') {
      const now = await this.balance(run, 'P1');
      return this.pass(run, 'P1', `NEAR gave the balance: ${unitsText(now.toString(), USDC.decimals)} USDC.`);
    }
    if (step === 'S1') return this.beginS1(run);
    if (step === 'S2') {
      await this.dry(run, 'S2', BigInt(run.view.amountOut));
      return this.pass(run, 'S2', 'A quote returned.');
    }
    if (step === 'R2') {
      const amount = amountWithinCap(run.view.amountIn, 'USDT');
      await this.dry(run, 'R2', amount);
      return this.askConfirm(run, { kind: 'quote', step, amount, confirm: { amount: amount.toString(), asset: USDT.assetId, recipient: this.accountId } }, {
        heading: 'Ask NEAR for a deposit address. This click moves nothing. You send the money yourself afterwards.',
        amountText: `${unitsText(amount.toString(), USDT.decimals)} USDT`,
        assetLabel: 'USDT on BNB Chain',
        recipientLabel: 'Your Confidential balance',
        button: 'I confirm: get the deposit address',
      });
    }
    return this.beginPayout(run, step);
  }

  private async beginS1(run: Run): Promise<void> {
    // Refused here when the key or the sign-in is missing, before the token list is read.
    this.quoteHeaders();
    const used = [USDT.assetId, USDC.assetId] as string[];
    const list = await this.ask(run, 'S1', 'token list', `${this.base}/v0/tokens`, { method: 'GET', headers: { Accept: 'application/json' } }, (b) => (Array.isArray(b) ? { tokens: b.length, used: b.filter((t: { assetId?: string } | null) => used.includes(t?.assetId ?? '')) } : b));
    if (!ok(list.status)) throw new StepFailed('NEAR’s token list could not be read. No quote was asked.', nearWords(list.status, list.body));
    const bsc = checkBscTokenList(list.body);
    const problem = bsc.ok ? suiUsdcProblem(list.body) : bsc.reason;
    if (problem) throw new StepFailed(`${problem} No quote was asked.`);
    run.view.steps.S1.notes.push('Both asset ids are on NEAR’s live token list, and not marked deprecated.');
    await this.dry(run, 'S1', BigInt(run.view.amountIn));
    this.pass(run, 'S1', 'A quote returned.');
  }

  /** P2 and R4 pay the amount set at the start. R5 and BACK pay what is left, up to the cap. */
  private async beginPayout(run: Run, step: PayStep): Promise<void> {
    const balance = await this.balance(run, step);
    let amount = BigInt(run.view.amountOut);
    if (step === 'P2') {
      // With money there, this would be a real payment.
      if (balance > 0n) return this.note(run, `Not tried: the balance holds ${unitsText(balance.toString(), USDC.decimals)} USDC, so this would send real money. R4 does that.`);
    } else if (step === 'BACK') {
      if (balance < DUST) throw new Refused('The private balance reads about zero, so there is nothing to send back. Nothing was sent.', 'nothing_there');
      const s = run.view.steps.BACK;
      Object.assign(s, { status: 'not_run', nearError: null, nearStatus: null, seenAt: null, endedAt: null });
      amount = balance > CAPS.USDC ? CAPS.USDC : balance;
    } else if (step === 'R5') {
      if (balance < DUST) return this.pass(run, 'R5', 'The private balance already reads about zero. Nothing was sent.');
      amount = balance > CAPS.USDC ? CAPS.USDC : balance;
    } else if (balance < amount) {
      throw new StepFailed(`The private balance is ${unitsText(balance.toString(), USDC.decimals)} USDC, less than the ${unitsText(amount.toString(), USDC.decimals)} USDC to pay. Nothing moved.`);
    }
    await this.dry(run, step, amount);
    const toBnb = step === 'P2' || step === 'R4';
    const recipient = toBnb ? run.view.bnbAddress : run.view.suiAddress;
    this.askConfirm(run, { kind: 'quote', step, amount, confirm: { amount: amount.toString(), asset: USDC.assetId, recipient } }, {
      heading: 'Ask NEAR for a real quote and the message to sign. This click moves nothing. Your passkey is asked next.',
      amountText: `${unitsText(amount.toString(), USDC.decimals)} USDC`,
      assetLabel: 'USDC in your Confidential balance',
      recipientLabel: toBnb ? 'Your BNB Chain address, paid in USDT' : 'Your Sui address, paid in USDC',
      button: 'I confirm: get the real quote',
    });
  }

  // ─── Signing in, and the balance ───────────────────────────────────────

  private async prepareSignIn(run: Run, step: 'sign-in' | 'R3'): Promise<void> {
    const salt = await this.ask(run, step, 'contract salt (view call)', this.deps.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { jsonrpc: '2.0', id: 1, method: 'query', params: { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: 'current_salt', args_base64: Buffer.from('{}').toString('base64') } },
    });
    const raw = (salt.body as { result?: { result?: unknown } } | null)?.result?.result;
    let saltHex: unknown = null;
    try {
      saltHex = Array.isArray(raw) ? JSON.parse(Buffer.from(raw as number[]).toString('utf8')) : null;
    } catch {
      saltHex = null;
    }
    // The node is not NEAR Intents: its silence fails no step.
    if (typeof saltHex !== 'string' || !/^[0-9a-f]{8}$/.test(saltHex)) throw new Refused('The contract’s salt could not be read from the NEAR node, so there is nothing to sign yet. Try again in a moment.', 'no_salt', 502);
    const payload = ownershipPayload({ accountId: this.accountId, saltHex, now: this.deps.now(), random: this.deps.random(7) });
    this.askConfirm(run, { kind: 'sign-in', step, payload, confirm: NOTHING }, {
      heading: 'Sign in to NEAR with your passkey. It signs an empty message: no money moves and nothing is approved.',
      amountText: 'Nothing',
      assetLabel: 'None',
      recipientLabel: 'Nobody',
      button: 'I confirm: sign in with my passkey',
    });
  }

  private async openSession(run: Run, step: 'sign-in' | 'R3', body: Record<string, unknown>): Promise<void> {
    const p = this.take(run, 'sign-in', step, body.confirm);
    const signed = readPasskeyAssertion({ payload: p.payload, publicKey: this.passkey.publicKey, rpId: this.passkey.rpId, assertion: readAssertion(body.assertion) });
    this.clear(run);
    // The person's own proof. The partner key is not part of it.
    const answer = await this.ask(run, step, 'authenticate', `${this.base}/v0/auth/authenticate`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: { signedData: signed } });
    const t = (answer.body ?? {}) as { accessToken?: unknown; refreshToken?: unknown; expiresIn?: unknown };
    const given = [t.accessToken, t.refreshToken].filter((x): x is string => typeof x === 'string');
    this.secrets.push(...given);
    if (!ok(answer.status) || typeof t.accessToken !== 'string' || t.accessToken.length === 0 || t.accessToken.length > 8192) {
      const words = nearWords(answer.status, shownBody(answer.body));
      if (step === 'R3') throw new StepFailed('NEAR did not open a session for this passkey, so the balance was not read.', words);
      throw new Refused(`NEAR did not sign you in. It said: ${words}`, 'sign_in_failed', 502);
    }
    const lasts = typeof t.expiresIn === 'number' && t.expiresIn > 0 ? Math.min(t.expiresIn * 1000, SESSION_MAX_MS) : SESSION_MAX_MS;
    this.memory.sessions.set(this.key, { token: t.accessToken, until: this.deps.now().getTime() + lasts - SESSION_MARGIN_MS, issued: [...(this.memory.sessions.get(this.key)?.issued ?? []), ...given] });
  }

  /** The private USDC balance, in units. */
  private async balance(run: Run, step: StepId): Promise<bigint> {
    const session = this.needSession();
    const answer = await this.ask(run, step, 'account balances', `${this.base}/v0/account/balances`, { method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${session}` } });
    const list = (answer.body as { balances?: unknown } | null)?.balances;
    if (!ok(answer.status) || !Array.isArray(list)) throw new StepFailed('NEAR did not give the balances.', nearWords(answer.status, answer.body));
    let total = 0n;
    for (const b of list as Array<{ tokenId?: unknown; source?: unknown; available?: unknown } | null>) {
      if (b?.tokenId !== USDC.assetId || b.source !== 'private') continue;
      if (typeof b.available !== 'string' || !/^\d{1,40}$/.test(b.available)) throw new StepFailed('NEAR gave a balance that cannot be read as a number.', nearWords(answer.status, answer.body));
      total += BigInt(b.available);
    }
    run.view.privateBalance = total.toString();
    return total;
  }

  private async readBalance(run: Run, body: Record<string, unknown>): Promise<void> {
    await this.openSession(run, 'R3', body);
    const total = await this.balance(run, 'R3');
    const shown = `The private balance reads ${unitsText(total.toString(), USDC.decimals)} USDC`;
    const sent = run.delivered === null ? '' : `R2 delivered ${unitsText(run.delivered.toString(), USDC.decimals)} USDC.`;
    if (total === 0n || (run.delivered !== null && total * 100n < run.delivered * 99n)) throw new StepFailed(`${shown}, which is not what was sent in. ${sent}`.trim());
    this.pass(run, 'R3', `${shown}. ${sent}`.trim());
  }

  // ─── The real quote ────────────────────────────────────────────────────

  private async realQuote(run: Run, step: 'R2' | PayStep, confirm: unknown): Promise<void> {
    const p = this.take(run, 'quote', step, confirm);
    this.quoteHeaders();
    this.clear(run);
    const { status, body, sent, asked } = await this.quote(run, step, 'real quote', this.laneOf(run, step), p.amount, false);
    // Refused for the balance before anything was signed: P2 has not reached the signature.
    const early = (code: number, answer: unknown) => step === 'P2' && code >= 400 && code < 500 && aboutBalance(nearWords(code, answer));
    if (early(status, body)) return this.unclear(run, nearWords(status, body), 'NEAR looked at the balance before it gave a real quote, so nothing was signed and the signature was not tried.');
    const { signed } = this.readQuote(status, body, sent);
    if (!signed) throw new StepFailed('NEAR’s signature on the real quote could not be checked, so its deposit address is not shown or used. Nothing moved.');
    const q = (body as { quote: Record<string, unknown> }).quote;
    const address = q.depositAddress;
    const answered = new Date(typeof q.deadline === 'string' ? q.deadline : '');
    if (Number.isNaN(answered.getTime())) throw new StepFailed('The real quote has no deadline that can be read. Nothing moved.');
    if (q.depositMemo != null && q.depositMemo !== '') throw new StepFailed('NEAR asked for a memo, which this payment cannot carry. Nothing moved.');
    if (step === 'R2') {
      if (!isEvmAddress(address) || [run.view.bnbAddress, this.accountId].includes(address.toLowerCase())) throw new StepFailed('The deposit address is not a new address on BNB Chain, so it is not shown. Nothing moved.');
      run.depositAddress = address;
      run.view.deposit = { address, amountText: `${unitsText(p.amount.toString(), USDT.decimals)} USDT`, sendBefore: closesAt(asked, answered).toISOString() };
      run.view.steps.R2.status = 'waiting';
      run.view.steps.R2.notes.push('NEAR gave a deposit address. Send from your own BNB Chain wallet.');
      return;
    }
    if (!isIntentsAccount(address)) throw new StepFailed('The quote’s deposit account cannot be read. Nothing moved.');
    const written = await this.ask(run, step, 'generate-intent', `${this.base}/v0/generate-intent`, { method: 'POST', headers: this.partnerHeaders(true), body: { type: 'swap_transfer', standard: 'webauthn', signerId: this.accountId, depositAddress: address } });
    if (early(written.status, written.body)) return this.unclear(run, nearWords(written.status, written.body), 'NEAR looked at the balance before it wrote a message to sign, so the signature was not tried.');
    if (!ok(written.status)) throw new StepFailed('NEAR did not write a message for the passkey to sign. Nothing moved.', nearWords(written.status, written.body));
    const intent = (written.body as { intent?: { standard?: unknown; payload?: unknown } } | null)?.intent;
    const payload = intent?.standard === 'webauthn' ? intent.payload : null;
    if (!isConfidentialMovePayload(payload, { accountId: this.accountId, depositAccount: address, assetId: USDC.assetId, amount: p.amount, notAfter: answered, now: this.deps.now() })) {
      throw new StepFailed('The message NEAR wrote is not one transfer of this amount to the quote’s own account on intents.far, so it was not shown to the passkey. It is in the log. Nothing moved.');
    }
    run.depositAddress = address;
    this.askConfirm(run, { kind: 'sign', step, amount: p.amount, payload, confirm: p.confirm }, {
      heading: step === 'P2' ? 'Practice: sign a real payout while the balance is empty. NEAR should refuse it for the balance. If it ever ran, it would pay your own BNB Chain address.' : 'Sign with your passkey. This is the click that moves the money.',
      amountText: `${unitsText(p.amount.toString(), USDC.decimals)} USDC`,
      assetLabel: 'USDC in your Confidential balance',
      recipientLabel: step === 'P2' || step === 'R4' ? 'Your BNB Chain address, paid in USDT' : 'Your Sui address, paid in USDC',
      button: step === 'P2' ? 'I confirm: sign and submit the practice' : 'I confirm: sign and send',
    });
  }

  private async submit(run: Run, step: PayStep, body: Record<string, unknown>): Promise<void> {
    const p = this.take(run, 'sign', step, body.confirm);
    const signed = readPasskeyAssertion({ payload: p.payload, publicKey: this.passkey.publicKey, rpId: this.passkey.rpId, assertion: readAssertion(body.assertion) });
    // Taken before it is sent: a signed message goes out once, whatever the answer.
    this.clear(run);
    const s = run.view.steps[step];
    if (step !== 'P2') s.status = 'waiting';
    const answer = await this.ask(run, step, 'submit-intent', `${this.base}/v0/submit-intent`, { method: 'POST', headers: this.partnerHeaders(true), body: { type: 'swap_transfer', signedData: signed } });
    if (step === 'P2') return this.practice(run, answer);
    if (answer.status >= 400 && answer.status < 500) throw new StepFailed('NEAR did not take the signed message.', nearWords(answer.status, answer.body));
    if (ok(answer.status)) s.notes.push('NEAR took the signed message. Waiting for it to finish.');
    // No clear answer: it may have been taken. Its status decides, and it is not sent again.
    else s.notes.push(`NEAR gave no clear answer to the signed message (${scrub(nearWords(answer.status, answer.body), this.secrets)}). It may still have been taken, so it is not sent again. Check the status.`);
  }

  // ─── The practice payout ───────────────────────────────────────────────

  /** P2's answer. Only NEAR's words are read; the person sees them exactly as they came. */
  private practice(run: Run, answer: { status: number; body: unknown }): void {
    run.depositAddress = null;
    const words = nearWords(answer.status, answer.body);
    if (ok(answer.status) && typeof (answer.body as { intentHash?: unknown } | null)?.intentHash === 'string') {
      run.view.practice = 'accepted';
      return this.pass(run, 'P2', 'NEAR took the signed message, so it takes a passkey signature. There was no money to move. If NEAR runs it later, after R2, it pays the same amount to your own BNB Chain address, and R4 will show a smaller balance.');
    }
    const outcome = answer.status >= 400 && answer.status < 500 && ![401, 403, 429].includes(answer.status) ? practiceOutcome(words) : 'unclear';
    if (outcome === 'unclear') return this.unclear(run, words, 'NEAR\u2019s answer does not clearly say balance or signature.');
    run.view.practice = outcome;
    if (outcome === 'signature') throw new StepFailed('NEAR refused the signature. Do not send money in: R4, R5 and BACK need the same kind of signature.', words);
    run.view.steps.P2.nearError = scrub(words, this.secrets);
    this.pass(run, 'P2', 'NEAR refused for the balance, not for the signature. That is what was hoped for. Only R4 proves the signature is taken.');
  }

  private unclear(run: Run, words: string, why: string): void {
    run.depositAddress = null;
    run.view.practice = 'unclear';
    run.view.steps.P2.nearError = scrub(words, this.secrets);
    run.view.steps.P2.notes.push(why);
    this.askConfirm(run, { kind: 'accept', step: 'P2', confirm: NOTHING }, {
      heading: 'P2 gave no clear answer. Read NEAR\u2019s exact words below. If NEAR does not take this signature, money sent in at R2 cannot be moved out from this page, by BACK either.',
      amountText: 'Nothing',
      assetLabel: 'None',
      recipientLabel: 'Nobody',
      button: 'I have read it: go on to R2 without an answer',
    });
  }

  private goOn(run: Run, confirm: unknown): void {
    this.take(run, 'accept', 'P2', confirm);
    this.note(run, 'Gone past by hand, without a clear answer.');
  }

  private note(run: Run, text: string): void {
    this.pass(run, 'P2', text);
    run.view.steps.P2.status = 'noted';
  }

  // ─── Status ────────────────────────────────────────────────────────────

  /**
   * With the person's session when there is one. The quote was asked with it,
   * and with the partner key alone NEAR answered "not found" for a deposit it
   * had already collected (23 Dec 2026).
   */
  private async lookUp(run: Run, step: StepId, address: string): Promise<{ status: number; body: unknown }> {
    const session = this.session();
    const headers = { ...this.partnerHeaders(false), ...(session ? { Authorization: `Bearer ${session}` } : {}) };
    const answer = await this.ask(run, step, 'status', `${this.base}/v0/status?depositAddress=${encodeURIComponent(address)}`, { method: 'GET', headers });
    if (hidden(answer.status) && !session) throw new Refused('NEAR does not show this payment without your sign-in. Sign in to NEAR again and it is looked up again. Do not send anything twice.', 'sign_in_first');
    return answer;
  }

  /** Repeated looks with the same answers keep only the last one, so the log stays readable. */
  private tidy(run: Run, added: number): void {
    const { log } = run.view;
    const said = (e: Exchange) => {
      if (!('status' in e.response)) return `${e.step} ${e.label} none`;
      const { status, body } = e.response;
      return `${e.step} ${e.label} ${status} ${e.label === 'status' ? String((body as { status?: unknown } | null)?.status) : JSON.stringify(body)}`;
    };
    if (added === 0 || log.length < added * 2) return;
    const now = log.slice(-added).map(said);
    if (log.slice(-added * 2, -added).every((e, i) => said(e) === now[i])) log.splice(-added * 2, added);
  }

  /**
   * Signed in, and NEAR still does not show the payment. That is said on the
   * page. For R2 the private balance can answer instead: more there than at
   * the last look means the money arrived.
   */
  private async unseen(run: Run, step: 'R2' | Exclude<PayStep, 'P2'>, status: number): Promise<void> {
    const s = run.view.steps[step];
    s.nearStatus = `HTTP ${status}`;
    if (step !== 'R2' || run.view.privateBalance === null) return;
    const before = BigInt(run.view.privateBalance);
    let now: bigint;
    try {
      now = await this.balance(run, 'R2');
    } catch (error) {
      // A balance that cannot be read says nothing about the deposit.
      if (error instanceof StepFailed) return;
      throw error;
    }
    if (now <= before) return;
    const text = (n: bigint) => unitsText(n.toString(), USDC.decimals);
    this.pass(run, 'R2', `NEAR\u2019s status does not show this deposit, but the private balance went from ${text(before)} to ${text(now)} USDC, so the money arrived.`);
    s.status = 'noted';
  }

  private async status(run: Run, step: 'R2' | Exclude<PayStep, 'P2'>): Promise<void> {
    if (run.view.steps[step].status !== 'waiting' || !run.depositAddress) throw new Refused(`${step} is not waiting for anything.`, 'not_waiting');
    const logged = run.view.log.length;
    try {
      const { status, body } = await this.lookUp(run, step, run.depositAddress);
      await (hidden(status) ? this.unseen(run, step, status) : this.settle(run, step, status, body));
    } catch (error) {
      if (!(error instanceof StepFailed)) throw error;
      this.fail(run, step, error);
    } finally {
      this.tidy(run, run.view.log.length - logged);
    }
  }

  /** Move a waiting step on from what NEAR says. Silence changes nothing. */
  private async settle(run: Run, step: 'R2' | Exclude<PayStep, 'P2'>, status: number, body: unknown): Promise<void> {
    const s = run.view.steps[step];
    const b = (ok(status) ? body : null) as { status?: unknown; swapDetails?: unknown } | null;
    if (typeof b?.status !== 'string') return;
    const said = b.status.slice(0, 40);
    if (s.nearStatus !== said && said === 'INCOMPLETE_DEPOSIT') s.notes.push('NEAR says less arrived than the quote asked for. It refunds after the deadline unless the rest arrives.');
    s.nearStatus = said;
    if (said !== 'PENDING_DEPOSIT') s.seenAt ??= this.at();
    const d = (b.swapDetails && typeof b.swapDetails === 'object' ? b.swapDetails : {}) as Record<string, unknown>;
    if (said === 'REFUNDED' || said === 'FAILED') {
      const part = (label: string, v: unknown) => (typeof v === 'string' && v ? `, ${label} ${v.slice(0, 200)}` : '');
      const why = said === 'FAILED' ? 'NEAR says this swap failed.' : `NEAR sent the money back to ${step === 'R2' ? 'your BNB Chain address' : 'your Confidential balance'}.`;
      throw new StepFailed(why, `Status ${said}${part('reason', d.refundReason)}${part('refunded', d.refundedAmountFormatted)}`);
    }
    if (said !== 'SUCCESS') return;
    const hashes = (v: unknown): string[] => (Array.isArray(v) ? v : []).map((x: { hash?: unknown } | null) => x?.hash).filter((h): h is string => typeof h === 'string' && /^[0-9A-Za-z]{20,100}$/.test(h));
    const delivered = typeof d.amountOut === 'string' && /^\d{1,40}$/.test(d.amountOut) ? BigInt(d.amountOut) : null;
    const bnb = (what: string, list: string[]) => list.filter((h) => /^0x[0-9a-fA-F]{64}$/.test(h)).map((hash) => ({ chain: 'BNB Chain' as const, what, hash, url: `https://bscscan.com/tx/${hash}` }));
    if (step === 'R2') {
      s.txs = bnb('your deposit', hashes(d.originChainTxHashes));
      run.delivered = delivered;
      return this.pass(run, 'R2', delivered === null ? 'SUCCESS.' : `SUCCESS. NEAR delivered ${unitsText(delivered.toString(), USDC.decimals)} USDC to the Confidential balance.`);
    }
    const out = hashes(d.destinationChainTxHashes);
    s.txs = step === 'R4' ? bnb('delivery to you', out) : out.map((hash) => ({ chain: 'Sui' as const, what: 'delivery to you', hash, url: suiScanTxUrlOn('mainnet', hash) }));
    // SUCCESS can come before the transaction is named. The step passes only with one.
    if (s.txs.length === 0) return;
    if (step === 'R4') return this.pass(run, 'R4', `SUCCESS${delivered === null ? '' : `, ${unitsText(delivered.toString(), USDT.decimals)} USDT`}. Check it on the explorer: your address, token contract ${USDT.contract}, and the amount.`);
    if (!this.session()) throw new Refused('The money arrived. Sign in to NEAR again so the balance can be read once more, then check the status.', 'sign_in_first');
    const left = await this.balance(run, step);
    const note = `SUCCESS${delivered === null ? '' : `, ${unitsText(delivered.toString(), USDC.decimals)} USDC`}. The private balance now reads ${unitsText(left.toString(), USDC.decimals)} USDC.`;
    // The money has left: the steps after this point have nothing to run on.
    if (step === 'BACK') run.view.stoppedAt ??= 'BACK';
    if (left < DUST) return this.pass(run, step, note);
    s.notes.push(`${note} That is not about zero yet. Run ${step} again for the rest.`);
    s.status = 'not_run';
    run.depositAddress = null;
  }

  /** R2 from an address already paid in a run this server has forgotten. It must be a swap into this very account. */
  private async resume(run: Run, address: unknown): Promise<void> {
    if (!isEvmAddress(address)) throw new Refused('Enter the deposit address you already sent to.', 'bad_address', 400);
    const { status, body } = await this.lookUp(run, 'R2', address);
    const asked = (ok(status) ? body as { quoteResponse?: { quoteRequest?: Record<string, unknown> } } | null : null)?.quoteResponse?.quoteRequest;
    if (!asked) throw new Refused(`NEAR has no swap to read at that address. It said: ${nearWords(status, body)}`, 'not_found', 404);
    if (asked.recipient !== this.accountId || asked.recipientType !== 'CONFIDENTIAL_INTENTS' || asked.originAsset !== USDT.assetId || asked.destinationAsset !== USDC.assetId) throw new Refused('That deposit address is not for this passkey account’s Confidential balance.', 'other_account');
    this.clear(run);
    run.depositAddress = address;
    run.view.steps.R2.status = 'waiting';
    run.view.steps.R2.notes.push('Picked up from a deposit address used before. No new quote was asked.');
    await this.settle(run, 'R2', status, body);
  }

  // ─── U4 ────────────────────────────────────────────────────────────────

  /** Dry quotes going down on both lanes, each lane stopping at its first refusal. Moves nothing, and passes or fails no step. */
  private async minimum(run: Run): Promise<void> {
    if (run.view.steps.S2.status !== 'passed') throw new Refused('Run S1 and S2 first.', 'out_of_order');
    const found: Minimum[] = [];
    for (const [lane, step, coin] of [['BNB Chain USDT into Confidential', 'S1', USDT], ['Confidential USDC to BNB Chain USDT', 'S2', USDC]] as const) {
      const m: Minimum = { lane, lowestAccepted: null, firstRefused: null, nearError: null };
      for (const text of MINIMUM_TRIES) {
        const { status, body } = await this.quote(run, 'U4', `dry quote ${text} ${coin.symbol}`, this.laneOf(run, step), toUnits(text, coin.decimals), true);
        // Only a 400 is an answer about the amount.
        if (status === 400) {
          m.firstRefused = `${text} ${coin.symbol}`;
          m.nearError = scrub(nearWords(status, body), this.secrets);
          break;
        }
        if (!ok(status)) throw new Refused(`The minimum could not be worked out. NEAR said: ${nearWords(status, body)}`, 'minimum_unread', 502);
        m.lowestAccepted = `${text} ${coin.symbol}`;
      }
      found.push(m);
    }
    run.view.minimums = found;
  }
}
