/**
 * Google and Microsoft sign-in: what both the browser and the server know.
 *
 * Safe to import from a client component: no secrets, no node:crypto. The
 * checks that decide whether a token is believed are server-side, in
 * lib/auth/zklogin.ts and lib/auth/provider-sign-in.ts.
 */

export type SignInProvider = 'google' | 'microsoft';

export const SIGN_IN_PROVIDERS: readonly SignInProvider[] = ['google', 'microsoft'];

export const PROVIDER_NAME: Record<SignInProvider, string> = { google: 'Google', microsoft: 'Microsoft' };

/** Who each button is for, as shown under it. */
export const PROVIDER_FOR: Record<SignInProvider, string> = {
  google: 'Gmail, or a company email on Google Workspace',
  microsoft: 'Outlook, Hotmail, or a company email on Microsoft 365',
};

export function isSignInProvider(value: unknown): value is SignInProvider {
  return value === 'google' || value === 'microsoft';
}

/** Where both providers send the person back. Registered in both consoles. */
export const SIGN_IN_RETURN_PATH = '/login/zklogin/callback';

/** One provider the server says can complete, as GET /api/auth/zklogin/params lists it. */
export type OfferedProvider = {
  provider: SignInProvider;
  /** Public by design: it is in the address every person's browser opens. */
  clientId: string;
  /** Bound into the nonce. 0 for Microsoft, which has no Sui side. */
  maxEpoch: number;
};

/** What this tab keeps while the person is away at the provider. */
export type PendingSignIn = {
  provider: SignInProvider;
  maxEpoch: number;
  randomness: string;
  ephemeralPublicKey: string;
  /** True only from the sign-up page, where the terms line is shown. */
  accepted: boolean;
  /** True only from "Connect" on the Security page: the person is signed in and adds a second way to sign in. */
  connect?: boolean;
};

const AUTHORIZE: Record<SignInProvider, string> = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  // `common`: any company's Microsoft 365, and personal Microsoft accounts.
  microsoft: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
};

/**
 * The address the button opens. The token comes back in the URL fragment for
 * both, so it never reaches a server log or a Referer header.
 */
export function providerSignInUrl(input: {
  provider: SignInProvider;
  clientId: string;
  origin: string;
  nonce: string;
}): string {
  const url = new URL(AUTHORIZE[input.provider]);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', `${input.origin}${SIGN_IN_RETURN_PATH}`);
  url.searchParams.set('response_type', 'id_token');
  url.searchParams.set('scope', 'openid email');
  url.searchParams.set('nonce', input.nonce);
  // Someone with two accounts picks one, rather than getting the last one used.
  url.searchParams.set('prompt', 'select_account');
  if (input.provider === 'microsoft') url.searchParams.set('response_mode', 'fragment');
  return url.toString();
}

/** outlook.com, hotmail.co.uk, live.nl and the rest of Microsoft's own mail domains. */
const MICROSOFT_MAIL = /^(?:outlook|hotmail|live|msn|windowslive|passport)\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;

export function isMicrosoftMailDomain(domain: string): boolean {
  return MICROSOFT_MAIL.test(domain.trim().toLowerCase());
}

export function isGoogleMailDomain(domain: string): boolean {
  return /^(?:gmail|googlemail)\.com$/.test(domain.trim().toLowerCase());
}
