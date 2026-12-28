import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test, { after as afterAll, before, beforeEach } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { generateNonce, generateRandomness } from '@mysten/sui/zklogin';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '../lib/db/schema.ts';
import { decodeBase32, hotp } from '../lib/auth/totp.ts';

/**
 * Continue with Google and Continue with Microsoft, through the real route, on
 * PGlite with the repository's migrations and tokens signed by a key this file
 * makes. The only stand-in is `cookies()`, which exists only inside a Next
 * request.
 *
 * Accounts are keyed by email, so every test here is one question: can a real
 * token, for our own app, open an account its holder does not own?
 */

const GOOGLE_ID = '123-test.apps.googleusercontent.com';
const MICROSOFT_ID = '11111111-2222-3333-4444-555555555555';
const PERSONAL = '9188040d-6c67-4c5b-b112-36a304b66dad';
const TENANT = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
const OTHER_TENANT = 'cccccccc-1111-2222-3333-dddddddddddd';
const issuer = (tid) => `https://login.microsoftonline.com/${tid}/v2.0`;

const ON = {
  DATABASE_URL: 'postgres://pglite.invalid/provider-sign-in',
  CUSTOMER_SESSION_SECRET: 'provider-sign-in-session-secret-0123456789abcdef0123456789',
  FEATURE_ZKLOGIN: 'true',
  ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE_ID,
  ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT_ID,
  ZKLOGIN_USER_SALT: '129390038577185583942388216820280642146',
  // Nothing listens here, so the epoch read fails at once instead of going out.
  SUI_RPC_URL: 'http://127.0.0.1:9',
};
Object.assign(process.env, ON);
for (const key of ['TRUSTED_PROXY_HOPS', 'CLIENT_IP_HEADER', 'CUSTOMER_SELF_SIGNUP_ENABLED', 'ALLOWED_ORIGINS', 'CUSTOMER_ORGANIZATION']) delete process.env[key];

// `cookies` is what was set since the test last looked; `jar` is what the browser holds.
const scope = { cookies: [], jar: new Map() };
globalThis.__providerSignInScope = scope;
const NEXT_HEADERS = `data:text/javascript,${encodeURIComponent(`
  export async function cookies() {
    const { cookies, jar } = globalThis.__providerSignInScope;
    return { get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined), getAll: () => [], has: (name) => jar.has(name), delete: (name) => { jar.delete(name); },
      set: (name, value) => { cookies.push(name); if (value) jar.set(name, value); else jar.delete(name); } };
  }
  export async function headers() { return new Headers(); }
