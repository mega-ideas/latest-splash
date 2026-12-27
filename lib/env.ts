/**
 * The environment contract.
 *
 * Every variable the application reads is declared here, once, with its
 * shape and its development default. `validateEnvAtBoot()` runs from
 * instrumentation.ts before the first request is served: in production a
 * missing or malformed key refuses to start and names every problem at once;
 * in development the documented defaults apply and the app runs.
 *
 * Why this exists. There were 146 distinct keys read across app/, lib/ and
 * components/ through three different patterns — `process.env.X`, an aliased
 * `env.X`, and string-keyed lookups such as `process.env[FIELD_TO_ENV[f]]` —
 * with no validation anywhere. Seal's loader alone throws on twelve
 * conditions, all at request time, so two machines with different .env.local
 * files both started cleanly and then diverged on whichever route one of them
 * happened to hit first. Loud failure at boot beats silent divergence at
 * request time.
 *
 * Two rules keep it true:
 *
 *   1. Any new `process.env` read is added here in the same commit.
 *      scripts/check-env-reads.mjs enforces it under `npm run lint`: a key
 *      read anywhere that is not declared below fails the build.
 *   2. Configuration that must match between machines is a committed file,
 *      not an env var. The Seal server list moves to config/seal.<env>.json;
 *      only secrets stay here.
 *
 * Existing read sites keep working unchanged — this file validates the same
 * names they read. New code should read `getEnv()` instead, which returns the
 * coerced, typed values.
 *
 * What is required in production, and why. Unconditionally: the things the
 * app cannot run safely without — session secrets (and not the demo values
 * .env.example ships), the database, the published package, an https app
 * URL, and the cron secret. Conditionally, decided by the flags themselves:
 * settlement keys when settlement is live, vendor keys when their feature is
 * on or mocks are off. Development requires nothing and defaults everything,
 * which is what a fresh clone needs to boot.
 */
import { DEFAULT_COPILOT_MODEL } from './ai/model.ts';
import { ownKybOn, parseKybDocumentKey } from './compliance/own-kyb.ts';
import { z } from 'zod';

/* ── Shapes ───────────────────────────────────────────────────────────── */

