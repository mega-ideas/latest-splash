import assert from 'node:assert/strict';
import test from 'node:test';

import { EnvValidationError, ENV_KEYS, parseEnv, sealIssues } from '../lib/env.ts';

/* parseEnv is pure — it takes the raw object and never touches process.env —
   so every case here is a literal environment, and nothing on this machine
   leaks into the assertions. */

const OBJ = '0x' + 'ab'.repeat(32);
const KMS_KEY = 'arn:aws:kms:ap-southeast-1:111122223333:key/0b5e7f8a-1c2d-4e3f-9a0b-1c2d3e4f5a6b';

/** A production environment that passes. Cases below remove one thing. */
const PROD_OK = {
  NODE_ENV: 'production',
  CUSTOMER_SESSION_SECRET: 's'.repeat(32),
  ADMIN_SESSION_SECRET: 'a'.repeat(32),
  CRON_SECRET: 'c'.repeat(32),
  DATABASE_URL: 'postgresql://user:pw@db.example/splash?sslmode=verify-full',
  SPLASH_PACKAGE_ID: OBJ,
  NEXT_PUBLIC_APP_URL: 'https://v1.splashz.xyz',
  USDC_TYPE: `${OBJ}::usdc::USDC`,
  ADMIN_PASSWORD: 'not-the-demo-value-either',
  // Sandbox posture: mocks on, demo on, so no vendor key is demanded.
  USE_MOCK_APIS: 'true',
  NEXT_PUBLIC_DEMO_MODE: 'true',
  SUI_SETTLEMENT_MODE: 'simulate',
  // Verification links need a real transport in production (WS1, X5).
  EMAIL_TRANSPORT: 'resend',
  EMAIL_API_KEY: 're_test_key',
  EMAIL_FROM: 'no-reply@splash.example',
};

const keysOf = (fn) => {
  try { fn(); } catch (e) {
    assert.ok(e instanceof EnvValidationError, `expected EnvValidationError, got ${e?.constructor?.name}: ${e?.message}`);
    return e.issues.map((i) => i.key);
  }
  assert.fail('expected parseEnv to throw');
};

test('development: an empty environment boots on the documented defaults', () => {
  const env = parseEnv({ NODE_ENV: 'development' });
  assert.equal(env.SUI_NETWORK, 'testnet');
  assert.equal(env.SUI_SETTLEMENT_MODE, 'auto');
  assert.equal(env.NEXT_PUBLIC_APP_URL, 'http://localhost:3000');
  assert.equal(env.QUOTE_TTL_SECONDS, 30);
  // Defaults match what the read sites actually do, not what .env.example
  // suggests: registry.ts enables these rails unless told otherwise.
  assert.equal(env.FUNDING_RAIL_SUI_NATIVE_ENABLED, true);
  assert.equal(env.FUNDING_ASSET_USDT_ENABLED, false);
  assert.equal(env.SWEEP_ACCOUNT_ENABLED, true);
  assert.equal(env.USE_MOCK_APIS, false);
});

test('a blank value counts as unset, which is how .env.example ships every key', () => {
  const env = parseEnv({ NODE_ENV: 'development', SPLASH_PACKAGE_ID: '', QUOTE_TTL_SECONDS: '', SUI_NETWORK: '' });
  assert.equal(env.SPLASH_PACKAGE_ID, undefined);
  assert.equal(env.QUOTE_TTL_SECONDS, 30);
  assert.equal(env.SUI_NETWORK, 'testnet');
});

test('production: an empty environment refuses to start and names every missing key at once', () => {
  const keys = keysOf(() => parseEnv({ NODE_ENV: 'production' }));
  for (const k of ['CUSTOMER_SESSION_SECRET', 'ADMIN_SESSION_SECRET', 'CRON_SECRET', 'DATABASE_URL', 'SPLASH_PACKAGE_ID', 'NEXT_PUBLIC_APP_URL']) {
    assert.ok(keys.includes(k), `${k} should be named; got ${keys.join(', ')}`);
  }
});