`)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') return { url: NEXT_HEADERS, shortCircuit: true };
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    return nextResolve(specifier, context);
  },
});

const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = (extra = {}) => ({ ...signer.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig', ...extra });

let client; let db; let POST; let codeStep; let zk; let accounts;

before(async () => {
  client = new PGlite();
  const files = (await readdir(new URL('../drizzle', import.meta.url))).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    for (const statement of (await readFile(new URL(`../drizzle/${file}`, import.meta.url), 'utf8')).split('--> statement-breakpoint')) {
      if (statement.trim()) await client.exec(statement.trim());
    }
  }
  db = drizzle(client, { schema });
  globalThis.splashDb = { pool: { end: async () => {} }, db };
  zk = await import('../lib/auth/zklogin.ts');
  accounts = await import('../lib/auth/accounts.ts');
  ({ POST } = await import('../app/api/auth/zklogin/route.ts'));
  ({ POST: codeStep } = await import('../app/api/auth/code/route.ts'));
});

afterAll(async () => {
  delete globalThis.splashDb;
  await client?.close();
});

beforeEach(async () => {
  Object.assign(process.env, ON);
  await client.exec('DELETE FROM rate_limit_hits; DELETE FROM passkey_credentials; DELETE FROM wallet_identities; DELETE FROM users; DELETE FROM organizations;');
  scope.cookies.length = 0;
  scope.jar.clear();
  zk.clearJwksCacheForTesting();
  zk.primeJwksCacheForTesting('google', [jwk()]);
  zk.primeJwksCacheForTesting('microsoft', [jwk({ issuer: 'https://login.microsoftonline.com/{tenantid}/v2.0' })]);
});

function sign(payload) {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = createSign('RSA-SHA256');
  s.update(`${head}.${body}`);
  return `${head}.${body}.${s.sign(signer.privateKey).toString('base64url')}`;
}

/** What the browser tab keeps, and the nonce it puts in the address. */
function tab(maxEpoch = 0) {
  const key = Ed25519Keypair.generate().getPublicKey();
  const randomness = generateRandomness();
  return { material: { ephemeralPublicKey: key.toBase64(), maxEpoch, randomness }, nonce: generateNonce(key, maxEpoch, randomness) };
}

const seconds = () => Math.floor(Date.now() / 1000);
const google = (over = {}) => ({
  iss: 'https://accounts.google.com', aud: GOOGLE_ID, sub: 'g-1', email: 'mei@gmail.com', email_verified: true,
  iat: seconds() - 5, exp: seconds() + 3600, ...over,
});
const microsoft = (over = {}) => ({
  iss: issuer(over.tid ?? TENANT), aud: MICROSOFT_ID, sub: 'm-1', tid: TENANT, email: 'cfo@acme.example', xms_edov: true,
  iat: seconds() - 5, exp: seconds() + 3600, ...over,
});

/**
 * The step after Google or Microsoft (lib/server/sign-in-codes.ts). Whoever opens a business is its owner, and an owner has
 * no session without codes: the first time they set them up, and on a device they do not trust they give one.
 */
const recovery = new Map();
async function answer(body) {
  const response = await codeStep(new Request('https://splash.test/api/auth/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${(network += 1) % 250}` }, body: JSON.stringify(body) }));
  const out = await response.json();
  assert.equal(response.status, 200, JSON.stringify(out));
  return out;
}
async function codes(first) {
  if (!first.next) return first;
  assert.equal(first.session, undefined, 'no session before the code');
  const [{ user_id: id }] = await rows('SELECT user_id FROM sign_in_waiting WHERE closed_at IS NULL ORDER BY created_at DESC LIMIT 1');
  if (first.next === 'code') return { ...first, ...(await answer({ code: recovery.get(id).pop(), trust: true })) };
  assert.equal(first.next, 'set_codes');
  const { secret } = await answer({ setUp: 'start' });
  const done = await answer({ setUp: 'confirm', code: hotp(decodeBase32(secret.replaceAll(' ', '')), Math.floor(Date.now() / 30_000)) });
  recovery.set(id, done.recoveryCodes);
  return { ...first, ...done };
}

let network = 0;
/** `alone`: only what the provider's route itself answers. */
async function send(provider, claims, { body = {}, headers = {}, ip, drop = [], alone = false } = {}) {
  const t = tab(provider === 'google' ? 501 : 0);
  const jwt = sign({ ...claims, nonce: t.nonce });
  const payload = { jwt, provider, ...t.material, ...body };
  for (const key of drop) delete payload[key];
  const response = await POST(new Request('https://splash.test/api/auth/zklogin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip ?? `198.51.100.${(network += 1) % 250}`, ...headers },
    body: JSON.stringify(payload),
  }));
  const first = await response.json();
  return { status: response.status, headers: response.headers, jwt, body: alone ? first : await codes(first) };
}
const signUp = (provider, claims, options = {}) => send(provider, claims, { ...options, body: { accepted: true, ...options.body } });

const rows = async (sql) => (await client.query(sql)).rows;
const count = async (table) => (await rows(`SELECT count(*)::int AS n FROM ${table}`))[0].n;
const user = async (email) => (await rows(`SELECT * FROM users WHERE email = '${email}'`))[0];

async function refused(result, status, code, words) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  assert.equal(result.body.code, code);
  if (words) assert.match(result.body.error, words);
  assert.deepEqual(scope.cookies, [], 'no session');
  assert.equal(result.headers.get('cache-control'), 'no-store');
}

/* ── A first sign-up ───────────────────────────────────────────────────── */

