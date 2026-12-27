/**
 * Transak as a funding partner (lib/funding/providers.ts): a business buys
 * USDC on Sui with a card, bank transfer or local method inside Transak's own
 * widget, and Transak delivers it straight to the business wallet.
 *
 * Unlike the other partners there is no Splash sandbox: Transak runs a real
 * staging environment, and outside production this adapter talks to it.
 *
 * Demo only (Sky, 22 Dec 2026): Transak asks USD 5,000 for a production
 * integration, so a production server never uses Transak. In production the
 * adapter refuses at creation, so Add funds lists Transak as unavailable
 * however the flag is set. Without credentials every call refuses too.
 *
 *   quote        Transak's public price API. Indicative: Transak refreshes it
 *                every minute and the widget shows the price the business pays.
 *   createOrder  Transak's Create Widget URL, from the server only. The widget
 *                is locked to USDC on Sui and to the business wallet (address
 *                form disabled); the funding intent id is the partner order id.
 *                The URL is single use and lapses after five minutes.
 *   webhook      Transak posts `{ "data": "<JWT>" }`, signed HS256 with the
 *                partner access token. Nothing is read before the signature is
 *                checked. Only USDC on Sui for a Splash intent is accepted.
 *
 * A webhook never makes money appear: a COMPLETED order names its Sui
 * transaction, and wallet-funding.ts records the deposit only from the chain,
 * only when that transaction was sent from one of Transak's own Sui addresses
 * (FUNDING_PROVIDER_TRANSAK_SUI_SENDERS).
 *
 * Transak staging delivers no tokens on Sui (its test tokens exist only on
 * EVM test networks), so on staging an order reaches COMPLETED but nothing
 * arrives, and the top-up stays pending.
 *
 * If production is ever switched on: Transak's docs do not publish its
 * production URLs, so endpoints() will need TRANSAK_API_BASE_URL and
 * TRANSAK_GATEWAY_BASE_URL, and the guard in transakAdapter must go.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import { isProductionRuntime } from '../server/runtime-mode.ts';
import {
  FundingProviderUnavailable,
  WebhookRejected,
  type FundingMethod,
  type FundingProviderAdapter,
  type ProviderEvent,
  type ProviderQuote,
} from './providers.ts';

const STAGING = {
  api: 'https://api-stg.transak.com',
  gateway: 'https://api-gateway-stg.transak.com',
  widgetOrigin: 'https://global-stg.transak.com',
};
const PRODUCTION_WIDGET_ORIGIN = 'https://global.transak.com';

/** Transak refreshes a price every minute. */
const QUOTE_TTL_MS = 60 * 1000;
/** Refresh the partner access token (valid seven days) a day before it lapses. */
const TOKEN_REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const INTENT_ID = /^fi_[0-9a-f-]{36}$/;
const PLAUSIBLE_IP = /^[0-9a-fA-F:.]{3,45}$/;

type Endpoints = { api: string; gateway: string; widgetOrigin: string; environment: 'STAGING' | 'PRODUCTION' };

type Fetch = typeof fetch;

export type TransakOptions = { fetch?: Fetch };

/** The access token each API key last got, plus the one before (webhooks signed just before a refresh). */
const tokens = new Map<string, { token: string; expiresAt: number; previous: string | null }>();

/** Test hook: forget cached access tokens. */
export function resetTransakTokens(): void {
  tokens.clear();
}

function trimmed(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] ?? '').trim();
}

function endpoints(env: NodeJS.ProcessEnv): Endpoints {
  if (!isProductionRuntime(env)) return { ...STAGING, environment: 'STAGING' };
  const api = trimmed(env, 'TRANSAK_API_BASE_URL').replace(/\/+$/, '');
  const gateway = trimmed(env, 'TRANSAK_GATEWAY_BASE_URL').replace(/\/+$/, '');
  if (!api.startsWith('https://') || !gateway.startsWith('https://')) {
    throw new FundingProviderUnavailable('Transak production URLs are not set on this server (TRANSAK_API_BASE_URL, TRANSAK_GATEWAY_BASE_URL). Nothing was created.', 'provider_not_configured');
  }
  return { api, gateway, widgetOrigin: PRODUCTION_WIDGET_ORIGIN, environment: 'PRODUCTION' };
}

function credentials(env: NodeJS.ProcessEnv): { apiKey: string; apiSecret: string } {
  const apiKey = trimmed(env, 'TRANSAK_API_KEY');
  const apiSecret = trimmed(env, 'TRANSAK_API_SECRET');
  const missing = [!apiKey && 'TRANSAK_API_KEY', !apiSecret && 'TRANSAK_API_SECRET'].filter(Boolean);
  if (missing.length > 0) {
    throw new FundingProviderUnavailable(`Transak is not set up on this server (${missing.join(', ')} not set). Nothing was created.`, 'provider_not_configured');
  }
  return { apiKey, apiSecret };
}