test('a credential key removed with the single-credential login is refused if still set', () => {
  // Accounts are rows in `users` now. A password left in .env.local governs
  // nothing, so leaving it there silently would misrepresent a control.
  const keys = keysOf(() => parseEnv({ NODE_ENV: 'development', CUSTOMER_PASSWORD: 'anything' }));
  assert.deepEqual(keys, ['CUSTOMER_PASSWORD']);
  assert.doesNotThrow(() => parseEnv({ NODE_ENV: 'development', CUSTOMER_PASSWORD: '' }));
});

test('production: a complete sandbox environment passes', () => {
  const env = parseEnv(PROD_OK);
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.SPLASH_PACKAGE_ID, OBJ);
});

test('production on mainnet refuses the retired custody path (v2, D11); testnet still accepts it', () => {
  const custody = { SPLASH_CUSTODY_PACKAGE_ID: OBJ, SPLASH_PAYOUT_DELEGATION_ID: OBJ };
  const refused = keysOf(() => parseEnv({ ...PROD_OK, SUI_NETWORK: 'mainnet', ...custody }));
  assert.ok(refused.includes('SPLASH_CUSTODY_PACKAGE_ID'));
  assert.ok(refused.includes('SPLASH_PAYOUT_DELEGATION_ID'));
  assert.equal(parseEnv({ ...PROD_OK, SUI_NETWORK: 'mainnet' }).SUI_NETWORK, 'mainnet', 'mainnet without them boots');
  assert.equal(parseEnv({ ...PROD_OK, SUI_NETWORK: 'testnet', ...custody }).SPLASH_CUSTODY_PACKAGE_ID, OBJ, 'testnet keeps the code path');
});

test('production on mainnet refuses the funding deposit-address keys and says why (D1, D3); testnet still accepts them', () => {
  // A funding session's deposit address is derived from this secret, so
  // whoever holds it can rebuild the address's private key; or it is an
  // address the operator configured, an account between the business and its
  // own wallet. Neither may exist on mainnet.
  const cases = [
    ['FUNDING_DEPOSIT_DERIVATION_SECRET', 'x'.repeat(32), /private key/],
    ['FUNDING_CCTP_DEPOSIT_ADDRESSES_JSON', JSON.stringify({ acct: { ETHEREUM: '0x' + '11'.repeat(20) } }), /between the business and its own wallet/],
  ];
  for (const [key, value, why] of cases) {
    let issues;
    try {
      parseEnv({ ...PROD_OK, SUI_NETWORK: 'mainnet', [key]: value });
    } catch (e) {
      assert.ok(e instanceof EnvValidationError, `${key}: expected EnvValidationError, got ${e?.message}`);
      issues = e.issues;
    }
    assert.ok(issues, `${key}: production on mainnet must refuse to boot`);
    const issue = issues.find((i) => i.key === key);
    assert.ok(issue, `${key} is named; got ${issues.map((i) => i.key).join(', ')}`);
    assert.match(issue.message, why, `${key}: the reason is given`);
    assert.match(issue.message, /no deposit address on mainnet/, `${key}: and what replaces it`);
    assert.equal(parseEnv({ ...PROD_OK, SUI_NETWORK: 'testnet', [key]: value })[key], value, `${key}: testnet keeps today's behaviour`);
  }
});

test('production: live settlement requires the signer; simulate does not', () => {
  // WS4: the production signer is the KMS key. A raw key is refused outright
  // (tests/operator-custody.test.mjs), so it is not what is asked for here.
  const live = keysOf(() => parseEnv({ ...PROD_OK, SUI_SETTLEMENT_MODE: 'live' }));
  assert.ok(live.includes('OPERATOR_KMS_KEY_ID'));
  assert.ok(live.includes('AWS_REGION'));
  assert.ok(live.includes('OPERATOR_SUI_ADDRESS'));
  assert.ok(live.includes('SPLASH_TREASURY_ID'));

  // auto with mocks off resolves to live at runtime, so it is live here too.
  const auto = keysOf(() => parseEnv({ ...PROD_OK, SUI_SETTLEMENT_MODE: 'auto', USE_MOCK_APIS: 'false' }));
  assert.ok(auto.includes('OPERATOR_KMS_KEY_ID'));

  const withSigner = parseEnv({ ...PROD_OK, SUI_SETTLEMENT_MODE: 'live', OPERATOR_KMS_KEY_ID: KMS_KEY, AWS_REGION: 'ap-southeast-1', OPERATOR_HOT_BALANCE_CEILING_MICRO: '5000000000', OPERATOR_SUI_ADDRESS: OBJ, SPLASH_TREASURY_ID: OBJ });
  assert.equal(withSigner.SUI_SETTLEMENT_MODE, 'live');
});