test('Google: a Gmail address signs up, is proven, gets its own business and a Sui address, and that business is not checked yet', async () => {
  // They are the owner of the business it opens, so Google alone is not enough: no session yet.
  const alone = await signUp('google', google(), { alone: true });
  assert.equal(alone.status, 200, JSON.stringify(alone.body));
  assert.equal(alone.headers.get('cache-control'), 'no-store');
  assert.deepEqual(scope.cookies, ['splash_sign_in']);
  assert.equal(alone.body.created, true);
  const result = { body: await codes(alone.body) };
  assert.ok(scope.jar.has('splash_customer_session'));
  // A business of its own, never one derived from the address (lib/server/own-workspace.ts).
  assert.match(result.body.session.orgId, /^org-own-[0-9a-f-]{36}$/);
  assert.match(result.body.session.suiAddress, /^0x[0-9a-f]{64}$/);
  const row = await user('mei@gmail.com');
  assert.ok(row.email_verified_at);
  assert.equal(row.password_hash, null);
  assert.equal((await rows('SELECT sui_address FROM wallet_identities'))[0].sui_address, result.body.session.suiAddress);
  assert.deepEqual(await rows('SELECT org_id, role FROM memberships'), [{ org_id: result.body.session.orgId, role: 'admin' }]);
  // Not checked yet: they can look around, and no money moves (lib/server/company-check.ts).
  assert.equal((await rows(`SELECT kyb_lifecycle FROM organizations WHERE id = '${result.body.session.orgId}'`))[0].kyb_lifecycle, 'REGISTERED');
});

test('Microsoft: a Microsoft 365 address signs up with no Sui address, in the row or in the session', async () => {
  const result = await signUp('microsoft', microsoft());
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal('suiAddress' in result.body.session, false);
  const [identity] = await rows('SELECT * FROM wallet_identities');
  assert.equal(identity.sui_address, null);
  assert.equal(identity.oauth_iss, issuer(TENANT));
  // Two people with no address do not collide on the unique index.
  assert.equal((await signUp('microsoft', microsoft({ sub: 'm-2', email: 'ops@acme.example' }))).status, 200);
  assert.equal(await count('wallet_identities'), 2);
});

test('an address with no account is not opened from the sign-in page: no terms were shown there', async () => {
  for (const body of [{}, { accepted: false }]) {
    await refused(await send('google', google(), { body }), 403, 'no_account', /Create a business account first/);
  }
  assert.equal(await count('users'), 0);
  assert.equal(await count('organizations'), 0, 'a refused sign-in leaves nothing behind');
});

test('production: opening an account needs self sign-up on, as with a password; signing in does not', async () => {
  assert.equal((await signUp('google', google())).status, 200);
  scope.cookies.length = 0;
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await refused(await signUp('google', google({ sub: 'g-9', email: 'new@gmail.com' })), 403, 'signup_closed');
    assert.equal((await send('google', google())).status, 200);
  } finally {
    if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before;
  }
});

test('a first sign-in has no company name yet, and Account setup asks for it', async () => {
  const { readOnboardingStateForOrg } = await import('../lib/server/onboarding.ts');
  const result = await signUp('microsoft', microsoft());
  const [org] = await rows(`SELECT name, legal_name, kyb_lifecycle FROM organizations WHERE id = '${result.body.session.orgId}'`);
  // Named after the person until someone fills in the real name. Nothing is guessed.
  assert.deepEqual(org, { name: "cfo's business", legal_name: null, kyb_lifecycle: 'REGISTERED' });
  const setup = await readOnboardingStateForOrg(db, result.body.session.orgId);
  const profile = setup.steps.find((step) => step.id === 'profile');
  assert.equal(profile.done, false);
  assert.match(profile.detail, /legal name/);
  // The terms are recorded there too, for this account as for a password one.
  assert.equal(setup.steps.find((step) => step.id === 'terms').done, false);
});

/* ── The mailbox must be proven ────────────────────────────────────────── */

test('Microsoft: an email the tenant has not proven it owns is refused, account or not (nOAuth)', async () => {
  await accounts.createAccount(db, { email: 'cfo@acme.example', password: 'the-real-cfo-password-1' });
  await accounts.markEmailVerified(db, 'cfo@acme.example');
  for (const xms_edov of [undefined, false, 0, '0', 'false', 'True', 'yes', null, 2, [true]]) {
    await refused(await send('microsoft', microsoft({ tid: OTHER_TENANT, xms_edov })), 403, 'email_unproven', /email and password/);
  }
  assert.equal(await count('wallet_identities'), 0);
});

test('Microsoft: every way a true xms_edov can be written is accepted', async () => {
  for (const [i, xms_edov] of [true, 1, '1', 'true'].entries()) {
    const result = await signUp('microsoft', microsoft({ xms_edov, sub: `m-${i}`, email: `p${i}@acme.example` }));
    assert.equal(result.status, 200, `${JSON.stringify(xms_edov)}: ${JSON.stringify(result.body)}`);
  }
});