async function call(f: Fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await f(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw new Error('Transak did not answer.');
  }
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // Not JSON: reported by status below.
  }
  if (!response.ok) {
    const err = body.error as Record<string, unknown> | undefined;
    const message = typeof err?.message === 'string' ? err.message : typeof body.message === 'string' ? body.message : `HTTP ${response.status}`;
    throw new Error(`Transak refused the request: ${message.slice(0, 200)}`);
  }
  return body;
}

async function accessToken(env: NodeJS.ProcessEnv, f: Fetch, now: Date): Promise<string> {
  const { apiKey, apiSecret } = credentials(env);
  const cached = tokens.get(apiKey);
  if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now.getTime()) return cached.token;
  const { api } = endpoints(env);
  const body = await call(f, `${api}/partners/api/v2/refresh-token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'api-secret': apiSecret, 'x-api-key': apiKey },
    body: JSON.stringify({ apiKey }),
  });
  const data = (body.data ?? {}) as Record<string, unknown>;
  const token = typeof data.accessToken === 'string' ? data.accessToken : '';
  const expiresAtSeconds = Number(data.expiresAt);
  if (!token) throw new Error('Transak returned no access token.');
  const expiresAt = Number.isFinite(expiresAtSeconds) && expiresAtSeconds > 0 ? expiresAtSeconds * 1000 : now.getTime() + 7 * 24 * 60 * 60 * 1000;
  tokens.set(apiKey, { token, expiresAt, previous: cached && cached.token !== token ? cached.token : cached?.previous ?? null });
  return token;
}

/** A decimal amount as minor units (6 decimals for USDC), never via binary floating point arithmetic. */
export function decimalToMinor(value: unknown, decimals: number): bigint | null {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(decimals) : '') : typeof value === 'string' ? value.trim() : '';
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const frac = (match[2] ?? '').slice(0, decimals).padEnd(decimals, '0');
  return BigInt(match[1]) * 10n ** BigInt(decimals) + BigInt(frac || '0');
}

function minorToDecimal(minor: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  return `${minor / base}.${(minor % base).toString().padStart(decimals, '0')}`;
}

function referrerDomain(env: NodeJS.ProcessEnv): { domain: string; appUrl: string } {
  const appUrl = trimmed(env, 'NEXT_PUBLIC_APP_URL') || 'http://localhost:3000';
  try {
    return { domain: new URL(appUrl).host, appUrl: appUrl.replace(/\/+$/, '') };
  } catch {
    return { domain: 'localhost:3000', appUrl: 'http://localhost:3000' };
  }
}

/** The order reference Splash stores for a Transak top-up: Transak's own order id is not known until the widget makes it. */
export function transakProviderRef(intentId: string): string {
  return `tk_${intentId}`;
}

// ─── JWT (HS256) ────────────────────────────────────────────────────────────

function verifyJwt(jwt: string, secrets: string[], now: Date): Record<string, unknown> {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new WebhookRejected('The webhook is not a signed token.', 'bad_body');
  const [h, p, s] = parts;
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new WebhookRejected('The webhook token header is unreadable.', 'bad_body');
  }
  if (header.alg !== 'HS256') throw new WebhookRejected('The webhook token is not HS256.');
  const given = Buffer.from(s, 'base64url');
  const matched = secrets.some((secret) => {
    const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matched) throw new WebhookRejected('The webhook signature does not match.');
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new WebhookRejected('The webhook token body is unreadable.', 'bad_body');
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 < now.getTime()) throw new WebhookRejected('The webhook token has expired.', 'stale');
  return payload;
}

const FAILED = new Set(['FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED']);

export function transakAdapter(env: NodeJS.ProcessEnv, options: TransakOptions = {}): FundingProviderAdapter {
  if (isProductionRuntime(env)) {
    throw new FundingProviderUnavailable('Transak is used for demos only and is not connected on live servers. Nothing was created.', 'provider_not_connected');
  }
  const f: Fetch = options.fetch ?? fetch;
  // Transak staging: test payments, so everything it returns is marked as a test.
  const test = endpoints(env).environment === 'STAGING';
  const methods: readonly FundingMethod[] = ['card', 'bank'];
  const assertMethod = (method: FundingMethod) => {
    if (!methods.includes(method)) throw new FundingProviderUnavailable(`Transak does not take ${method} payments.`, 'method_not_offered');
  };
  return {
    id: 'transak',
    partner: 'transak',
    methods,
    mode: 'live',
    connected: true,
    async quote({ method, deliverMinor, now }): Promise<ProviderQuote> {
      assertMethod(method);
      const { apiKey } = credentials(env);
      const { api } = endpoints(env);
      const query = new URLSearchParams({
        partnerApiKey: apiKey,
        fiatCurrency: 'USD',
        cryptoCurrency: 'USDC',
        network: 'sui',
        isBuyOrSell: 'BUY',
        cryptoAmount: minorToDecimal(deliverMinor, 6),
      });
      const body = await call(f, `${api}/api/v1/pricing/public/quotes?${query}`, { headers: { accept: 'application/json', 'x-api-key': apiKey } });
      const r = (body.response ?? body.data ?? {}) as Record<string, unknown>;
      const delivered = decimalToMinor(r.cryptoAmount, 6);
      const fiatCents = decimalToMinor(r.fiatAmount, 2);
      const feeMinor = decimalToMinor(r.totalFee, 6) ?? 0n;
      if (delivered === null || fiatCents === null) throw new Error('Transak returned a price without amounts.');
      return {
        provider: 'transak',
        method,
        deliverMinor: delivered,
        payUsdCents: fiatCents,
        lines: feeMinor > 0n ? [{ payee: 'provider', label: 'Partner fee (estimate, the final price is shown before you pay)', amountMinor: feeMinor }] : [],
        quoteRef: typeof r.quoteId === 'string' ? r.quoteId : '',
        expiresAt: new Date(now.getTime() + QUOTE_TTL_MS),
        sandbox: test,
      };
    },
    async createOrder({ intentId, method, deliverMinor, walletAddress, now, userIp }) {
      assertMethod(method);
      if (!INTENT_ID.test(intentId)) throw new Error('Not a funding intent id.');
      const { apiKey } = credentials(env);
      const { gateway, widgetOrigin } = endpoints(env);
      const token = await accessToken(env, f, now);
      const { domain, appUrl } = referrerDomain(env);
      const widgetParams: Record<string, unknown> = {
        apiKey,
        referrerDomain: domain,
        productsAvailed: 'BUY',
        network: 'sui',
        cryptoCurrencyCode: 'USDC',
        // The amount the business was quoted, so the window opens on it rather than on Transak's default.
        // For a purchase Transak takes defaultCryptoAmount (cryptoAmount is for selling only), and the
        // person may still change it there: Splash credits what arrives, read from the chain, not this figure.
        defaultCryptoAmount: Number(minorToDecimal(deliverMinor, 6)),
        walletAddress,
        disableWalletAddressForm: true,
        partnerOrderId: intentId,
      };
      // Transak takes only https redirects.
      if (appUrl.startsWith('https://')) widgetParams.redirectURL = `${appUrl}/dashboard/wallet?topup=${intentId}`;
      const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json', 'access-token': token, 'x-api-key': apiKey };
      if (userIp && PLAUSIBLE_IP.test(userIp)) headers['x-user-ip'] = userIp;
      const body = await call(f, `${gateway}/api/v2/auth/session`, { method: 'POST', headers, body: JSON.stringify({ widgetParams }) });
      const url = String(((body.data ?? {}) as Record<string, unknown>).widgetUrl ?? '');
      let origin = '';
      try {
        origin = new URL(url).origin;
      } catch {
        // Checked below.
      }
      if (origin !== widgetOrigin) throw new Error('Transak returned a widget link for an unexpected site.');
      return { providerRef: transakProviderRef(intentId), next: { kind: 'redirect', url }, sandbox: test };
    },
    async verifyWebhook({ rawBody, now }): Promise<ProviderEvent> {
      let envelope: Record<string, unknown>;
      try {
        envelope = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        throw new WebhookRejected('The webhook body is not JSON.', 'bad_body');
      }
      if (typeof envelope.data !== 'string') throw new WebhookRejected('The webhook carries no signed token.', 'bad_body');
      const { apiKey } = credentials(env);
      await accessToken(env, f, now);
      const cached = tokens.get(apiKey);
      const secrets = [cached?.token, cached?.previous].filter((t): t is string => Boolean(t));
      const payload = verifyJwt(envelope.data, secrets, now);
      const w = (payload.webhookData ?? payload) as Record<string, unknown>;
      const str = (k: string) => (typeof w[k] === 'string' ? (w[k] as string) : '');
      const orderId = str('id');
      const status = str('status').toUpperCase();
      const intentId = str('partnerOrderId');
      if (!/^[A-Za-z0-9_.:-]{4,100}$/.test(orderId) || !/^[A-Z_]{3,60}$/.test(status)) throw new WebhookRejected('The webhook is missing its order id or status.', 'bad_body');
      if (!INTENT_ID.test(intentId)) throw new WebhookRejected('The webhook is not for a Splashz top-up.', 'bad_body');
      if (str('network').toLowerCase() !== 'sui' || str('cryptoCurrency').toUpperCase() !== 'USDC') {
        throw new WebhookRejected('The order is not USDC on Sui.', 'wrong_asset');
      }
      const delivered = status === 'COMPLETED';
      const digest = str('transactionHash');
      const occurredAt = new Date(str('completedAt') || str('updatedAt') || String(payload.createdAt ?? ''));
      return {
        eventId: `${orderId}:${status}`,
        providerRef: transakProviderRef(intentId),
        intentId,
        status: delivered ? 'delivered' : FAILED.has(status) ? 'failed' : 'pending',
        ...(delivered && digest ? { suiDigest: digest } : {}),
        occurredAt: Number.isNaN(occurredAt.getTime()) ? now : occurredAt,
      };
    },
  };
}