test('production: vendor keys are demanded only when mocks and demo mode are both off', () => {
  const keys = keysOf(() => parseEnv({ ...PROD_OK, USE_MOCK_APIS: 'false', NEXT_PUBLIC_DEMO_MODE: 'false', SUI_SETTLEMENT_MODE: 'simulate' }));
  for (const k of ['PDAX_API_KEY', 'WALRUS_PUBLISHER_URL', 'AIRWALLEX_API_KEY', 'STRIPE_SECRET_KEY']) {
    assert.ok(keys.includes(k), `${k} should be named once vendors are live`);
  }
  // Nothing calls Enoki: USDC transfers carry no gas, so production must not
  // refuse to boot without a key for it.
  assert.ok(!keys.includes('ENOKI_API_KEY'), 'ENOKI_API_KEY is optional');
});

test('production: FEATURE_ZKLOGIN=true needs Google or Microsoft, and a salt with Google only', () => {
  const GOOGLE = '123-abc.apps.googleusercontent.com';
  const MICROSOFT = '11111111-2222-3333-4444-555555555555';
  const keys = (extra) => keysOf(() => parseEnv({ ...PROD_OK, FEATURE_ZKLOGIN: 'true', ...extra }));
  // Neither: one problem, and it names both ways out.
  assert.deepEqual(keys({}), ['ZKLOGIN_GOOGLE_CLIENT_ID']);
  assert.throws(() => parseEnv({ ...PROD_OK, FEATURE_ZKLOGIN: 'true' }), /ZKLOGIN_MICROSOFT_CLIENT_ID, or both/);
  // Google needs the salt, and one that can be read.
  assert.deepEqual(keys({ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE }), ['ZKLOGIN_USER_SALT']);
  assert.deepEqual(keys({ ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE, ZKLOGIN_USER_SALT: 'my salt' }), ['ZKLOGIN_USER_SALT']);
  assert.doesNotThrow(() => parseEnv({ ...PROD_OK, FEATURE_ZKLOGIN: 'true', ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE, ZKLOGIN_USER_SALT: '12345' }));
  // Microsoft alone, and both.
  assert.doesNotThrow(() => parseEnv({ ...PROD_OK, FEATURE_ZKLOGIN: 'true', ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT }));
  assert.deepEqual(keys({ ZKLOGIN_MICROSOFT_CLIENT_ID: MICROSOFT, ZKLOGIN_GOOGLE_CLIENT_ID: GOOGLE }), ['ZKLOGIN_USER_SALT']);
  // Off: nothing is asked for.
  assert.doesNotThrow(() => parseEnv({ ...PROD_OK }));
});

test('a Seal key that moved into config/ is refused by name if still set, in any mode', () => {
  const dev = keysOf(() => parseEnv({ NODE_ENV: 'development', SEAL_THRESHOLD: '2', SEAL_KEY_SERVER_ENDPOINTS: '[]' }));
  assert.deepEqual(dev.sort(), ['SEAL_KEY_SERVER_ENDPOINTS', 'SEAL_THRESHOLD']);
  // blank is unset, which is how .env.example ships it — not an error
  assert.doesNotThrow(() => parseEnv({ NODE_ENV: 'development', SEAL_THRESHOLD: '' }));
});

test('a malformed object id is rejected with the shape it needs, in any mode', () => {
  const dev = keysOf(() => parseEnv({ NODE_ENV: 'development', SPLASH_PACKAGE_ID: '0x123' }));
  assert.deepEqual(dev, ['SPLASH_PACKAGE_ID']);
  const prod = keysOf(() => parseEnv({ ...PROD_OK, SPLASH_PACKAGE_ID: 'not-an-id' }));
  assert.ok(prod.includes('SPLASH_PACKAGE_ID'));
});