test('Microsoft: a personal account opens its own Outlook or Hotmail address, not a company one', async () => {
  for (const [i, email] of ['a@outlook.com', 'b@hotmail.co.uk', 'c@live.nl', 'd@msn.com'].entries()) {
    const result = await signUp('microsoft', microsoft({ tid: PERSONAL, xms_edov: undefined, sub: `p-${i}`, email }));
    assert.equal(result.status, 200, `${email}: ${JSON.stringify(result.body)}`);
    // Strangers with the same mail provider are not colleagues.
    assert.notEqual(result.body.session.orgId, `org-${email.split('@')[1].replaceAll('.', '-')}`);
  }
  scope.cookies.length = 0;
  await refused(
    await signUp('microsoft', microsoft({ tid: PERSONAL, xms_edov: undefined, email: 'cfo@acme.example' })),
    403, 'mailbox_not_owned', /Use email and password/,
  );
});

test('Google: no session unless email_verified is the boolean true', async () => {
  for (const email_verified of [undefined, false, 'true', 1]) {
    await refused(await signUp('google', google({ email_verified })), 403, 'email_unproven');
  }
});

test('Google: a company address needs Google Workspace behind it the first time', async () => {
  await refused(await signUp('google', google({ email: 'cfo@acme.example' })), 403, 'mailbox_not_owned');
  assert.equal((await signUp('google', google({ email: 'cfo@acme.example', hd: 'acme.example' }))).status, 200);
});

test('no email, or something that is not one, is refused in words that say what to do', async () => {
  await refused(await signUp('microsoft', microsoft({ email: undefined })), 403, 'email_missing', /admin/);
  await refused(await signUp('google', google({ email: 'not an email' })), 403, 'email_missing');
});

/* ── The token must be from who it says ────────────────────────────────── */

test('Microsoft: the issuer must be the tenant in the token, and the key must be allowed to sign for it', async () => {
  await refused(await signUp('microsoft', microsoft({ iss: issuer(OTHER_TENANT) })), 401, 'bad_tenant');
  await refused(await signUp('microsoft', microsoft({ tid: undefined, iss: issuer(TENANT) })), 401, 'missing_claim');
  // A made-up tenant that would still match the issuer pattern.
  await refused(await signUp('microsoft', microsoft({ tid: 'abc', iss: issuer('abc') })), 401, 'bad_tenant');
  // The key for personal accounts cannot vouch for a company.
  zk.primeJwksCacheForTesting('microsoft', [jwk({ issuer: issuer(PERSONAL) })]);
  await refused(await signUp('microsoft', microsoft()), 401, 'bad_tenant');
  assert.equal((await signUp('microsoft', microsoft({ tid: PERSONAL, xms_edov: undefined, email: 'a@outlook.com' }))).status, 200);
});

test('one provider’s token is not accepted as the other’s, nor one made for another app', async () => {
  await refused(await signUp('google', microsoft()), 401, 'bad_issuer');
  await refused(await signUp('microsoft', google()), 401, 'bad_issuer');
  await refused(await signUp('google', google({ aud: 'someone-else.apps.googleusercontent.com' })), 401, 'bad_audience');
});

test('without the tab that asked for it a token is worth nothing: the nonce is required', async () => {
  for (const missing of ['ephemeralPublicKey', 'maxEpoch', 'randomness']) {
    await refused(await signUp('google', google(), { drop: [missing] }), 400, 'incomplete');
  }
  await refused(await signUp('google', google(), { body: { randomness: generateRandomness() } }), 401, 'bad_nonce');
  await refused(await signUp('google', google(), { body: { ephemeralPublicKey: 'AAAA' } }), 401, 'bad_nonce');
  await refused(await signUp('microsoft', microsoft(), { body: { maxEpoch: 7 } }), 401, 'bad_nonce');
});

/* ── The same person comes back; nobody else does ──────────────────────── */

test('a returning person gets the same account, from either page, and the same address', async () => {
  const first = await signUp('google', google());
  const again = await send('google', google());
  assert.equal(again.status, 200);
  assert.equal(again.body.created, false);
  assert.equal(again.body.session.suiAddress, first.body.session.suiAddress);
  // Google writes its issuer two ways. It is one person.
  assert.equal((await send('google', google({ iss: 'accounts.google.com' }))).status, 200);
  assert.equal(await count('wallet_identities'), 1);
});