const OBJECT_ID = /^0x[a-fA-F0-9]{64}$/;
const SUI_ADDRESS = OBJECT_ID;
/** bech32 secret key as printed by `sui keytool`; the SDK decodes it. */
const SUI_PRIVKEY = /^suiprivkey1[a-z0-9]{50,}$/;
/** `0x…::module::Type` — a Move type tag. `0x2::sui::SUI` is the dev stand-in. */
const COIN_TYPE = /^0x[a-fA-F0-9]{1,64}::[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_][A-Za-z0-9_]*$/;
/** A KMS key reference: key id, multi-Region key id, alias, or either as an ARN. */
const KMS_KEY_ID = /^(arn:aws[a-z-]*:kms:[a-z0-9-]+:\d{12}:(key\/[A-Za-z0-9-]+|alias\/[A-Za-z0-9/_-]+)|alias\/[A-Za-z0-9/_-]+|mrk-[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

const str = z.string().trim();
const optional = str.optional();
/** Empty string counts as unset, which is how `.env.example` ships blanks. */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <Out>(schema: z.ZodType<Out, unknown>) => z.preprocess(blankToUndefined, schema.optional());
const withDefault = <Out extends string | number | boolean>(schema: z.ZodType<Out, unknown>, def: Out) =>
  z.preprocess(blankToUndefined, schema.default(def));

const objectId = opt(str.regex(OBJECT_ID, 'must be a canonical 0x + 64 hex Sui object ID'));
const suiAddress = opt(str.regex(SUI_ADDRESS, 'must be a 0x + 64 hex Sui address'));
const privkey = opt(str.regex(SUI_PRIVKEY, 'must be a suiprivkey1… secret key'));
const coinType = opt(str.regex(COIN_TYPE, 'must be a Move type tag like 0x…::module::Type'));
const url = opt(str.url());
const httpsUrl = opt(str.url().refine((u) => u.startsWith('https://') || u.startsWith('http://localhost'), 'must be https (or http://localhost)'));
const int = (def: number, min = 0) => withDefault(z.coerce.number().int().min(min), def);
const num = (def: number) => withDefault(z.coerce.number(), def);
/** The code tests `=== 'true'`; anything else is false. */
/** A key that moved into config/seal.<env>.json. Unset is the only valid
 *  state; a value means a stale .env.local or host panel, and boot names it. */
/** A key whose feature was removed. Unset is the only valid state. */
const removedFromEnv = z.preprocess(
  blankToUndefined,
  z.undefined({ error: 'no longer used — accounts are rows in `users`; remove it from .env.local and from the host' }),
);

const renamedAnchorCap = z.preprocess(
  blankToUndefined,
  z.undefined({ error: 'renamed to SPLASH_ANCHOR_CAP_ID with the Phase 6 cap split — set that instead, and remove this from .env.local and from the host' }),
);

const movedToSealFile = z.preprocess(
  blankToUndefined,
  z.undefined({ error: 'moved to config/seal.<env>.json — remove it from .env.local and from the host' }),
);

const flag = (def: 'true' | 'false' = 'false') =>
  withDefault(z.enum(['true', 'false']), def).transform((v) => v === 'true');

/* ── The schema ───────────────────────────────────────────────────────── */

export const envSchema = z.object({
  NODE_ENV: withDefault(z.enum(['development', 'test', 'production']), 'development'),

  /* Sui network and the published contracts. lib/sui.ts and
     lib/server/contract-config.ts (FIELD_TO_ENV, as the fallback behind
     data/contract-config.json). */
  SUI_NETWORK: withDefault(z.enum(['testnet', 'mainnet']), 'testnet'),
  NEXT_PUBLIC_SUI_NETWORK: opt(z.enum(['testnet', 'mainnet'])),
  SUI_RPC_URL: url,
  SPLASH_PACKAGE_ID: objectId,
  SPLASH_CORE_PACKAGE_ID: objectId,
  SPLASH_CUSTODY_PACKAGE_ID: objectId,
  SPLASH_PAYOUT_DELEGATION_ID: objectId,
  SPLASH_TREASURY_ID: objectId,
  SPLASH_ADMIN_CAP_ID: objectId,
  /** Phase 6 split the money authority out of `AdminCap`. This is the cap that
   *  can take value out of a custodial object, and the ONLY one — it belongs on
   *  the cold 2-of-3 and must never be online. */
  SPLASH_TREASURY_CAP_ID: objectId,
  SPLASH_ANCHOR_CAP_ID: objectId,
  /** Phase 7 break-glass. The shared CapRegistry holding the live generation
   *  for each revocable capability. Every call that USES an AnchorCap or a
   *  ComplianceCap passes it, so a revoked capability stops working on chain
   *  rather than being rejected by convention off it. */
  SPLASH_CAP_REGISTRY_ID: objectId,
  /** Renamed with the Phase 6 cap split (`AttestationCap` -> `AnchorCap`).
   *  Declared must-be-unset rather than silently ignored: a stale object id
   *  under the old name would point at a capability type that no longer
   *  exists, and a key that governs nothing but still reads like a control
   *  is worse than no key. */
  SPLASH_ATTESTATION_CAP_ID: renamedAnchorCap,
  SPLASH_PEG_STATE_ID: objectId,
  SPLASH_COMPLIANCE_CONFIG_ID: objectId,
  /** Amendment A1: the shared fee_config::FeeConfig, Splash's fee schedule.
   *  lib/fees/fee-config.ts reads it over SUI_GRAPHQL_URL to quote the fee.
   *  Unset on mainnet, no fee is quoted and no payment is built; unset
   *  elsewhere, a quote uses A1's launch schedule and says so. */
  SPLASH_FEE_CONFIG_ID: objectId,
  /** splash_core::address_registry::Registry: the partner deposit addresses
   *  and business wallets. The operator-outflow monitor reads it to clear a
   *  v2 executor payment to one of them. */
  SPLASH_ADDRESS_REGISTRY_ID: objectId,
  /** The splash_spend package, whose pay_intent is the v2 executor path the
   *  operator-outflow monitor approves. */
  SPLASH_SPEND_PACKAGE_ID: objectId,
  /** splash_spend's PolicyRegistry, shared at its publish: each business's
   *  SpendPolicy id is derived under it (v2 §4.2). With
   *  SPLASH_SPEND_PACKAGE_ID, needed for spending rules; without both, none
   *  is built or read. */
  SPLASH_SPEND_POLICY_REGISTRY_ID: objectId,
  SPLASH_COMPLIANCE_CAP_ID: objectId,
  SPLASH_BUSINESS_ACCOUNT_ID: objectId,
  SPLASH_TRANSFER_COIN_ID: objectId,
  SPLASH_SETTLEMENT_REGISTRY_ID: objectId,
  SPLASH_TEST_RECIPIENT_ADDRESS: suiAddress,
  SPLASH_SMART_TREASURY_SUI_ID: objectId,
  SPLASH_USDC_TREASURY_ID: objectId,
  SPLASH_USDY_TREASURY_ID: objectId,
  DEEPBOOK_POOL_ID: objectId,
  DEEPBOOK_QUOTE_TYPE: coinType,
  USDC_TYPE: coinType,
  USDT_TYPE: coinType,
  USDY_TYPE: coinType,
  USDSUI_TYPE: coinType,
  USDT_BUFFER_ID: objectId,
  TREASURY_ADDRESS: suiAddress,
  OPERATOR_SUI_ADDRESS: suiAddress,
  /* 'on' charges Splash's wallet fee, from the FeeConfig's schedule and paid to
     its fee recipient, on USDC sent out of Splash (lib/server/stablecoin-fee.ts). */
  STABLECOIN_ANCHOR_FEE: opt(z.enum(['on', 'off'])),
  /* Unset or 'on': wallet transfers go gasless. 'off': the sending wallet pays gas in SUI. */
  STABLECOIN_GASLESS: opt(z.enum(['on', 'off'])),
  /* v2 Business Splash Wallet: who pays gas for its Move calls (register,
     rotate, membership, payments), which Sui's gasless lane does not cover.
     'operator': Splash's operator signer (KMS in production) sponsors them
     from its SUI address balance (lib/server/wallet-sponsor.ts). Unset or
     'off': no wallet transaction is built, and the request says why. */
  WALLET_GAS_SPONSOR: opt(z.enum(['operator', 'off'])),
  /* v2 Business Splash Wallet on mainnet (lib/server/wallet-network-gate.ts).
     Off: no wallet request is built on mainnet. On requires
     WALLET_HARDWARE_CHECK_REF, where the hardware 2-of-3 passkey check's
     evidence is recorded (docs/v2/phase2-business-wallet.md runbook), and
     production refuses to boot without it. */
  WALLET_MAINNET_ENABLED: flag('false'),
  WALLET_HARDWARE_CHECK_REF: opt(str.regex(/^docs\/[A-Za-z0-9._/-]+\.md#[A-Za-z0-9_-]+$/, 'must name the evidence, e.g. docs/mainnet-checks-2026-10.md#wallet-2-of-3')),
  /** Chainalysis's free sanctions-screening API. Unset: wallet recipients
   *  are saved unscreened, and reach mainnet only through a named admin's
   *  attestation (lib/server/wallet-screening.ts). */
  CHAINALYSIS_SANCTIONS_API_KEY: opt(str.min(8)),
  /** The free sanctions-list check: Splash's own copy of OFAC's SDN list (lib/compliance/kyt.ts). Off unless true. */
  OFAC_SANCTIONS_LIST_ENABLED: flag('false'),
  /** Mainnet fullnode (gRPC-web) for the stablecoin lane, which is mainnet-only
   *  while the rest of the app may run on testnet — so it cannot share
   *  SUI_RPC_URL. Unset: Mysten's public mainnet fullnode. */
  SUI_MAINNET_RPC_URL: url,
  /** The Splash demo x402 seller (app/api/x402/demo) is paid here, in USDC on
   *  Sui mainnet. Unset: the demo seller answers 503. Use an address you
   *  control — paying it moves real USDC. */
  X402_DEMO_PAY_TO: suiAddress,
  /** Ondo has confirmed this deployment's businesses may hold USDY. Off: the
   *  treasury USDY quote is a preview (SANDBOX) — numbers, never a swap. */
  USDY_ONDO_ELIGIBILITY_CONFIRMED: flag('false'),
  MIN_USDC_FLOAT_MICRO: int(0),
  SPLASH_SETTLEMENT_COIN_TYPE: coinType,
  SPLASH_PEG_USDC_DEVIATION_PPM: int(0),
  SPLASH_PEG_USDT_DEVIATION_PPM: int(0),

  /* Settlement. lib/server/sui-settlement.ts. */
  SUI_SETTLEMENT_MODE: withDefault(z.enum(['auto', 'live', 'simulate']), 'auto'),
  /** Raw operator keys: development and testnet only. Production refuses
   *  both (WS4) — it signs through OPERATOR_KMS_KEY_ID. */
  OPERATOR_SUI_PRIVATE_KEY: privkey,
  SUI_SPONSOR_PRIVATE_KEY: privkey,
  /* WS4 operator custody. lib/server/operator-signer.ts, operator-balance.ts,
     operator-outflow-monitor.ts. The operator key lives in AWS KMS and never
     enters the process: these name it and say how to reach it. */
  /** The KMS key that signs as the operator: a key id, key ARN, alias, or
   *  multi-Region key id. Its public key must derive OPERATOR_SUI_ADDRESS. */
  OPERATOR_KMS_KEY_ID: opt(str.regex(KMS_KEY_ID, 'must be a KMS key id, key ARN, alias/… or mrk-… id')),
  AWS_REGION: opt(str.regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region such as ap-southeast-1')),
  /** 'role' (default): the machine's role — temporary credentials in the
   *  environment, the ECS/EKS container endpoint, or the EC2 instance
   *  profile. 'static': a long-lived key pair, for hosts AWS cannot issue a
   *  role to; scope it to kms:Sign + kms:GetPublicKey on this key only. */
  OPERATOR_KMS_CREDENTIALS: withDefault(z.enum(['role', 'static']), 'role'),
  /* Scheduled payer (v2 Phase 3, scheduled batches, "pay automatically within
     my limits"). lib/server/scheduled-payer-signer.ts. A SECOND KMS key,
     separate from the operator's gas-sponsor key (separation of duties): it
     signs only as the spender of an allowance the owners signed, holds no
     funds and no SUI. Unset in production, automatic payments are off and
     every run is handed back to "ask me first". Never a raw key. */
  SCHEDULED_PAYER_KMS_KEY_ID: opt(str.regex(KMS_KEY_ID, 'must be a KMS key id, key ARN, alias/… or mrk-… id')),
  /** The address the scheduled-payer KMS key derives; checked against its public key, and never the operator's or the sponsor's. */
  SCHEDULED_PAYER_SUI_ADDRESS: suiAddress,
  AWS_ACCESS_KEY_ID: optional,
  AWS_SECRET_ACCESS_KEY: optional,
  AWS_SESSION_TOKEN: optional,
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: optional,
  AWS_CONTAINER_CREDENTIALS_FULL_URI: url,
  AWS_CONTAINER_AUTHORIZATION_TOKEN: optional,
  /** Most the hot operator address should hold, in micro-USDC (USDC_TYPE).
   *  Above it, each settlement alerts with the excess to sweep to cold. A
   *  whole number, read as bigint. */
  OPERATOR_HOT_BALANCE_CEILING_MICRO: opt(str.regex(/^\d+$/, 'must be a whole number of micro-USDC')),
  /** Where operator custody alerts are POSTed (ceiling, top-up, outflow). */
  OPERATOR_ALERT_WEBHOOK_URL: httpsUrl,
  /** Sui GraphQL, read by the outflow monitor and the governance alert
   *  monitor. Unset: Mysten's public endpoint for SUI_NETWORK. */
  SUI_GRAPHQL_URL: url,
  /* v2 upgrade governance (brief 3.5). lib/server/governance-alert-monitor.ts
     reads the on-chain state of the canonical upgrade wrapper, the canonical
     compliance config (SPLASH_COMPLIANCE_CONFIG_ID) and the canonical fee
     config (SPLASH_FEE_CONFIG_ID), and tells every business owner when a core
     upgrade, a new governance owner, a registry addition, a fee schedule or a
     fee recipient is pending, and when one takes effect. It reads no event feed:
     `wrap` is public, so anyone can emit an UpgradeProposed from a wrapper of
     their own. These ids name the two objects, whose Move types the monitor
     checks on chain. Read from the environment only, never from
     data/contract-config.json, so a file staff can edit at runtime cannot
     widen what counts as canonical. Unset or mismatched, the cron answers 502
     rather than watch nothing. Core's original id is read from the wrapper's
     original_package; SPLASH_CORE_PACKAGE_ID is not read by the monitor. */
  /** The published, immutable splash_upgrade_delay package. */
  SPLASH_UPGRADE_DELAY_PACKAGE_ID: objectId,
  /** The one DelayedUpgradeCap that wraps splash_core's UpgradeCap. */
  SPLASH_UPGRADE_WRAPPER_ID: objectId,
  /** The 2-of-3 governance multisig. The staff console prepares the transaction that verifies businesses for it to
   *  sign, and refuses unless it owns the AdminCap (lib/server/governance-verify.ts). An address, never a key. */
  SPLASH_GOVERNANCE_ADDRESS: objectId,
  ENOKI_API_KEY: optional,
  SUI_PEG_UPDATE_GAS_BUDGET: int(10_000_000, 1),
  SUI_RECORD_SETTLEMENT_GAS_BUDGET: int(10_000_000, 1),
  SUI_COMPOSED_GAS_BUDGET: int(30_000_000, 1),
  SUI_AUDIT_ANCHOR_GAS_BUDGET: int(20_000_000, 1),
  SUI_KYB_VERIFY_GAS_BUDGET: int(20_000_000, 1),
  USE_MOCK_APIS: flag('false'),
  /* 'stablecoin' opens USDC on Sui only (lib/launch-scope-rules.ts): fiat,
     payout runs, treasury and Splash's own settlement answer 403, and the
     keys only they use stop being required. Default 'full'. */
  LAUNCH_SCOPE: withDefault(z.enum(['full', 'stablecoin']), 'full'),

  /* Zeke chain composition. lib/chain/compose.ts, lib/agent/oxwal.ts. */
  OXWAL_CHAIN_MODE: withDefault(z.enum(['mock', 'live']), 'mock'),
  OXWAL_SUI_SENDER: suiAddress,
  OXWAL_GAS_BUDGET: opt(z.coerce.number().int().min(1)),
  OXWAL_FORCE_LOCAL: flag('false'),
  OXWAL_OPERATOR_ROLE: withDefault(str, 'APPROVER'),

  /* Seal. The committee, threshold, package and policy live in a committed
     file — config/seal.<NODE_ENV>.json — loaded and validated by
     lib/server/seal-config.ts, which validateEnvAtBoot() runs so its twelve
     checks happen at boot. The seven keys below MOVED into that file: each
     is declared here only so that, if one is still set, boot fails and
     names it. Two sources for one setting is how Seal diverged. */
  SEAL_CONFIG_FILE: optional,
  SEAL_KEY_SERVER_ENDPOINTS: movedToSealFile,
  SEAL_KEY_SERVER_URLS: movedToSealFile,
  SEAL_KEY_SERVER_MODE: movedToSealFile,
  SEAL_THRESHOLD: movedToSealFile,
  SEAL_PACKAGE_ID: movedToSealFile,
  SEAL_POLICY_OBJECT_ID: movedToSealFile,
  SEAL_APPROVE_TARGET: movedToSealFile,
  /* What stays in env: operational and sensitive, not shared config. */
  SEAL_HEALTH_TIMEOUT_MS: int(10_000, 1),
  SEAL_ALERT_WEBHOOK_URL: httpsUrl,

  /* Walrus. lib/server/walrus.ts. Mocked when USE_MOCK_APIS or unset. */
  WALRUS_PUBLISHER_URL: url,
  WALRUS_AGGREGATOR_URL: url,

  /* Storage and data directory. */
  DATABASE_URL: opt(str.regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// URL')),
  DATABASE_POOL_MAX: int(10, 1),
  REDIS_URL: url,
  /* How many proxies sit in front of the app; the client address for rate
     limits is read that many places from the end of X-Forwarded-For
     (lib/server/rate-limit.ts). Default 1 (nginx on the Droplet). */
  TRUSTED_PROXY_HOPS: int(1, 0),
  /* A header the edge sets to the caller's address, read instead of
     X-Forwarded-For: `do-connecting-ip` on App Platform. Blank on the
     Droplet, where a caller could send it. */
  CLIENT_IP_HEADER: opt(str.regex(/^[A-Za-z0-9-]{1,64}$/, 'must be a header name, e.g. do-connecting-ip')),
  REDIS_TIMEOUT_MS: int(500, 1),
  SPLASH_DATA_DIR: optional,

  /* Sessions and staff auth. lib/server/customer-auth.ts, admin-auth.ts.
     The demo values are refused in production below. */
  CUSTOMER_SESSION_SECRET: optional,
  /* Removed with the single-credential login. Accounts are rows in `users`
     with a scrypt hash, so these two governed nothing after that — and a
     password sitting in an environment file that no longer decides anything
     is worse than none, because it reads as a control. Declared so a stale
     value fails boot by name. */
  CUSTOMER_EMAIL: removedFromEnv,
  CUSTOMER_PASSWORD: removedFromEnv,
  CUSTOMER_ORGANIZATION: optional,
  CUSTOMER_SELF_SIGNUP_ENABLED: flag('false'),
  CUSTOMER_RECOVERY_EMAIL: opt(str.email()),
  /* Email delivery. lib/auth/email-transport.ts. Verification links and
     password resets go through it, and a membership grant requires a
     verified mailbox, so without delivery nobody can be granted anything.
     `console` prints the link to the server log and is development only. */
  EMAIL_TRANSPORT: withDefault(z.enum(['console', 'resend']), 'console'),
  EMAIL_API_KEY: optional,
  EMAIL_FROM: opt(str.email()),
  ADMIN_SESSION_SECRET: optional,
  ADMIN_EMAIL: opt(str.email()),
  ADMIN_PASSWORD: optional,
  /* `on` brings the shared staff login back after the first two people have their own
     (lib/server/staff-accounts.ts). Only for the day nobody can sign in. */
  ADMIN_SHARED_LOGIN: optional,
  SPLASH_TOTP_SECRET: optional,
  KILLED_ENTITY_DOMAINS: optional,
  CRON_SECRET: optional,
  ALLOWED_ORIGINS: optional,
  NEXT_PUBLIC_APP_URL: withDefault(str.url(), 'http://localhost:3000'),
  NEXT_PUBLIC_SUPPORT_EMAIL: opt(str.email()),

  /* Continue with Google and Continue with Microsoft. lib/auth/zklogin.ts,
     app/api/auth/zklogin/route.ts, docs/SIGN-IN-GOOGLE-MICROSOFT.md. Either
     client id may be set alone. Both are decided once per environment and
     never changed after people have signed in: Google's is part of address
     derivation, and Microsoft gives a person a different id per client id. The
     salt is Google's too: a whole number below 2^128, never changed. */
  FEATURE_ZKLOGIN: flag('false'),
  ZKLOGIN_GOOGLE_CLIENT_ID: optional,
  ZKLOGIN_MICROSOFT_CLIENT_ID: optional,
  ZKLOGIN_USER_SALT: optional,

  /**
   * WebAuthn relying-party id. A credential is bound to it and the browser
   * will not offer it on any other host, so a passkey enrolled on localhost
   * cannot be used on v1.splashz.xyz. Decided once per environment; changing
   * it after anyone has enrolled orphans every existing credential.
   *
   * Deliberately configuration rather than derived from the request Host —
   * an attacker who could influence that header could otherwise enrol a
   * credential under an rpId they control.
   */
  PASSKEY_RP_ID: optional,

  /* KYB and compliance. lib/compliance/*. */
  FEATURE_KYB_GATE: flag('false'),
  /* Splashz's own company check (lib/compliance/own-kyb.ts). Always on in USDC-only
     production, where 'false' is refused at boot. */
  FEATURE_OWN_KYB: opt(z.enum(['true', 'false'])),
  /* 32 bytes (64 hex characters or base64) that seal the company check's documents,
     ID numbers and birth dates. Keep a copy: without it they cannot be read. */
  KYB_DOCUMENT_KEY: optional,
  SUMSUB_APP_TOKEN: optional,
  SUMSUB_SECRET_KEY: optional,
  SUMSUB_LEVEL_NAME: withDefault(str, 'splash-kyb'),
  SUMSUB_BASE_URL: withDefault(str.url(), 'https://api.sumsub.com'),
  DEFAULT_KYC_TIER: int(1, 0),
  KYB_TIER1_MAX_USD: int(50_000),
  KYB_TIER2_MAX_USD: int(250_000),
  KYB_TIER3_MAX_USD: int(1_000_000),
  AML_REVIEW_THRESHOLD_USD: int(10_000),
  RAIL_MAX_ACH_USD: int(1_000_000),
  RAIL_MAX_WIRE_USD: int(1_000_000),
  RAIL_MAX_FPX_USD: int(250_000),
  RAIL_MAX_AIRWALLEX_USD: int(1_000_000),
  MIN_SETTLEMENT_USD: opt(z.coerce.number().min(0)),
  LEGAL_APPROVED: flag('false'),

  /* Quotes, fees, corridors. lib/server/quote.ts, pdax.ts, operations.ts. */
  PLATFORM_FEE_BPS: opt(z.coerce.number().int().min(0).max(200)),
  FIXED_FEE_CENTS: int(0),
  QUOTE_TTL_SECONDS: int(30, 1),
  FUNDING_DISCOUNT_BPS: int(0),
  PHP_PER_USDC: num(56.5),
  MYR_TO_USD_RATE: opt(z.coerce.number().positive()),
  FALLBACK_MYR_USD_RATE: opt(z.coerce.number().positive()),
  RATE_HOLD_HOURS: int(48, 1),
  NEXT_PUBLIC_DEMO_MODE: flag('false'),
  NEXT_PUBLIC_STORED_BALANCE_CORRIDORS: optional,
  STORED_BALANCE_CORRIDORS: optional,
  SWEEP_ACCOUNT_ENABLED: withDefault(z.enum(['true', 'false']), 'true').transform((v) => v !== 'false'),
  TREASURY_EXECUTION_ENABLED: flag('false'),
  COMPOSED_TREASURY_ALLOCATION_BPS: int(100, 0),
  MAYBANK_INTERCOMPANY_ENABLED: flag('true'),

  /* Funding rails and providers. lib/server/funding-*.ts,
     lib/funding/registry.ts. */
  CARD_FUNDING_ENABLED: flag('false'),
  FEATURE_DUAL_FUNDING: flag('true'),
  /* Subscription billing (Amendment A1 §6; lib/server/subscription-billing.ts).
     OFF: built and tested, not enabled. While off, every billing route and
     the billing cron answer 404 and nothing reads or writes the billing
     tables; a business with a live plan can still cancel it. No payment ever
     waits on billing. SPLASH_FINANCE_ADDRESS is the Splash finance multisig,
     the only spender a billing allowance may name, and only while it is the
     on-chain FeeConfig's fee recipient (a proven multisig). */
  FEATURE_SUBSCRIPTION_BILLING: flag('false'),
  SPLASH_FINANCE_ADDRESS: suiAddress,
  CARD_FUNDING_SURCHARGE_BPS: int(290),
  STRIPE_SECRET_KEY: optional,
  AIRWALLEX_API_KEY: optional,
  FUNDING_WEBHOOK_SECRET: optional,
  FUNDING_DEPOSIT_DERIVATION_SECRET: optional,
  FUNDING_CCTP_DEPOSIT_ADDRESSES_JSON: opt(str.refine((s) => { try { return typeof JSON.parse(s) === 'object'; } catch { return false; } }, 'must be a JSON object')),
  FUNDING_DEX_QUOTES_JSON: opt(str.refine((s) => { try { JSON.parse(s); return true; } catch { return false; } }, 'must be valid JSON')),
  FUNDING_SELF_CUSTODY_STAGED_LIMIT_USD: int(10_000),
  FUNDING_ASSET_USDC_ENABLED: flag('true'),
  FUNDING_ASSET_USDT_ENABLED: flag('false'),
  FUNDING_ASSET_USDSUI_ENABLED: flag('true'),
  FUNDING_RAIL_SUI_NATIVE_ENABLED: flag('true'),
  FUNDING_RAIL_CCTP_ENABLED: flag('true'),
  FUNDING_CCTP_ETHEREUM_ENABLED: flag('false'),
  FUNDING_CCTP_BASE_ENABLED: flag('false'),
  FUNDING_CCTP_ARBITRUM_ENABLED: flag('false'),
  FUNDING_CCTP_SOLANA_ENABLED: flag('false'),
  /** Other coins by NEAR Intents 1Click (lib/server/funding-near.ts): off unless true.
   *  In production the route refuses without the partner key. */
  FUNDING_NEAR_INTENTS_ENABLED: flag('false'),
  NEAR_INTENTS_API_KEY: optional,
  /** Emails that may open the developer page /dev/confidential-check, comma-separated. Blank: nobody. Production answers 404 whatever is here. */
  CONFIDENTIAL_CHECK_ALLOWED_EMAILS: optional,
  NEAR_INTENTS_API_URL: httpsUrl,
  /** Where the paying wallet of such a top-up is read (lib/server/funding-near-origin.ts). Public nodes when unset. */
  TRON_API_URL: httpsUrl,
  TRONGRID_API_KEY: optional,
  SOLANA_RPC_URL: httpsUrl,
  /** Arbitrum's and Robinhood Chain's nodes; each chain's own public node when unset (lib/funding/near-origins.ts). Set a paid provider at volume. */
  ARBITRUM_RPC_URL: httpsUrl,
  ROBINHOOD_CHAIN_RPC_URL: httpsUrl,
  /** BNB Chain (BSC, chain id 56) as a NEAR Intents origin: USDT, USDC and BNB. Off unless true, and only with
   *  FUNDING_NEAR_INTENTS_ENABLED; offered once the route's token list confirms its asset ids (lib/server/funding-near.ts). */
  FUNDING_NEAR_BSC_ENABLED: flag('false'),
  /** BNB Chain's node; its public dataseed node when unset (lib/funding/near-origins.ts). Set a paid provider at volume. */
  BSC_RPC_URL: httpsUrl,
  /** How many blocks deep a BNB Chain payment must be, as well as at or below the node's finalized block, before its payer is read. */
  BSC_CONFIRMATIONS: int(15, 1),
  /** Ethereum (chain id 1) as a NEAR Intents origin: ETH only. Off unless true, and only with FUNDING_NEAR_INTENTS_ENABLED;
   *  offered once the route's token list confirms its asset id. Its node is ETHEREUM_RPC_URL, below. */
  FUNDING_NEAR_ETHEREUM_ENABLED: flag('false'),
  /** Blocks deep, beside the node's finalized block, which on Ethereum comes later (about 15 minutes). */
  ETHEREUM_CONFIRMATIONS: int(32, 1),
  /** Base (chain id 8453) as a NEAR Intents origin: USDC, ETH and WETH. Off unless true, and only with FUNDING_NEAR_INTENTS_ENABLED;
   *  offered once the route's token list confirms its asset ids. USDC on Base by Circle is another switch (FUNDING_CCTP_BASE_ENABLED). */
  FUNDING_NEAR_BASE_ENABLED: flag('false'),
  /** Base's node; its own public node when unset (lib/funding/near-origins.ts). Set a paid provider at volume. */
  BASE_RPC_URL: httpsUrl,
  /** Blocks deep, beside the node's finalized block, which on Base follows Ethereum's (about 20 minutes). */
  BASE_CONFIRMATIONS: int(20, 1),
  /** IDRX on Base, changed to USDC by the business in its own wallet through Li.Fi, then sent in as USDC on Base
   *  (lib/server/funding-idrx.ts). Off unless true, and only while the Base lane above is open. LIFI_API_KEY, below, is optional. */
  FUNDING_IDRX_ENABLED: flag('false'),
  /** MYRC on Arbitrum, changed the same way, then sent in as USDC on Arbitrum (lib/server/funding-myrc.ts). Off unless true,
   *  and only with FUNDING_NEAR_INTENTS_ENABLED: USDC on Arbitrum has no switch of its own there. */
  FUNDING_MYRC_ENABLED: flag('false'),
  /** The same for Arbitrum One (chain id 42161) and Robinhood Chain (4663): blocks deep, beside the node's finalized block. */
  ARBITRUM_CONFIRMATIONS: int(20, 1),
  ROBINHOOD_CHAIN_CONFIRMATIONS: int(20, 1),
  /** NEAR Intents top-ups (lib/server/wallet-funding.ts): one above this many USDC is held for a person to review,
   *  with the business's source-of-funds declaration. Blank: no hold for size. No default: Sky sets the number. */
  FUNDING_SOF_REVIEW_THRESHOLD_USDC: opt(str.regex(/^\d{1,12}(\.\d{1,6})?$/, 'must be an amount in USDC, up to six decimals')),
  /** The business's own receiving account at NEAR Intents (lib/server/funding-receiving.ts). Off unless true. */
  FUNDING_RECEIVING_ACCOUNT_ENABLED: flag('false'),
  NEAR_RPC_URL: httpsUrl,
  /** Splash's NEAR gas account (lib/server/near-relay.ts): a function-call key for intents.near / execute_intents only. Both unset = adding or removing passkeys is off. */
  NEAR_RELAYER_ACCOUNT_ID: optional,
  NEAR_RELAYER_PRIVATE_KEY: optional,
  FUNDING_PROVIDER_STRIPE_ENABLED: flag('true'),
  FUNDING_PROVIDER_AIRWALLEX_ENABLED: flag('true'),

  /* v2 §4.3, funding the Business Splash Wallet (lib/funding/providers.ts,
     swap-routes.ts, lib/compliance/kyt.ts). Every partner and route is a
     sandbox outside production; in production each refuses without its
     credentials and, until its API is wired, with them. None is required at
     boot: a missing key refuses at the request, never a build. */
  FUNDING_PROVIDER_HALLIDAY_ENABLED: flag('true'),
  FUNDING_PROVIDER_TRANSFI_ENABLED: flag('true'),
  /** Bridge is in talks (D7): stubbed and off. */
  FUNDING_PROVIDER_BRIDGE_ENABLED: flag('false'),
  HALLIDAY_API_KEY: optional,
  HALLIDAY_WEBHOOK_SECRET: optional,
  STRIPE_FUNDING_WEBHOOK_SECRET: optional,
  TRANSFI_API_KEY: optional,
  TRANSFI_WEBHOOK_SECRET: optional,
  BRIDGE_API_KEY: optional,
  BRIDGE_WEBHOOK_SECRET: optional,
  /** Transak (lib/funding/transak.ts): buy USDC on Sui by card, bank or local method in
   *  Transak's widget. Off unless true. Outside production it uses Transak staging; in
   *  production, Transak production, which also needs both base URLs below. */
  FUNDING_PROVIDER_TRANSAK_ENABLED: flag('false'),
  TRANSAK_API_KEY: optional,
  TRANSAK_API_SECRET: optional,
  TRANSAK_API_BASE_URL: httpsUrl,
  TRANSAK_GATEWAY_BASE_URL: httpsUrl,
  /** The sandbox partners' webhook secret, outside production only: random, at
   *  least 32 characters, and only read when FUNDING_SANDBOX_WEBHOOKS_ENABLED
   *  is true. There is no fallback secret. */
  FUNDING_SANDBOX_WEBHOOK_SECRET: optional,
  FUNDING_SANDBOX_WEBHOOKS_ENABLED: flag('false'),
  /** The Sui addresses each partner delivers USDC from (comma-separated, from
   *  the partner). A delivery from anywhere else is not the partner's. */
  FUNDING_PROVIDER_HALLIDAY_SUI_SENDERS: optional,
  FUNDING_PROVIDER_STRIPE_SUI_SENDERS: optional,
  FUNDING_PROVIDER_TRANSFI_SUI_SENDERS: optional,
  FUNDING_PROVIDER_BRIDGE_SUI_SENDERS: optional,
  FUNDING_PROVIDER_TRANSAK_SUI_SENDERS: optional,
  /** The HMAC key for bank-account fingerprints (random, at least 32
   *  characters); without it no bank account can be added. The previous
   *  keys (comma-separated) are still matched after a rotation. */
  FUNDING_SOURCE_FINGERPRINT_KEY: optional,
  FUNDING_SOURCE_FINGERPRINT_KEY_PREVIOUS: optional,
  FUNDING_SWAP_LIFI_ENABLED: flag('true'),
  FUNDING_SWAP_DEBRIDGE_ENABLED: flag('true'),
  /** Li.Fi's key: a higher request limit for its quotes (the IDRX and MYRC step). Read on the server only, never sent to a browser. */
  LIFI_API_KEY: optional,
  DEBRIDGE_API_KEY: optional,
  /** Elliptic (D8): deposit and recipient screening (lib/compliance/kyt.ts),
   *  its AML API's wallet exposure. Both or neither; the secret is the
   *  base64 one Elliptic issues. */
  ELLIPTIC_API_KEY: optional,
  ELLIPTIC_API_SECRET: optional,
  ELLIPTIC_BASE_URL: httpsUrl,
  /** Risk-score thresholds (0 to 10) compliance sets at contract; unset, the
   *  starting policy in lib/compliance/kyt.ts. */
  ELLIPTIC_REVIEW_SCORE: optional,
  ELLIPTIC_BLOCK_SCORE: optional,
  /** Sumsub's Travel Rule for payments to exchange recipients (v2 §4.6,
   *  lib/compliance/sumsub.ts). Off: production refuses the VASP message
   *  rather than pretend one was sent; the sender-declaration pack still
   *  works. Needs SUMSUB_APP_TOKEN and SUMSUB_SECRET_KEY. */
  SUMSUB_TRAVEL_RULE_ENABLED: flag('false'),
  /** Sumsub's SHA-1 webhook signature (its old default, used when the
   *  algorithm header is missing). Production refuses it unless this is on,
   *  for the switch-over to HMAC_SHA256_HEX only. */
  SUMSUB_WEBHOOK_ALLOW_SHA1: flag('false'),
  /** How old a recipient's CLEAR screening may be when a payment to it is
   *  opened or signed, in hours (1 to 720; default 24). Older is screened
   *  again, or refused (lib/server/kyt-screenings.ts). */
  KYT_SCREENING_MAX_AGE_HOURS: optional,

  /* v2 §4.4 and §4.5, payout partners and withdrawals to the business's own
     bank (lib/payouts/, lib/server/withdrawals.ts). A sandbox outside
     production; in production each route refuses without its credentials
     and, until its API is wired, with them. None is required at boot. */
  PAYOUT_PARTNER_HATA_FIUU_ENABLED: flag('true'),
  PAYOUT_PARTNER_PDAX_ENABLED: flag('true'),
  PAYOUT_PARTNER_DURIANPAY_ENABLED: flag('true'),
  PAYOUT_PARTNER_CCTP_WALLET_ENABLED: flag('true'),
  /** Paying a supplier on BNB Chain (chain id 56) through NEAR Intents 1Click (lib/payouts/near-bsc.ts,
   *  lib/server/bsc-payouts.ts). Off unless true. In production it refuses without NEAR_INTENTS_API_KEY. */
  PAYOUT_NEAR_BSC_ENABLED: flag('false'),
  /** How long such a payout's price stands, in minutes: Splash's own deadline, after which nothing is sent and
   *  the payout is priced again. 5 to 1440; default 1440 (a day, the longest a signing request stays open). */
  PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES: int(1440, 5),
  HATA_API_KEY: optional,
  HATA_WEBHOOK_SECRET: optional,
  FIUU_MERCHANT_ID: optional,
  FIUU_VERIFY_KEY: optional,
  /** §4.5 supplier payouts. PH (lib/payouts/pdax.ts; PDAX_API_KEY is below). */
  PDAX_API_SECRET: optional,
  PDAX_WEBHOOK_SECRET: optional,
  /** ID, with the payout partner's exchange partner (lib/payouts/durianpay.ts). */
  DURIANPAY_API_KEY: optional,
  DURIANPAY_WEBHOOK_SECRET: optional,
  DURIANPAY_EXCHANGE_API_KEY: optional,
  /** Cross-chain USDC over CCTP V2 (lib/payouts/cctp-wallet.ts): Circle's
   *  attestation and fee API, and the registered bridge adapter's witness
   *  type. Without both the route refuses; with both it still refuses until
   *  a bridge adapter is registered on chain. */
  CCTP_IRIS_API_URL: url,
  CCTP_BRIDGE_ADAPTER_TYPE: optional,
  /** Reading a cross-chain payment's mint (lib/server/cross-chain-transfers.ts):
   *  JSON of https JSON-RPC URLs per CCTP chain, e.g. {"BASE":"https://…"}.
   *  A chain without one cannot be read, and its payment stays attested. */
  CCTP_MINT_RPC_URLS_JSON: optional,
  /** The sandbox payout partners' webhook secret, outside production only:
   *  random, at least 32 characters, read only when
   *  PAYOUT_SANDBOX_WEBHOOKS_ENABLED is true. No fallback secret. */
  PAYOUT_SANDBOX_WEBHOOK_SECRET: optional,
  PAYOUT_SANDBOX_WEBHOOKS_ENABLED: flag('false'),
  /** Seals withdrawal bank-account numbers at rest (AES-256-GCM; random, at
   *  least 32 characters). Without it no bank account can be added or paid. */
  WITHDRAWAL_ACCOUNT_KEY: optional,
  /** Rotation: the previous sealing key(s), comma-separated. They only open;
   *  a value opened with one is sealed again under WITHDRAWAL_ACCOUNT_KEY when
   *  next used. Clear it once nothing opens with it. */
  WITHDRAWAL_ACCOUNT_KEY_PREVIOUS: optional,
  /** splash_core's original (defining) package id, the type tag of the
   *  intent id a withdrawal instruction is keyed by. Required for withdrawals
   *  in production (no fallback). Outside production, unset falls back to
   *  SPLASH_CORE_PACKAGE_ID, which is the original until the first upgrade. */
  SPLASH_CORE_ORIGINAL_PACKAGE_ID: objectId,
  USDC_AVAILABLE_MICRO: opt(z.coerce.number().int().min(0)),
  USDT_AVAILABLE_MICRO: opt(z.coerce.number().int().min(0)),
  USDT_BUFFER_AGE_MS: int(0),

  /** Partners whose agreements are signed, by id (lib/partners/signed-partners.ts).
   *  Only these are named in shipped copy; everyone else is described by role.
   *  Empty by default, so a fresh deployment names nobody (brief §0.8, §3.9). */
  SIGNED_PARTNERS: opt(str.regex(/^[a-z]+(\s*,\s*[a-z]+)*$/, 'must be comma-separated partner ids, e.g. pdax,sumsub')),

  /* Payout and settlement partners. Mocked when USE_MOCK_APIS or unset. */
  PDAX_API_BASE_URL: url,
  PDAX_API_KEY: optional,
  LABUAN_API_BASE_URL: withDefault(str.url(), 'https://settlement.splash-labuan.internal'),
  LABUAN_API_KEY: optional,
  LABUAN_OTC_MIN_USD: int(10_000),
  DEEPBOOK_INDEXER_URL: url,
  DEEPBOOK_STABLE_PAIRS: optional,
  DEEPBOOK_TIMEOUT_MS: int(2_500, 1),
  DEEPBOOK_PEG_TOLERANCE_BPS: int(100, 0),

  /* Treasury and yield. lib/server/usdy.ts, treasury.ts, copilot.ts. */
  USDY_NET_APY_PCT: opt(z.coerce.number()),
  USDY_NAV_STALE_MS: int(6 * 60 * 60 * 1000, 1),
  USDY_REDEMPTION_USD: opt(z.coerce.number().min(0)),
  /* Ondo's USDY price oracle is read through this Ethereum node (lib/server/ondo-oracle.ts). */
  ETHEREUM_RPC_URL: url,
  USDY_ORACLE: opt(z.enum(['on', 'off'])),
  USDY_REDEMPTION_AS_OF: optional,
  /** The swap floor's slippage. One default (30), and no more than 100, which is
   *  MAX_SWAP_SLIPPAGE_BPS in lib/payments/treasury-usdy.ts (tests hold the two together). */
  USDY_SWAP_SLIPPAGE_BPS: withDefault(z.coerce.number().int().min(0).max(100), 30),
  USDY_SWAP_VENUE: withDefault(z.enum(['cetus', 'aftermath']), 'cetus'),
  USDY_WITHDRAWAL_DAYS: int(2, 0),
  /* Treasury in the business's own wallet (v2 D9, brief 5.7). */
  /** Swaps and redemptions from the business wallet may be handed to its
   *  signers. Off: Treasury quotes, and prepares nothing. On in production it
   *  still needs a live swap route (lib/server/treasury-swap-provider.ts),
   *  which this build does not have, so it refuses rather than pretend. */
  TREASURY_WALLET_SWAPS: flag('false'),
  /** The fund-manager referral section (eligibility questions, referral link,
   *  read-only holding). Off until legal signs off its wording (docs/MAINNET-CHECKLIST.md). */
  FEATURE_FUND_REFERRAL: flag('false'),
  /** The fund manager's referral page for eligible businesses. https only. */
  FUND_REFERRAL_URL: url,
  /** Tokenized stocks and ETFs (brief section 7, a later phase). Off: hidden. */
  FEATURE_ONDO_STOCKS: flag('false'),
  SPLASH_PROMO_APY_PCT: opt(z.coerce.number()),
  SPLASH_PROMO_UNTIL: optional,
  OPERATING_BUFFER_USD: int(5_000),
  BATCH_SAVED_BPS_PER_ROW: int(6),
  SPLASH_BUSINESS_TIMEZONE: withDefault(str, 'Asia/Singapore'),
  PROOF_TX_1: optional,
  PROOF_TX_2: optional,

  /* Copilot and memory. */
  ANTHROPIC_API_KEY: optional,
  /** Overrides lib/ai/model.ts. The old default here was a model id that does
   *  not exist, so every call threw and fell back to canned text. */
  ANTHROPIC_MODEL: withDefault(str, DEFAULT_COPILOT_MODEL),

  // WhatsApp approvals, through Twilio. All three are needed together —
  // `whatsappConfigured()` is false unless every one is set, because a
  // half-configured sender fails at the moment an approval is requested.
  TWILIO_ACCOUNT_SID: optional,
  TWILIO_AUTH_TOKEN: optional,
  /** The WhatsApp-enabled sender, E.164. */
  TWILIO_WHATSAPP_FROM: optional,
  /** The URL Twilio was configured to call. Twilio signs the URL it was
   *  given, which behind a proxy is not the URL the request arrives at — so
   *  signature verification uses this when set, and the request URL when not. */
  TWILIO_WEBHOOK_URL: optional,
  /** The Content SID (HX…) of an approved "verification code" template,
   *  `Your {{1}} code is {{2}}`. WhatsApp delivers a business-initiated message
   *  only as an approved template; free text reaches a number only within 24
   *  hours of it last messaging the sender. Unset: step-up codes go as free
   *  text (lib/server/whatsapp.ts sendWhatsAppCode). */
  TWILIO_WHATSAPP_CODE_CONTENT_SID: opt(str.regex(/^HX[0-9a-fA-F]{32}$/, 'must be a Twilio Content SID (HX + 32 hex)')),

  /** Signs Sumsub's inbound webhooks. Without it the KYB verdict endpoint
   *  refuses every request, which is the correct direction: an unverified
   *  webhook could launder an unchecked business into the state a human
   *  signs off on the basis that a provider already checked it. */
  SUMSUB_WEBHOOK_SECRET: optional,
  MEMWAL_PRIVATE_KEY: optional,
  MEMWAL_ACCOUNT_ID: objectId,
  MEMWAL_SERVER_URL: url,
  MEMWAL_NAMESPACE: optional,
});

export type Env = z.infer<typeof envSchema>;

/** Every declared key. scripts/check-env-reads.mjs compares reads to this. */
export const ENV_KEYS: readonly string[] = Object.keys(envSchema.shape);

/** Keys read by dynamic name. lib/auth/totp.ts reads
 *  `SPLASH_TOTP_SECRET_${ACCOUNT}` for per-tenant secrets; lib/chain/compose.ts
 *  reads `OXWAL_MOVE_TARGET_${KIND}` for per-proposal-kind Move targets. */
export const ENV_KEY_PREFIXES: readonly string[] = ['SPLASH_TOTP_SECRET_', 'OXWAL_MOVE_TARGET_'];

/* ── Production rules ─────────────────────────────────────────────────── */

/** The values .env.example ships for local demo. Never acceptable in prod. */
const DEMO_VALUES: Partial<Record<keyof Env, string[]>> = {
  ADMIN_PASSWORD: ['splash-admin-demo'],
};

type Issue = { key: string; message: string };

/** What a signed session needs to be worth signing. */
const SESSION_SECRET_MIN = 32;

/** Does this connection string make the database prove who it is? */
function verifiesDatabaseCertificate(url: string): boolean {
  try {
    const query = new URL(url).searchParams;
    const mode = query.get('sslmode');
    // pg 8 checks the certificate for `require` too, unless libpq's own reading of it was asked for.
    return mode === 'verify-full' || mode === 'verify-ca' || (mode === 'require' && query.get('uselibpqcompat') !== 'true');
  } catch {
    return false;
  }
}

function productionIssues(env: Env): Issue[] {
  const issues: Issue[] = [];
  const need = (key: keyof Env, why: string) => {
    if (env[key] === undefined || env[key] === '') issues.push({ key, message: `required in production — ${why}` });
  };
  const notDemo = (key: keyof Env) => {
    const v = env[key];
    if (typeof v === 'string' && DEMO_VALUES[key]?.includes(v)) {
      issues.push({ key, message: `is the demo value from .env.example; set a real one` });
    }
  };

  /* Unconditional: what the app cannot run safely without. */
  need('CUSTOMER_SESSION_SECRET', 'sessions would be signed with nothing');
  need('ADMIN_SESSION_SECRET', 'staff sessions would be signed with nothing, and lib/server/seal.ts falls back to a hard-coded dev key');
  need('CRON_SECRET', 'every /api/cron route would accept any caller');
  need('DATABASE_URL', 'authority and persistence require Postgres');
  // A short session secret can be guessed, and every session is signed with it.
  for (const key of ['CUSTOMER_SESSION_SECRET', 'ADMIN_SESSION_SECRET'] as const) {
    const secret = env[key];
    if (secret && secret.length < SESSION_SECRET_MIN) {
      issues.push({ key, message: `must be at least ${SESSION_SECRET_MIN} characters` });
    }
  }
  // Without this the database certificate is not checked (lib/db/client.ts), and anyone on the path could answer as the database.
  if (env.DATABASE_URL && !verifiesDatabaseCertificate(env.DATABASE_URL)) {
    issues.push({ key: 'DATABASE_URL', message: 'must carry sslmode=verify-full (or require), so the database certificate is checked; add sslrootcert=<CA file> when the host signs with its own CA (docs/DEPLOY-DIGITALOCEAN.md)' });
  }
  need('SPLASH_PACKAGE_ID', 'nothing can be composed against 0x0');
  notDemo('ADMIN_PASSWORD');
  if (!env.NEXT_PUBLIC_APP_URL.startsWith('https://')) {
    issues.push({ key: 'NEXT_PUBLIC_APP_URL', message: 'must be https in production' });
  }
  if (env.USDC_TYPE === '0x2::sui::SUI') {
    issues.push({ key: 'USDC_TYPE', message: 'is the development stand-in (native SUI); set the real USDC coin type' });
  }

  /* v2 (D11): splash_custody and splash_meter are retired from the mainnet
     path. App-bound allowances and address balances replace pooling and the
     spend meter, so a mainnet deployment that names the custody package or a
     payout delegation is configured for a path that no longer exists. The code
     stays, for testnet and for the record. */
  if (env.SUI_NETWORK === 'mainnet') {
    /* Review B4: a custody path nobody has proven fails closed. Business
       wallets on mainnet need the hardware 2-of-3 passkey check recorded
       first (lib/server/wallet-network-gate.ts). */
    if (env.WALLET_MAINNET_ENABLED && env.WALLET_HARDWARE_CHECK_REF === undefined) {
      issues.push({
        key: 'WALLET_HARDWARE_CHECK_REF',
        message: 'is unset while WALLET_MAINNET_ENABLED=true: business wallets go on mainnet only after the hardware 2-of-3 passkey check passes, and this names where its evidence is recorded',
      });
    }
    for (const key of ['SPLASH_CUSTODY_PACKAGE_ID', 'SPLASH_PAYOUT_DELEGATION_ID'] as const) {
      if (env[key] !== undefined) {
        issues.push({ key, message: 'names the retired custody path; splash_custody and splash_meter do not publish to mainnet in v2 (docs/v2/phase1-move-design.md §8) — remove it from the host' });
      }
    }
    /* D1 and D3: Splash holds no key to client funds and owns no account that
       receives client money. A funding session's deposit address was derived
       from the first key, so whoever holds it can rebuild the address's
       private key, or read from the second, an address the operator chose.
       On mainnet funding sessions give out no deposit address at all
       (lib/server/funding-sessions.ts), so either key configures a path that
       must not exist there. */
    if (env.FUNDING_DEPOSIT_DERIVATION_SECRET !== undefined) {
      issues.push({
        key: 'FUNDING_DEPOSIT_DERIVATION_SECRET',
        message: 'derives the private key of every Sui deposit address from a Splashz secret, so Splashz would hold a key to client funds (D1, D3); funding sessions give out no deposit address on mainnet — remove it from the host',
      });
    }
    if (env.FUNDING_CCTP_DEPOSIT_ADDRESSES_JSON !== undefined) {
      issues.push({
        key: 'FUNDING_CCTP_DEPOSIT_ADDRESSES_JSON',
        message: 'names CCTP deposit addresses the operator chose, an account between the business and its own wallet (D3); funding sessions give out no deposit address on mainnet — remove it from the host',
      });
    }
  }

  /* Email: a grant requires a verified mailbox, and verification is a link
     delivered to it. `console` only prints the link to the server log, so a
     production deployment on it can never verify anyone — and therefore
     never grant anyone anything. */
  if (env.EMAIL_TRANSPORT === 'console') {
    issues.push({
      key: 'EMAIL_TRANSPORT',
      message: 'is `console`, which only prints verification links to the server log; set `resend` — no account can be verified, and so none granted access, without delivery',
    });
  }
  if (env.EMAIL_TRANSPORT === 'resend') {
    need('EMAIL_API_KEY', 'EMAIL_TRANSPORT=resend');
    need('EMAIL_FROM', 'EMAIL_TRANSPORT=resend — the sender address');
  }

  /* Settlement: keys are required when settlement can actually move value.
     'auto' with mocks off resolves to live at runtime. */
  const settlementLive = env.SUI_SETTLEMENT_MODE === 'live' || (env.SUI_SETTLEMENT_MODE === 'auto' && !env.USE_MOCK_APIS);
  /* LAUNCH_SCOPE=stablecoin: USDC on Sui only. Every route that would settle,
     pay out or take fiat answers 403 (lib/server/launch-scope.ts), so the
     keys only those routes use are not required — and nothing may fake what
     the scope leaves out. A settlement caller that slipped past the guards
     still fails closed: 'auto' with mocks off and no key throws rather than
     simulating (lib/server/sui-settlement.ts, resolveSettlementExecution). */
  const stablecoinOnly = env.LAUNCH_SCOPE === 'stablecoin';
  /** Why the operator signer is required, when it is. Collected so the
   *  signer's keys are named once however many reasons there are. */
  let signerNeededBecause: string | undefined;
  if (stablecoinOnly) {
    const scoped = 'LAUNCH_SCOPE=stablecoin launches USDC on Sui only';
    if (env.USE_MOCK_APIS) issues.push({ key: 'USE_MOCK_APIS', message: `must be false: ${scoped}, and mocks would fake settlement` });
    if (env.NEXT_PUBLIC_DEMO_MODE) issues.push({ key: 'NEXT_PUBLIC_DEMO_MODE', message: `must be false: ${scoped}, and demo mode credits deposits nobody made` });
    if (env.CARD_FUNDING_ENABLED) issues.push({ key: 'CARD_FUNDING_ENABLED', message: `must be false: ${scoped}` });
    if (env.TREASURY_EXECUTION_ENABLED) issues.push({ key: 'TREASURY_EXECUTION_ENABLED', message: `must be false: ${scoped}` });
    if (env.SUI_SETTLEMENT_MODE === 'live') issues.push({ key: 'SUI_SETTLEMENT_MODE', message: `must not be live: ${scoped}` });
    // Staff approving a business's verification records it on Sui with the
    // operator key (lib/compliance/org-kyb.ts), and a verified business gets
    // the higher USDC limits, so this launch still needs the signer.
    signerNeededBecause ??= `${scoped}, and approving a business's verification records it on Sui`;
  }
  if (settlementLive && !stablecoinOnly) {
    signerNeededBecause ??= `SUI_SETTLEMENT_MODE=${env.SUI_SETTLEMENT_MODE} with mocks off means real signing`;
    need('SPLASH_TREASURY_ID', 'settlement records against the treasury object');
    need('USDC_TYPE', 'settlement needs the real coin type');
  }
  if (env.TREASURY_EXECUTION_ENABLED) {
    signerNeededBecause ??= 'TREASURY_EXECUTION_ENABLED moves treasury funds';
  }
  if (env.WALLET_GAS_SPONSOR === 'operator') {
    signerNeededBecause ??= 'WALLET_GAS_SPONSOR=operator sponsors gas for business wallet transactions';
  }

  /* WS4 — the operator signer is a KMS key, and only a KMS key. A raw key in
     a production environment is a key in the process, whether or not a code
     path still reads it, so its presence alone refuses boot. */
  for (const key of ['OPERATOR_SUI_PRIVATE_KEY', 'SUI_SPONSOR_PRIVATE_KEY'] as const) {
    if (env[key] !== undefined) {
      issues.push({ key, message: 'is a raw operator key, and production signs only through KMS — set OPERATOR_KMS_KEY_ID and remove this from the host (docs/OPERATOR-KEY-ROTATION.md)' });
    }
  }
  if (signerNeededBecause !== undefined || env.OPERATOR_KMS_KEY_ID !== undefined) {
    const why = signerNeededBecause ?? 'OPERATOR_KMS_KEY_ID is set';
    need('OPERATOR_KMS_KEY_ID', `${why} — the operator signs through AWS KMS`);
    need('AWS_REGION', "the KMS signer needs the key's region");
    need('OPERATOR_SUI_ADDRESS', 'the signer must be named so it can be checked against the KMS public key');
    need('OPERATOR_HOT_BALANCE_CEILING_MICRO', 'the hot operator wallet needs a ceiling above which the excess is swept to cold');
    if (env.OPERATOR_KMS_CREDENTIALS === 'static') {
      need('AWS_ACCESS_KEY_ID', 'OPERATOR_KMS_CREDENTIALS=static');
      need('AWS_SECRET_ACCESS_KEY', 'OPERATOR_KMS_CREDENTIALS=static');
    }
  }
  /* The scheduled payer is a second KMS key. If one is named, everything needed
     to check it is required, and it may not be the operator's key or address:
     the gas sponsor must never be able to pay, and the payer must never be
     able to sponsor. */
  if (env.SCHEDULED_PAYER_KMS_KEY_ID !== undefined) {
    need('AWS_REGION', "the scheduled payer's KMS signer needs the key's region");
    need('SCHEDULED_PAYER_SUI_ADDRESS', 'the scheduled payer must be named so it can be checked against its KMS public key');
    if (env.SCHEDULED_PAYER_KMS_KEY_ID === env.OPERATOR_KMS_KEY_ID) {
      issues.push({ key: 'SCHEDULED_PAYER_KMS_KEY_ID', message: 'is the operator key: the key that sponsors gas must not also be the key that pays (docs/KEY-POLICY.md, separation of duties)' });
    }
    if (env.SCHEDULED_PAYER_SUI_ADDRESS !== undefined && env.SCHEDULED_PAYER_SUI_ADDRESS.toLowerCase() === (env.OPERATOR_SUI_ADDRESS ?? '').toLowerCase()) {
      issues.push({ key: 'SCHEDULED_PAYER_SUI_ADDRESS', message: 'is the operator address: the gas sponsor and the scheduled payer must be different keys' });
    }
  } else if (env.SCHEDULED_PAYER_SUI_ADDRESS !== undefined) {
    issues.push({ key: 'SCHEDULED_PAYER_SUI_ADDRESS', message: 'is set without SCHEDULED_PAYER_KMS_KEY_ID: an address with no key behind it would be offered to owners as an allowance spender that can never pay' });
  }
  if (env.OXWAL_CHAIN_MODE === 'live') {
    need('OXWAL_SUI_SENDER', 'OXWAL_CHAIN_MODE=live composes real transactions');
  }

  /* Vendors: required when their feature is on. Mocks and demo mode make
     them optional, which is a posture decision recorded by those flags. */
  const vendorsLive = !env.USE_MOCK_APIS && !env.NEXT_PUBLIC_DEMO_MODE && !stablecoinOnly;
  if (vendorsLive) {
    need('PDAX_API_KEY', 'PHP payout is live (USE_MOCK_APIS and NEXT_PUBLIC_DEMO_MODE are both off)');
    need('WALRUS_PUBLISHER_URL', 'audit proofs are live');
    need('WALRUS_AGGREGATOR_URL', 'audit proofs are live');
    // Not ENOKI_API_KEY: nothing calls Enoki. USDC transfers carry no gas
    // (lib/payments/stablecoin-lane.ts, Gas) and settlement pays its own.
  }
  if (stablecoinOnly) {
    // Every payment writes a sealed record to Walrus first, and is refused without one (lib/server/payment-record.ts).
    need('WALRUS_PUBLISHER_URL', 'every payment stores its sealed record on Walrus before it is sent');
    need('WALRUS_AGGREGATOR_URL', 'every payment record must be readable again from Walrus');
    // With no screening there is no verdict, and every payment and deposit is held (lib/compliance/kyt.ts).
    const paidScreening = Boolean(env.CHAINALYSIS_SANCTIONS_API_KEY) || Boolean(env.ELLIPTIC_API_KEY && env.ELLIPTIC_API_SECRET);
    if (!env.OFAC_SANCTIONS_LIST_ENABLED && !paidScreening) {
      issues.push({ key: 'OFAC_SANCTIONS_LIST_ENABLED', message: 'no screening is set: set OFAC_SANCTIONS_LIST_ENABLED=true (free), or a paid key (CHAINALYSIS_SANCTIONS_API_KEY, or ELLIPTIC_API_KEY with ELLIPTIC_API_SECRET)' });
    }
  }
  if (env.CARD_FUNDING_ENABLED || (vendorsLive && env.FUNDING_PROVIDER_STRIPE_ENABLED)) {
    need('STRIPE_SECRET_KEY', env.CARD_FUNDING_ENABLED ? 'CARD_FUNDING_ENABLED=true' : 'Stripe funding is enabled and mocks are off');
  }
  if (vendorsLive && env.FUNDING_PROVIDER_AIRWALLEX_ENABLED) need('AIRWALLEX_API_KEY', 'Airwallex funding is enabled and mocks are off');
  if (env.SUMSUB_TRAVEL_RULE_ENABLED) {
    need('SUMSUB_APP_TOKEN', 'SUMSUB_TRAVEL_RULE_ENABLED=true');
    need('SUMSUB_SECRET_KEY', 'SUMSUB_TRAVEL_RULE_ENABLED=true');
  }
  if (env.FEATURE_FUND_REFERRAL) {
    need('FUND_REFERRAL_URL', 'FEATURE_FUND_REFERRAL=true shows eligible businesses a referral link');
  }
  const ownCheck = ownKybOn({
    NODE_ENV: env.NODE_ENV,
    LAUNCH_SCOPE: env.LAUNCH_SCOPE,
    FEATURE_OWN_KYB: env.FEATURE_OWN_KYB,
    FEATURE_KYB_GATE: env.FEATURE_KYB_GATE ? 'true' : 'false',
  });
  if (stablecoinOnly && env.FEATURE_OWN_KYB === 'false') {
    issues.push({ key: 'FEATURE_OWN_KYB', message: 'must not be false: LAUNCH_SCOPE=stablecoin checks every company before it can move money' });
  }
  if (ownCheck && !parseKybDocumentKey(env.KYB_DOCUMENT_KEY)) {
    issues.push({ key: 'KYB_DOCUMENT_KEY', message: 'must be 32 bytes (64 hex characters or base64): the company check is on and seals documents with it' });
  }
  // Sumsub is required only when the gate runs without the own check. With the
  // own check on it is an extra, and one key without the other is a mistake.
  if (env.FEATURE_KYB_GATE && (!ownCheck || env.SUMSUB_APP_TOKEN || env.SUMSUB_SECRET_KEY)) {
    need('SUMSUB_APP_TOKEN', 'FEATURE_KYB_GATE=true');
    need('SUMSUB_SECRET_KEY', 'FEATURE_KYB_GATE=true');
  }
  if (env.FEATURE_ZKLOGIN) {
    if (!env.ZKLOGIN_GOOGLE_CLIENT_ID && !env.ZKLOGIN_MICROSOFT_CLIENT_ID) {
      issues.push({
        key: 'ZKLOGIN_GOOGLE_CLIENT_ID',
        message: 'required when FEATURE_ZKLOGIN=true: set ZKLOGIN_GOOGLE_CLIENT_ID, ZKLOGIN_MICROSOFT_CLIENT_ID, or both (docs/SIGN-IN-GOOGLE-MICROSOFT.md)',
      });
    }
    if (env.ZKLOGIN_GOOGLE_CLIENT_ID) {
      need('ZKLOGIN_USER_SALT', 'ZKLOGIN_GOOGLE_CLIENT_ID is set: every Google person\'s Sui address is made from it, so make it once and never change it');
      // The same shape lib/auth/zklogin.ts userSaltProblem reads.
      if (env.ZKLOGIN_USER_SALT && !/^(?:\d+|0x[0-9a-fA-F]+)$/.test(env.ZKLOGIN_USER_SALT)) {
        issues.push({ key: 'ZKLOGIN_USER_SALT', message: 'must be a whole number, digits only (docs/SIGN-IN-GOOGLE-MICROSOFT.md)' });
      }
    }
  }
  if ((env.MEMWAL_PRIVATE_KEY === undefined) !== (env.MEMWAL_ACCOUNT_ID === undefined)) {
    issues.push({ key: 'MEMWAL_PRIVATE_KEY', message: 'MEMWAL_PRIVATE_KEY and MEMWAL_ACCOUNT_ID must be set together or not at all' });
  }

  return issues;
}

/* ── Entry points ─────────────────────────────────────────────────────── */

export class EnvValidationError extends Error {
  readonly issues: Issue[];

  constructor(issues: Issue[], mode: string) {
    super(
      `Environment is invalid for NODE_ENV=${mode} — ${issues.length} problem${issues.length === 1 ? '' : 's'}:\n` +
        issues.map((i) => `  ${i.key}: ${i.message}`).join('\n') +
        '\n\nEvery variable is declared in lib/env.ts. Run `npm run doctor` for a full table.',
    );
    this.issues = issues;
    this.name = 'EnvValidationError';
  }
}

/**
 * Validate a raw environment. Pure: takes the object, returns the typed env
 * or throws EnvValidationError naming every problem. Tests call this with
 * literal objects; the boot path calls it with process.env.
 */
export function parseEnv(raw: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(raw);
  const mode = raw.NODE_ENV ?? 'development';
  const issues: Issue[] = [];

  if (!result.success) {
    for (const issue of result.error.issues) {
      issues.push({ key: issue.path.map(String).join('.') || '(root)', message: issue.message });
    }
  }
  if (mode === 'production' && result.success) {
    issues.push(...productionIssues(result.data));
  }
  if (issues.length) throw new EnvValidationError(issues, mode);
  return result.data as Env;
}

let cached: Env | undefined;

/** The validated environment. Memoised; first call validates. */
export function getEnv(): Env {
  return (cached ??= parseEnv(process.env));
}

/**
 * The USDC launch seals a record of every payment, so production needs a real
 * Seal committee: without one the first payment is refused, so say it at start.
 */
export function sealIssues(env: Pick<Env, 'NODE_ENV' | 'LAUNCH_SCOPE'>, seal: { configured: boolean; source: string }): Issue[] {
  if (env.NODE_ENV !== 'production' || env.LAUNCH_SCOPE !== 'stablecoin' || seal.configured) return [];
  return [{ key: 'SEAL_CONFIG_FILE', message: `${seal.source} names no Seal committee: fill packageId, policyObjectId and servers in config/seal.production.json (config/README.md). Every payment is refused without it.` }];
}

/**
 * Boot-time check. Called from instrumentation.ts before anything else so a
 * bad environment refuses to start rather than failing on the first request
 * that happens to touch the bad key. Also runs the Seal loader, whose twelve
 * request-time throws become boot-time ones.
 */
export async function validateEnvAtBoot(): Promise<Env> {
  const env = getEnv();
  const { getSealConfig } = await import('./server/seal-config.ts');
  let seal: ReturnType<typeof getSealConfig>;
  try {
    seal = getSealConfig();
  } catch (error) {
    throw new EnvValidationError(
      [{ key: 'SEAL_*', message: error instanceof Error ? error.message : String(error) }],
      env.NODE_ENV,
    );
  }
  const issues = sealIssues(env, seal);
  if (issues.length) throw new EnvValidationError(issues, env.NODE_ENV);
  return env;
}