test('the error message names the mode, the count, and every key, so a fresh clone can act on it', () => {
  try {
    parseEnv({ NODE_ENV: 'production' });
    assert.fail('should throw');
  } catch (e) {
    assert.match(e.message, /NODE_ENV=production/);
    assert.match(e.message, /\d+ problems?:/);
    assert.match(e.message, /DATABASE_URL: required in production/);
    assert.match(e.message, /npm run doctor/);
  }
});

test('the schema declares every key the guard will look for', () => {
  assert.ok(ENV_KEYS.length >= 150, `expected the full inventory, got ${ENV_KEYS.length}`);
  assert.ok(ENV_KEYS.includes('SEAL_KEY_SERVER_ENDPOINTS'));
  assert.ok(ENV_KEYS.includes('FEATURE_DUAL_FUNDING'));
});

test('a production USDC launch does not start without screening, a Walrus store or a Seal committee', () => {
  const launch = {
    ...PROD_OK, LAUNCH_SCOPE: 'stablecoin', USE_MOCK_APIS: 'false', NEXT_PUBLIC_DEMO_MODE: 'false',
    OPERATOR_KMS_KEY_ID: KMS_KEY, AWS_REGION: 'ap-southeast-1', OPERATOR_HOT_BALANCE_CEILING_MICRO: '1', OPERATOR_SUI_ADDRESS: OBJ,
    WALRUS_PUBLISHER_URL: 'https://publisher.example', WALRUS_AGGREGATOR_URL: 'https://aggregator.example',
    OFAC_SANCTIONS_LIST_ENABLED: 'true',
    KYB_DOCUMENT_KEY: 'a'.repeat(64),
  };
  const keys = (change) => { try { parseEnv({ ...launch, ...change }); return []; } catch (e) { return e.issues.map((i) => i.key); } };
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ OFAC_SANCTIONS_LIST_ENABLED: '' }), ['OFAC_SANCTIONS_LIST_ENABLED']);
  // A paid provider counts in its place.
  assert.deepEqual(keys({ OFAC_SANCTIONS_LIST_ENABLED: '', CHAINALYSIS_SANCTIONS_API_KEY: 'test-key-only' }), []);
  assert.deepEqual(keys({ WALRUS_PUBLISHER_URL: '', WALRUS_AGGREGATOR_URL: '' }).sort(), ['WALRUS_AGGREGATOR_URL', 'WALRUS_PUBLISHER_URL']);

  const none = { configured: false, source: 'config/seal.production.json' };
  assert.deepEqual(sealIssues({ NODE_ENV: 'production', LAUNCH_SCOPE: 'stablecoin' }, none).map((i) => i.key), ['SEAL_CONFIG_FILE']);
  assert.deepEqual(sealIssues({ NODE_ENV: 'production', LAUNCH_SCOPE: 'stablecoin' }, { ...none, configured: true }), []);
  assert.deepEqual(sealIssues({ NODE_ENV: 'production', LAUNCH_SCOPE: 'full' }, none), []);
  assert.deepEqual(sealIssues({ NODE_ENV: 'development', LAUNCH_SCOPE: 'stablecoin' }, none), []);
});

test('production refuses a short session secret and a database whose certificate is not checked', () => {
  assert.deepEqual(keysOf(() => parseEnv({ ...PROD_OK, CUSTOMER_SESSION_SECRET: 'short' })), ['CUSTOMER_SESSION_SECRET']);
  assert.deepEqual(keysOf(() => parseEnv({ ...PROD_OK, ADMIN_SESSION_SECRET: 'a'.repeat(31) })), ['ADMIN_SESSION_SECRET']);
  for (const url of ['postgresql://u:p@db.example/s', 'postgresql://u:p@db.example/s?sslmode=no-verify', 'postgresql://u:p@db.example/s?sslmode=disable', 'postgresql://u:p@db.example/s?uselibpqcompat=true&sslmode=require']) {
    assert.deepEqual(keysOf(() => parseEnv({ ...PROD_OK, DATABASE_URL: url })), ['DATABASE_URL']);
  }
  assert.doesNotThrow(() => parseEnv({ ...PROD_OK, DATABASE_URL: 'postgresql://u:p@db.example/s?sslmode=require' }));
});