test('a different subject with the same email is refused, never linked', async () => {
  assert.equal((await signUp('google', google())).status, 200);
  assert.equal((await signUp('microsoft', microsoft())).status, 200);
  scope.cookies.length = 0;
  await refused(await signUp('google', google({ sub: 'g-2' })), 409, 'identity_conflict', /different Google account/);
  await refused(await signUp('microsoft', microsoft({ sub: 'm-2' })), 409, 'identity_conflict', /different Microsoft account/);
  // The same subject from another tenant is another person.
  await refused(await signUp('microsoft', microsoft({ tid: OTHER_TENANT })), 409, 'identity_conflict');
  assert.equal(await count('wallet_identities'), 2);
});

test('an email that signs in with one provider is refused at the other, and told which to use', async () => {
  assert.equal((await signUp('microsoft', microsoft())).status, 200);
  scope.cookies.length = 0;
  await refused(
    await signUp('google', google({ email: 'cfo@acme.example', hd: 'acme.example' })),
    409, 'identity_conflict', /Use Continue with Microsoft/,
  );
});

test('a provider account already on one email cannot open another', async () => {
  assert.equal((await signUp('google', google())).status, 200);
  scope.cookies.length = 0;
  await refused(await signUp('google', google({ email: 'other@gmail.com' })), 409, 'identity_conflict', /linked to another email/);
  assert.equal(await user('other@gmail.com'), undefined);
});

test('two people arriving together with one address: one gets in', async () => {
  const results = await Promise.all(['g-a', 'g-b', 'g-c'].map((sub) => signUp('google', google({ sub }))));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(await count('wallet_identities'), 1);
});

/* ── An account that already has a password ────────────────────────────── */

test('a proven password account is linked, and its password keeps working', async () => {
  await accounts.createAccount(db, { email: 'mei@gmail.com', password: 'mei-own-password-123' });
  await accounts.markEmailVerified(db, 'mei@gmail.com');
  const before = await user('mei@gmail.com');
  const result = await send('google', google());
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.passwordRemoved, false);
  const row = await user('mei@gmail.com');
  assert.equal(row.credential_version, before.credential_version, 'open sessions stay');
  assert.ok(await accounts.verifyAccountPassword(db, { email: 'mei@gmail.com', password: 'mei-own-password-123' }));
});

test('an account nobody had proven goes to the mailbox owner: the password, passkey and sessions of whoever made it end', async () => {
  const squatter = await accounts.createAccount(db, { email: 'cfo@acme.example', password: 'squatter-password-123' });
  const { enrolPasskey, findCredential } = await import('../lib/auth/passkey.ts');
  assert.equal(typeof enrolPasskey, 'function');
  await client.exec(`INSERT INTO passkey_credentials (id, user_id, credential_id, public_key, sui_address, rp_id)
    VALUES ('pk1', '${squatter.userId}', 'cred', 'key', '0xsquat', 'localhost')`);

  const result = await send('microsoft', microsoft());
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.passwordRemoved, true, 'the person is told');
  assert.equal(result.body.created, false);

  assert.equal(await accounts.verifyAccountPassword(db, { email: 'cfo@acme.example', password: 'squatter-password-123' }), null);
  assert.equal(await accounts.sessionCredentialIsCurrent(db, { email: 'cfo@acme.example', credentialVersion: 1 }), false);
  assert.equal(await accounts.sessionCredentialIsCurrent(db, result.body.session), true);
  assert.equal(await findCredential(db, { userId: squatter.userId, rpId: 'localhost' }), null);
  assert.ok((await user('cfo@acme.example')).email_verified_at);
  // It happens once. The next sign-in changes nothing.
  assert.equal((await send('microsoft', microsoft())).body.passwordRemoved, false);
});

/* ── The route itself ──────────────────────────────────────────────────── */

test('failures are limited per network, a success is not counted, and the password limit is untouched', async () => {
  const ip = '203.0.113.7';
  assert.equal((await signUp('google', google(), { ip })).status, 200);
  assert.equal((await rows(`SELECT count(*)::int AS n FROM rate_limit_hits WHERE bucket = 'provider-sign-in:ip'`))[0].n, 0);
  for (let i = 0; i < 20; i += 1) assert.equal((await send('google', google({ email_verified: false }), { ip })).status, 403);
  const stopped = await send('google', google(), { ip });
  assert.equal(stopped.status, 429);
  assert.ok(Number(stopped.headers.get('retry-after')) > 0);
  assert.equal(stopped.headers.get('cache-control'), 'no-store');
  assert.equal((await send('google', google(), { ip: '203.0.113.8' })).status, 200);
  assert.equal((await rows(`SELECT count(*)::int AS n FROM rate_limit_hits WHERE bucket LIKE 'login-failure%'`))[0].n, 0);
});

test('switched off, not set up, another site, or a closed domain: no session', async () => {
  await refused(await signUp('google', google(), { headers: { origin: 'https://evil.example' } }), 403, 'bad_origin');
  const killed = await signUp('google', google({ email: 'a@ccacc.io', hd: 'ccacc.io' }));
  assert.equal(killed.status, 403);
  assert.deepEqual(scope.cookies, []);

  process.env.ZKLOGIN_USER_SALT = '';
  await refused(await signUp('google', google()), 503, 'not_configured');
  assert.equal((await signUp('microsoft', microsoft())).status, 200, 'Microsoft needs no salt');
  scope.cookies.length = 0;
  process.env.FEATURE_ZKLOGIN = 'false';
  await refused(await signUp('microsoft', microsoft()), 404, 'zklogin_disabled');
});

test('a changed salt stops the sign-in instead of moving the person to a new address', async () => {
  const first = await signUp('google', google());
  scope.cookies.length = 0;
  process.env.ZKLOGIN_USER_SALT = '1';
  await refused(await send('google', google()), 503, 'not_recorded', /contact support/);
  assert.equal((await rows('SELECT sui_address FROM wallet_identities'))[0].sui_address, first.body.session.suiAddress);
});

test('neither the token nor the provider’s user id is ever logged', async () => {
  const lines = [];
  const real = { info: console.info, warn: console.warn, error: console.error, log: console.log };
  for (const key of Object.keys(real)) console[key] = (...args) => { lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a))).join(' ')); };
  const sent = [];
  try {
    sent.push(await signUp('google', google({ sub: 'secret-subject-1' })));
    sent.push(await signUp('google', google({ sub: 'secret-subject-2' })));
    sent.push(await signUp('google', google({ sub: 'secret-subject-3', email_verified: false })));
    process.env.ZKLOGIN_USER_SALT = '1';
    sent.push(await signUp('google', google({ sub: 'secret-subject-1' })));
    // The database refusing the row (the migration not run) carries its values.
    await client.exec('ALTER TABLE wallet_identities ALTER COLUMN sui_address SET NOT NULL');
    sent.push(await signUp('microsoft', microsoft({ sub: 'secret-subject-4' })));
  } finally {
    Object.assign(console, real);
    await client.exec('DELETE FROM wallet_identities; ALTER TABLE wallet_identities ALTER COLUMN sui_address DROP NOT NULL');
  }
  assert.deepEqual(sent.map((r) => r.status), [200, 409, 403, 503, 503]);
  assert.ok(lines.length >= 5, 'each one is logged');
  const all = lines.join('\n');
  assert.doesNotMatch(all, /secret-subject/);
  for (const { jwt } of sent) assert.ok(!all.includes(jwt.split('.')[1]), 'no token');
});

/* ── What the pages are offered ────────────────────────────────────────── */

test('params: one entry per provider that can complete; with none, nothing', async () => {
  const { GET } = await import('../app/api/auth/zklogin/params/route.ts');
  const offered = async () => {
    const response = await GET();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.ok(!text.includes(ON.ZKLOGIN_USER_SALT), 'the salt stays on the server');
    return { status: response.status, ...JSON.parse(text) };
  };

  // The Sui network cannot be read here, so Google waits and Microsoft does not.
  const both = await offered();
  assert.equal(both.enabled, true);
  assert.deepEqual(both.providers, [{ provider: 'microsoft', clientId: MICROSOFT_ID, maxEpoch: 0 }]);

  process.env.ZKLOGIN_MICROSOFT_CLIENT_ID = '';
  const onlyGoogle = await offered();
  assert.equal(onlyGoogle.status, 503);
  assert.deepEqual(onlyGoogle.providers, []);

  process.env.ZKLOGIN_GOOGLE_CLIENT_ID = '';
  assert.deepEqual(await offered(), { status: 200, enabled: false, providers: [], reason: 'ZKLOGIN_GOOGLE_CLIENT_ID is not configured.' });
  Object.assign(process.env, ON, { FEATURE_ZKLOGIN: 'false' });
  assert.equal((await offered()).enabled, false);
});

test('a provider is ready only with everything it needs', () => {
  const ready = (over) => zk.readyProviders({ ...ON, ...over }).map((p) => p.provider);
  assert.deepEqual(ready({}), ['google', 'microsoft']);
  assert.deepEqual(ready({ ZKLOGIN_USER_SALT: '' }), ['microsoft']);
  assert.deepEqual(ready({ ZKLOGIN_USER_SALT: 'my-salt' }), ['microsoft']);
  assert.deepEqual(ready({ ZKLOGIN_MICROSOFT_CLIENT_ID: '' }), ['google']);
  assert.deepEqual(ready({ DATABASE_URL: '' }), [], 'a sign-in that cannot be recorded is not offered');
  assert.deepEqual(ready({ FEATURE_ZKLOGIN: 'false' }), []);
  assert.equal(zk.userSaltProblem((2n ** 128n - 1n).toString()), null);
  assert.equal(zk.userSaltProblem((2n ** 128n).toString()), 'too_large');
  assert.equal(zk.userSaltProblem('12.5'), 'unreadable');
  assert.equal(zk.userSaltProblem(' '), 'missing');
});

test('the address each button opens asks for a token in the fragment, for any company or personal account', async () => {
  const { providerSignInUrl } = await import('../lib/auth/sign-in-providers.ts');
  const open = (provider) => new URL(providerSignInUrl({ provider, clientId: 'id', origin: 'https://app.splash.test', nonce: 'n0' }));
  const g = open('google');
  assert.equal(`${g.origin}${g.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  const m = open('microsoft');
  assert.equal(`${m.origin}${m.pathname}`, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  assert.equal(m.searchParams.get('response_mode'), 'fragment');
  for (const url of [g, m]) {
    assert.equal(url.searchParams.get('redirect_uri'), 'https://app.splash.test/login/zklogin/callback');
    assert.equal(url.searchParams.get('response_type'), 'id_token');
    assert.equal(url.searchParams.get('scope'), 'openid email');
    assert.equal(url.searchParams.get('nonce'), 'n0');
    assert.equal(url.searchParams.get('prompt'), 'select_account');
  }
});

/* ── A second way to sign in, connected by the person (28 Dec 2026) ──── */

/** What verifyZkLoginJwt hands on: the claims, with the proof of the mailbox read out of them. */
const verified = (provider, { email_verified, hd, tid, xms_edov, ...claims }) => ({
  ...claims, emailVerified: email_verified === true, hostedDomain: hd, tenantId: tid, emailDomainVerified: xms_edov === true,
});
const addressOf = (claims) => zk.deriveZkLoginAddress(sign({ ...claims, nonce: 'n' }), ON.ZKLOGIN_USER_SALT);
const linkedInput = async (provider, claims) => ({ provider, claims: verified(provider, claims), orgId: 'org-connect', suiAddress: provider === 'google' ? await addressOf(claims) : null });

async function connected() {
  const linked = await import('../lib/auth/linked-sign-in.ts');
  await signUp('microsoft', microsoft());
  const me = await user('cfo@acme.example');
  await client.exec(`INSERT INTO organizations (id, name) VALUES ('org-connect', 'Acme')`);
  scope.cookies.length = 0;
  return { linked, me };
}

test('a connected Google account opens the account it was connected to, whatever its own email', async () => {
  const { linked, me } = await connected();
  await linked.connectSignIn(db, { userId: me.id, ...await linkedInput('google', google({ email: 'cfo.private@gmail.com' })) });
  const result = await send('google', google({ email: 'cfo.private@gmail.com' }));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.session.email, 'cfo@acme.example');
  assert.equal(result.body.created, false);
  assert.equal(await user('cfo.private@gmail.com'), undefined, 'no second account');
  // Google changed the address on that account: it is still the same person.
  assert.equal((await send('google', google({ email: 'new.name@gmail.com' }))).body.session.email, 'cfo@acme.example');
  // Someone else's Google account with the same email address is not.
  scope.cookies.length = 0;
  await refused(await send('google', google({ sub: 'g-thief', email: 'cfo.private@gmail.com' })), 403, 'no_account');
});

test('connecting is refused for an account in use, an address in use, an unproven one, and a second of the same kind', async () => {
  const { linked, me } = await connected();
  await signUp('google', google());
  const connect = async (claims, provider = 'google') => linked.connectSignIn(db, { userId: me.id, ...await linkedInput(provider, claims) });
  await assert.rejects(connect(google()), /already opens another Splashz account/);
  await assert.rejects(connect(google({ sub: 'g-7' })), /already a Splashz account for that email/);
  await assert.rejects(connect(google({ sub: 'g-8', email: 'x@gmail.com', email_verified: false })), (error) => error.code === 'email_unproven');
  await connect(google({ sub: 'g-9', email: 'x@gmail.com' }));
  await assert.rejects(connect(google({ sub: 'g-9', email: 'x@gmail.com' })), /already opens your Splashz account/);
  await assert.rejects(connect(google({ sub: 'g-10', email: 'y@gmail.com' })), /Remove it first/);
  await assert.rejects(connect(microsoft({ sub: 'm-9', email: 'z@acme.example' }), 'microsoft'), /Remove it first/);
});

test('two connects at the same moment leave one account of each kind', async () => {
  const { linked, me } = await connected();
  const results = await Promise.allSettled(['a', 'b', 'c'].map(async (n) => linked.connectSignIn(db, { userId: me.id, ...await linkedInput('google', google({ sub: `g-${n}`, email: `${n}@gmail.com` })) })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await rows(`SELECT count(*)::int AS n FROM wallet_identities WHERE user_id = '${me.id}'`))[0].n, 2);
});

test('removing: only one that was connected, never the last way in, and it stops opening the account', async () => {
  const { linked, me } = await connected();
  assert.deepEqual(await linked.disconnectSignIn(db, { userId: me.id, provider: 'google' }), { ok: false, status: 404, error: 'No Google account is connected.' });
  assert.equal((await linked.disconnectSignIn(db, { userId: me.id, provider: 'microsoft' })).ok, false, 'the one the account was opened with stays');
  await linked.connectSignIn(db, { userId: me.id, ...await linkedInput('google', google({ email: 'x@gmail.com' })) });
  const ways = await linked.waysIn(db, me.id);
  assert.deepEqual(ways.accounts.map((a) => [a.provider, a.canRemove]), [['google', true], ['microsoft', false]]);
  assert.deepEqual(await linked.disconnectSignIn(db, { userId: me.id, provider: 'google' }), { ok: true });
  await refused(await send('google', google({ email: 'x@gmail.com' })), 403, 'no_account');

  // Connected, and then the only way left: it stays.
  await linked.connectSignIn(db, { userId: me.id, ...await linkedInput('google', google({ email: 'x@gmail.com' })) });
  await client.exec(`DELETE FROM wallet_identities WHERE user_id = '${me.id}' AND linked_at IS NULL`);
  assert.match((await linked.disconnectSignIn(db, { userId: me.id, provider: 'google' })).error, /only way to sign in/);
});

test('it works only just after signing in', async () => {
  const { LINK_WITHIN_MS, freshEnough } = await import('../lib/auth/linked-sign-in.ts');
  const now = Date.parse('2026-12-28T12:00:00Z');
  const at = (ms) => new Date(now - ms).toISOString();
  assert.equal(freshEnough(at(0), now), true);
  assert.equal(freshEnough(at(LINK_WITHIN_MS), now), true);
  assert.equal(freshEnough(at(LINK_WITHIN_MS + 1), now), false);
  assert.equal(freshEnough(at(-10 * 60_000), now), false, 'a time in the future is not fresh');
  assert.equal(freshEnough('nonsense', now), false);
});

test('without a session nobody can connect or remove a sign-in, or read which there are', async () => {
  const route = await import('../app/api/auth/identities/route.ts');
  const call = (method, body) => route[method](new Request('https://splash.test/api/auth/identities', { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  assert.equal((await call('GET')).status, 401);
  assert.equal((await call('POST', { provider: 'google' })).status, 401);
  assert.equal((await call('DELETE', { provider: 'google' })).status, 401);
});

test('the notice says what changed and what to do when it was not you, with no address in it', async () => {
  const { signInChangedMessage } = await import('../lib/auth/linked-sign-in.ts');
  for (const change of ['connected', 'removed']) {
    const message = signInChangedMessage({ provider: 'google', change, appUrl: 'https://splash.test/' });
    assert.match(message.text, /If this was not you/);
    assert.match(message.link, /^https:\/\/splash\.test\/dashboard\/settings\/security$/);
    assert.doesNotMatch(message.subject + message.text.replace('support@splashz.xyz', ''), /@|[\u2013\u2014]/);
  }
});
