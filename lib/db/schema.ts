import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * W1 — persistence & state: the single relational source of truth.
 *
 * Rules (from the mainnet readiness prompt):
 * - Every money column is BIGINT MINOR UNITS plus a currency code — never
 *   numeric/float. Display formatting happens at the edge, never here.
 * - Every table carries created_at/updated_at.
 * - FX rates are `numeric` (exact decimal, surfaces as string in JS) — a
 *   rate is a ratio, not money.
 * - Redis stays cache/rate-limit only; nothing here ever lives only there.
 *
 * Host: DigitalOcean Managed PostgreSQL (0xSky decision 2026-07-18) —
 * daily backups + PITR come with the managed cluster; see docs/W1-BACKUPS.md.
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const userRole = pgEnum('user_role', ['maker', 'checker', 'admin', 'viewer']);
export const kybStatus = pgEnum('kyb_status', ['none', 'pending', 'basic', 'full', 'rejected']);
export const intentState = pgEnum('intent_state', [
  'AUTHORIZED', 'DEPOSIT_CONFIRMED', 'EXCHANGING', 'EXCHANGED', 'QUEUED', 'SETTLING', 'SETTLED',
  'SWEEPING', 'DISBURSED', 'CREDITED', 'FAILED', 'REFUNDING', 'REFUNDED', 'OPS_HOLD', 'COMPLIANCE_HOLD',
]);
/** Individual or business. FATF R.16 requires different identifying data for each. */
export const beneficiaryType = pgEnum('beneficiary_type', ['INDIVIDUAL', 'BUSINESS']);

/**
 * The identifier a corridor's banking system actually routes on.
 *
 * Not cosmetic: PH clears on a bank code through PESONet/InstaPay, the EU and
 * UK on IBAN, GB domestic on sort code, and most of ASEAN on SWIFT plus a
 * local account number. A beneficiary row that stores only "account number"
 * cannot be paid in most of these corridors, which is the state this replaces.
 */
export const bankIdScheme = pgEnum('bank_id_scheme', [
  'SWIFT_BIC',
  'IBAN',
  'LOCAL_BANK_CODE',
  'GB_SORT_CODE',
  'US_ROUTING_ABA',
  'AU_BSB',
  'IN_IFSC',
  'PROXY_ID',
]);

export const screeningVerdict = pgEnum('screening_verdict', ['CLEAR', 'REVIEW', 'BLOCK', 'ERROR', 'ATTESTED']);
export const webhookStatus = pgEnum('webhook_status', ['RECEIVED', 'PROCESSED', 'FAILED', 'SKIPPED']);

export const organizations = pgTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  legalName: text('legal_name'),

  // ── The payer's own half of FATF R.16 ─────────────────────────────────
  // Migration 0006 gave `suppliers` the whole beneficiary side and the
  // originator nothing, so a complete travel-rule record could not be
  // produced however carefully the beneficiary was filled in. Org-level
  // facts, established once at KYB and reused by every payment.
  /** SSM, UEN, ACRA, DTI, NPWP — the identifier a business normally has. */
  registrationNumber: text('registration_number'),
  addressLine1: text('address_line1'),
  addressLine2: text('address_line2'),
  addressCity: text('address_city'),
  addressState: text('address_state'),
  addressPostalCode: text('address_postal_code'),
  /** ISO 3166-1 alpha-2. */
  addressCountry: text('address_country'),

  kybStatus: kybStatus('kyb_status').notNull().default('none'),
  kybTier: text('kyb_tier'),
  /** Wallet spec §3 — the accountable onboarding lifecycle:
   *  REGISTERED → KYB_SUBMITTED → KYB_PROVIDER_APPROVED → KYB_ADMIN_APPROVED →
   *  ACTIVE, plus REJECTED / SUSPENDED. Money movement unlocks only at ACTIVE.
   *
   *  Text, not a pgEnum, deliberately: lib/compliance/kyb-state.ts is the
   *  authority on legal transitions (same rationale as proposals.status), and a
   *  text column means adding a state is a code change, not an ALTER TYPE
   *  migration. The coarse `kyb_status` enum above is left untouched. */
  kybLifecycle: text('kyb_lifecycle').notNull().default('REGISTERED'),
  /** Onboarding — how this workspace said it will use Splash: 'pay',
   *  'collect' or 'treasury'. Null until chosen; presentation only. It
   *  tailors which setup steps are emphasised and NOTHING else — the KYB
   *  lifecycle above stays the single authority on what may move money. */
  intent: text('intent'),
  /** Wallet spec §2.3 — the org's on-chain BusinessAccount object id. Null
   *  until the founder opens the account with their passkey (submit_application,
   *  lib/server/business-account-opening.ts); set once, never replaced. Whether
   *  Splash has marked it verified is read from the chain (is_verified), not here. */
  suiBusinessAccountId: text('sui_business_account_id'),
  /** Money in and money out only with wallets the business saved and proved (0106). On for every business; no route turns it off. */
  savedWalletsOnly: boolean('saved_wallets_only').notNull().default(true),
  /**
   * The business's choice (owners only; migration 0084): may a person's name go to an exchange in the details of a payment they
   * sent? On by default. Off: the exchange is told "Sent by COMPANY NAME" and no name or title. Changes only what the exchange is told
   * and what the confirmation shows; the audit proof is not affected (lib/server/exchange-names.ts).
   */
  shareNamesWithExchange: boolean('share_names_with_exchange').notNull().default(true),
  ...timestamps,
});

/**
 * A person. Identity only.
 *
 * This table used to carry `org_id` and `role` directly, which made every row
 * simultaneously an identity and a membership — so a user could not exist
 * without belonging to an organisation with a role. That is what made the auth
 * bypass structural rather than a slip: signup needed a row, a row needed a
 * role, and the role it got was one that can approve payments.
 *
 * Membership is its own table now. A user with no membership row is exactly
 * what signup produces: able to log in, able to see an empty workspace, and
 * able to authorise nothing.
 */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  /**
   * scrypt, formatted by lib/auth/password.ts. Nullable because an identity
   * can exist without one — an invited user before they set a password, or a
   * zkLogin identity that never has one at all.
   */
  passwordHash: text('password_hash'),
  /** Null until the address is proven. Not a boolean: when it happened is the
   *  auditable fact, and `true` cannot answer that. */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /**
   * Bumped whenever the credentials that mint a session change: a password
   * set through verification or reset, and the verification itself. A
   * session carries the version it was minted under, and a reader that finds
   * a different number treats the session as absent. That is how "the
   * mailbox owner verifies and every earlier session dies" is enforced
   * without a session table to sweep.
   */
  credentialVersion: integer('credential_version').notNull().default(1),
  ...timestamps,
}, (table) => [
  uniqueIndex('users_email_unique').on(table.email),
]);

/**
 * Single-use, hashed, expiring tokens that prove a mailbox.
 *
 * Only the SHA-256 of the token is stored; the token itself exists in the
 * link and nowhere else, so a copy of this table cannot be turned into
 * links. `purpose` says what opening the link earns — `verify_email` or
 * `reset_password` — and lib/auth/email-verification.ts is the authority on
 * the values; a token issued for one purpose is refused for the other.
 * `used_at` makes each row single use: consuming a token is one UPDATE that
 * both checks and sets it, so two requests racing on the same link cannot
 * both win.
 */
export const emailVerificationTokens = pgTable('email_verification_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  purpose: text('purpose').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('email_verification_tokens_hash_unique').on(table.tokenHash),
  index('email_verification_tokens_user_idx').on(table.userId),
]);

/**
 * Hits against a named rate-limit bucket, for lib/server/rate-limit.ts.
 *
 * `bucket` names the rule (`signup:ip`, `verify-resend:email`,
 * `login-failure:email`, …) and `key` is the thing being limited within it.
 * In Postgres, not Redis: a limit that evaporates when a cache restarts is a
 * pause, not a limit. Rows are pruned by the limiter as it reads them.
 */
export const rateLimitHits = pgTable('rate_limit_hits', {
  id: text('id').primaryKey(),
  bucket: text('bucket').notNull(),
  key: text('key').notNull(),
  hitAt: timestamp('hit_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('rate_limit_hits_bucket_key_idx').on(table.bucket, table.key, table.hitAt),
]);

/**
 * Who belongs to which organisation, and as what.
 *
 * There is deliberately no default role. Drizzle would accept
 * `.default('viewer')` and the previous schema did exactly that, which means
 * an insert that forgets the role still produces a member. Every membership
 * here states its role, or the insert fails.
 *
 * A row in this table is a grant. Nothing creates one implicitly: not signup,
 * not login, and not a failed authority lookup.
 */
export const memberships = pgTable('memberships', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  role: userRole('role').notNull(),
  /**
   * The member's job title: free text, plain words, at most 40 characters (migration 0083). Null by
   * default; then the role word is the title. Set by an owner for anyone in the business, or by the
   * person for themselves (lib/server/team-admin.ts setMemberTitle); read through lib/team/member-title.ts.
   */
  title: text('title'),
  /** The person's own choice (migration 0084): may their name and title go to an exchange in the details of a payment they sent? On by default; only the person changes it. Either this or the business's switch off means no name is sent. */
  shareNameWithExchange: boolean('share_name_with_exchange').notNull().default(true),
  /** Who granted it. Null for the first membership in a new organisation,
   *  which has no prior member to do the granting. */
  grantedBy: text('granted_by'),
  ...timestamps,
}, (table) => [
  uniqueIndex('memberships_user_org_unique').on(table.userId, table.orgId),
  index('memberships_org_idx').on(table.orgId),
  // A person belongs to ONE business (migration 0074): the database refuses a second row.
  uniqueIndex('memberships_user_unique').on(table.userId),
]);

/**
 * Enrolled passkey credentials — SIP-9 secp256r1 signers.
 *
 * The public key column is the reason this table exists, and it is the single
 * most important detail in the passkey design.
 *
 * WebAuthn returns a credential's public key exactly once, in the attestation
 * at creation. A later assertion — an actual signature — returns the signature
 * and the credential id, and no key. So a server that did not store the key at
 * enrolment cannot identify which Sui address just signed. The SDK's own
 * workaround for that situation is `PasskeyKeypair.signAndRecover` plus
 * `findCommonPublicKey`: sign two different messages, recover the candidate
 * keys from each, and intersect them. That is two extra user gestures and a
 * guess, on the approval path, to recover something we were handed for free
 * once and threw away.
 *
 * So: persist it at enrolment, and never need recovery.
 *
 * `sui_address` is derived from the public key at enrolment and stored beside
 * it. It is not a cache — it is what an approval is checked against, and
 * recomputing it per request would mean the check depends on the derivation
 * being stable forever rather than on a value we committed to.
 *
 * One credential per origin per user. A person may hold a passkey for
 * localhost and another for the production host — those are different
 * credentials at the WebAuthn level and cannot be interchanged — but not two
 * for the same origin, because then "which key approved this" has more than
 * one answer.
 */
export const passkeyCredentials = pgTable('passkey_credentials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** What enrolment sends to name the passkey: its Sui address, one to one with
   *  its key. NOT the browser's own passkey id, so never pass it to WebAuthn's
   *  allowCredentials: the browser would find no passkey. That one is `browserId`. */
  credentialId: text('credential_id').notNull(),
  /** The browser's own id for the passkey, to ask for this one and no other (migration 0116, lib/auth/passkey-id.ts).
   *  Null for one saved before it was kept. */
  browserId: text('browser_id'),
  /** 33-byte compressed secp256r1 point, base64. Captured at creation because
   *  the authenticator will never send it again. */
  publicKey: text('public_key').notNull(),
  /** Derived from the public key at enrolment, with the SIP-9 0x06 flag. The
   *  address an approval's sender must equal. */
  suiAddress: text('sui_address').notNull(),
  /**
   * The WebAuthn relying-party id this credential is bound to.
   *
   * A credential enrolled on `localhost` cannot be used on `v1.splashz.xyz`:
   * the browser scopes it to the rpId and simply will not offer it elsewhere.
   * Storing it makes that visible — a credential that cannot be used on the
   * current host is a row we can explain rather than a silent absence.
   */
  rpId: text('rp_id').notNull(),
  /** Set when the credential is retired. Revocation is a tombstone, not a
   *  delete: an approval already anchored on chain names this credential, and
   *  removing the row would orphan that evidence. */
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  /** 'synced' (kept in their Google, Apple or password manager account) or 'this_device', as the device last said
   *  (lib/auth/passkey-backup.ts). Null until asked. It words a reminder and gates nothing. */
  backup: text('backup').$type<'synced' | 'this_device'>(),
  backupSeenAt: timestamp('backup_seen_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('passkey_credentials_credential_unique').on(table.credentialId),
  /* One ACTIVE credential per origin, not one row ever. An unconditional
     unique index would let a revoked row occupy the origin permanently, so
     revoking would lock the user out of re-enrolling — the opposite of what a
     tombstone is for. Postgres partial index: the constraint applies only
     where revoked_at IS NULL. */
  uniqueIndex('passkey_credentials_active_user_rp_unique')
    .on(table.userId, table.rpId)
    .where(sql`${table.revokedAt} is null`),
  index('passkey_credentials_address_idx').on(table.suiAddress),
]);

/**
 * Wallet spec §2.3 — per-human zkLogin signer ↔ record mapping.
 *
 * One org has ONE on-chain BusinessAccount but MANY individual signers: a
 * zkLogin address is derived from (iss, sub, aud, salt), so `ceo@acme.com` and
 * `controller@acme.com` get different Sui addresses. That is what gives
 * maker-checker per-human signer attribution.
 *
 * `oauth_sub` is a provider user id — treat it as PII: never log it raw.
 */
export const walletIdentities = pgTable('wallet_identities', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** Derived from sub/iss/aud/salt — the address that signs this human's intents.
   *  Null for a Microsoft sign-in, which has no address: Sui's zkLogin accepts
   *  Microsoft on devnet only. Wallets are approved by passkeys either way. */
  suiAddress: text('sui_address'),
  oauthIss: text('oauth_iss').notNull(),
  oauthSub: text('oauth_sub').notNull(),
  /** Our OAuth client id for THIS environment — a separate client per env is
   *  both a Mysten best practice and an IACR 2026/227 mitigation. */
  oauthAud: text('oauth_aud').notNull(),
  emailAtLogin: text('email_at_login'),
  /** When the person connected this account themselves, signed in (lib/auth/linked-sign-in.ts). Null for one that opened
   *  the account by its email address. Only a connected one may carry a different email. */
  linkedAt: timestamp('linked_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_identities_sui_address_unique').on(table.suiAddress),
  // One address per identity per app — the cross-app impersonation guard.
  uniqueIndex('wallet_identities_oauth_subject_unique').on(table.oauthIss, table.oauthSub, table.oauthAud),
  index('wallet_identities_user_idx').on(table.userId),
  index('wallet_identities_org_idx').on(table.orgId),
]);

/** Suppliers — the relationship-first noun (today's "recipients"). */
/**
 * A beneficiary — the party who receives money.
 *
 * Until now this held a name, a country, a bank name, an optional SWIFT and an
 * account reference. That is enough to display a row and not enough to pay
 * anyone: a regulated cross-border payout needs the beneficiary's legal
 * identity and address, the bank's routing identifier for that specific
 * corridor, and — at the point of payment — a stated purpose and source of
 * funds. Partners ask for all of it during onboarding, and FATF
 * Recommendation 16 (the travel rule) requires the originator and beneficiary
 * data to travel WITH the transfer, not sit in a file somewhere.
 *
 * The split is deliberate: identity and bank routing are properties of the
 * BENEFICIARY and live here; purpose of payment, source of funds and the
 * relationship are properties of a PAYMENT and live on `payment_intents`,
 * because the same supplier can be paid for different reasons.
 *
 * Columns are nullable because an existing row predates them and because the
 * required set differs by corridor. What is required is enforced in
 * `lib/compliance/travel-rule.ts` per destination country, at the point the
 * payment is authorized — not by the column definition, which cannot know the
 * corridor.
 */
export const suppliers = pgTable('suppliers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  country: text('country').notNull(),
  bankName: text('bank_name'),
  swift: text('swift'),
  accountRef: text('account_ref'),
  kybStatus: kybStatus('kyb_status').notNull().default('none'),
  /** Set when the counterparty claims a Splash account ("On Splash"). */
  claimedAt: timestamp('claimed_at', { withTimezone: true }),

  // ── Legal identity (FATF R.16 beneficiary data) ──────────────────────────
  /** INDIVIDUAL or BUSINESS. Decides which identity fields are required. */
  beneficiaryType: beneficiaryType('beneficiary_type'),
  /** Registered legal name, when it differs from the trading name in `name`. */
  legalName: text('legal_name'),
  /** Company registration number (BUSINESS) — SSM, UEN, DTI, NPWP and so on. */
  registrationNumber: text('registration_number'),
  /** Date of birth, ISO date (INDIVIDUAL). One of the R.16 identifiers. */
  dateOfBirth: text('date_of_birth'),
  /** National identity document number (INDIVIDUAL), where the corridor asks. */
  nationalIdNumber: text('national_id_number'),

  // ── Address. R.16 accepts an address as the originator identifier and most
  //    SEA partners require the beneficiary's too. ISO 3166-1 alpha-2 country.
  addressLine1: text('address_line1'),
  addressLine2: text('address_line2'),
  addressCity: text('address_city'),
  addressState: text('address_state'),
  addressPostalCode: text('address_postal_code'),
  addressCountry: text('address_country'),

  // ── Bank routing ─────────────────────────────────────────────────────────
  /** Which identifier the destination banking system routes on. */
  bankIdScheme: bankIdScheme('bank_id_scheme'),
  /** The value for `bankIdScheme` — a BIC, an IBAN, a local bank code, a sort code. */
  bankIdValue: text('bank_id_value'),
  /** Branch code, where the corridor separates it from the bank code (SG, TH). */
  bankBranchCode: text('bank_branch_code'),
  /** ISO 3166-1 alpha-2 of the BANK, which is not always the beneficiary's. */
  bankCountry: text('bank_country'),
  /** Local account number, when the scheme is not itself the account (IBAN is). */
  bankAccountNumber: text('bank_account_number'),
  /** Account holder name exactly as the bank has it, for name-matching checks. */
  bankAccountName: text('bank_account_name'),

  // ── KYT / screening, the last result for this beneficiary ────────────────
  screeningVerdict: screeningVerdict('screening_verdict'),
  screenedAt: timestamp('screened_at', { withTimezone: true }),
  /** Provider's reference, so a verdict can be re-fetched and audited. */
  screeningReference: text('screening_reference'),

  // ── Operational record ───────────────────────────────────────────────────
  /** PAYOUT_ONLY, SWEEP_ACCOUNT or STORED_BALANCE — read on the settlement path. */
  tier: text('tier'),
  /** Venue, destination bank and account, delay. One object, queried by nobody. */
  sweepConfig: jsonb('sweep_config'),
  demo: boolean('demo').notNull().default(false),
  /** Contact email for the KYB invite, whether one was sent, and whether this
   *  beneficiary was typed in or created by an invoice link. */
  recipientMetadata: jsonb('recipient_metadata'),

  /** How this recipient is paid. BANK: local currency through a partner rail
   *  (locked until the paying business is verified). WALLET: USDC on Sui to
   *  `walletAddress` — the only lane an unverified business may use. */
  payoutMethod: text('payout_method').notNull().default('BANK'),
  /** Sui address, lower-cased, validated by normaliseSuiAddress — never an
   *  Ethereum address padded to fit. Null for BANK recipients. */
  walletAddress: text('wallet_address'),
  /** 'SLUSH' | 'METAMASK_SUI_SNAP' — the wallet the recipient said they use. */
  walletProvider: text('wallet_provider'),

  // ── How the recipient is paid (v2 §4.7, migration 0047) ──────────────────
  /** BANK, EXCHANGE (a deposit address at an exchange, on Sui), SELF_CUSTODY
   *  (a wallet the supplier holds; paid only once proven) or CROSS_CHAIN
   *  (USDC over CCTP V2). Each kind's columns are checked by the table. */
  deliveryKind: text('delivery_kind').notNull().default('BANK'),
  /** EXCHANGE: the exchange the deposit address is at (a TRAVEL_RULE_EXCHANGES id). */
  exchangeId: text('exchange_id'),
  /** EXCHANGE: the deposit address's network. SUI only. */
  depositNetwork: text('deposit_network'),
  /** CROSS_CHAIN: the CCTP chain, its domain, the address as that chain
   *  writes it, and CCTP's 32-byte mint recipient. */
  destinationChain: text('destination_chain'),
  destinationDomain: integer('destination_domain'),
  destinationAddress: text('destination_address'),
  mintRecipient: text('mint_recipient'),
  /** SELF_CUSTODY: unproven, proven (the supplier signed the ownership proof) or revoked. */
  ownershipStatus: text('ownership_status'),

  // ── Controls (v2 §4.7, migration 0048) ───────────────────────────────────
  /** Who saved the recipient (a user id). */
  createdBy: text('created_by'),
  /** The owner who approved a wallet recipient for payment, and when. A
   *  recipient a staff member saved is paid or tagged only once approved. */
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** SELF_CUSTODY: moved on by every withdrawal of the proof; a challenge of
   *  an older epoch proves nothing. */
  ownershipEpoch: integer('ownership_epoch').notNull().default(0),
  /** SELF_CUSTODY: when the proof was recorded, and by which challenge. */
  ownershipProvenAt: timestamp('ownership_proven_at', { withTimezone: true }),
  ownershipChallengeId: text('ownership_challenge_id'),
  /** CROSS_CHAIN on Solana: the USDC token account's owner, as the chain showed it at saving. */
  destinationTokenOwner: text('destination_token_owner'),

  ...timestamps,
}, (table) => [
  index('suppliers_org_idx').on(table.orgId),
  index('suppliers_org_created_idx').on(table.orgId, table.createdAt),
  index('suppliers_screening_idx').on(table.screeningVerdict),
]);

export const invoices = pgTable('invoices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  supplierId: text('supplier_id').references(() => suppliers.id),
  issuerOrg: text('issuer_org').notNull(),
  payerName: text('payer_name'),
  payerEmail: text('payer_email'),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  targetCurrency: text('target_currency').notNull(),
  dueDate: text('due_date'),
  status: text('status').notNull().default('draft'),
  memo: text('memo'),
  walrusBlobId: text('walrus_blob_id'),
  sealPolicyId: text('seal_policy_id'),
  payLinkSlug: text('pay_link_slug'),
  /** The reference a payer quotes on the wire, so a bank credit can be matched
   *  back to the invoice it settles. */
  paymentReference: text('payment_reference'),
  /** Hash of the uploaded document. `walrusBlobId` says where it is; this says
   *  what it was, so tampering is detectable without fetching it. */
  documentSha256: text('document_sha256'),
  /** The transfer that settles this invoice. The reverse link already exists on
   *  `payment_intents.invoice_id`; without this one, "was this paid" is a scan. */
  transferIntentId: text('transfer_intent_id'),
  demo: boolean('demo').notNull().default(false),
  /** Paid in USDC on Sui to the issuer's own wallet (migration 0024): the
   *  transaction that proved it. One transaction pays one invoice. */
  usdcTxDigest: text('usdc_tx_digest'),
  usdcPaidAt: timestamp('usdc_paid_at', { withTimezone: true }),
  usdcPayerAddress: text('usdc_payer_address'),
  /** The wallet the payer was shown, pinned when first shown. */
  usdcReceiveAddress: text('usdc_receive_address'),
  /** What a payer said from the pay link (migration 0058). A report, never the
   *  issuer's `paymentReference` and never the evidence that it was paid. */
  payerReportedReference: text('payer_reported_reference'),
  payerReportedAt: timestamp('payer_reported_at', { withTimezone: true }),
  /** Who the payer said they were (migration 0059); `payerName` and
   *  `payerEmail` stay the issuer's. */
  payerReportedName: text('payer_reported_name'),
  payerReportedEmail: text('payer_reported_email'),
  /** The reference on the business's statement, typed with "Mark as paid"
   *  (migration 0059). `paymentReference` stays the one the payer quotes. */
  receivedReference: text('received_reference'),
  /** One per invoice the create dialog made (migration 0060): a retry with
   *  the same key is answered with this invoice, never a second one. */
  createKey: text('create_key'),
  /** What the payer is asked to pay, hashed (lib/invoices/create-once.ts),
   *  so a key sent again with other details is refused. */
  createFingerprint: text('create_fingerprint'),
  ...timestamps,
}, (table) => [
  index('invoices_org_idx').on(table.orgId),
  index('invoices_org_created_idx').on(table.orgId, table.createdAt),
  index('invoices_supplier_idx').on(table.supplierId),
  uniqueIndex('invoices_pay_link_unique').on(table.payLinkSlug),
  uniqueIndex('invoices_usdc_tx_digest_unique').on(table.usdcTxDigest),
  uniqueIndex('invoices_org_create_key_unique').on(table.orgId, table.createKey).where(sql`${table.createKey} is not null`),
]);

export const paymentIntents = pgTable('payment_intents', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  supplierId: text('supplier_id').references(() => suppliers.id),
  invoiceId: text('invoice_id').references(() => invoices.id),
  state: intentState('state').notNull(),
  sourceAmountMinor: bigint('source_amount_minor', { mode: 'bigint' }).notNull(),
  sourceCurrency: text('source_currency').notNull(),
  targetAmountMinor: bigint('target_amount_minor', { mode: 'bigint' }).notNull(),
  targetCurrency: text('target_currency').notNull(),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }),
  /** Exact decimal ratio (not money) — string in JS. */
  exchangeRate: numeric('exchange_rate'),
  quoteId: text('quote_id'),
  quoteExpiresAt: timestamp('quote_expires_at', { withTimezone: true }),
  fundingSessionId: text('funding_session_id'),
  fundingMethod: text('funding_method'),
  fundingProvider: text('funding_provider'),
  suiTxDigest: text('sui_tx_digest'),
  receiptObjectId: text('receipt_object_id'),
  walrusBlobId: text('walrus_blob_id'),
  auditAnchorId: text('audit_anchor_id'),
  failureReason: text('failure_reason'),
  failedAtState: text('failed_at_state'),
  demo: boolean('demo').notNull().default(false),
  idempotencyKey: text('idempotency_key'),

  // ── Travel-rule context that belongs to the PAYMENT, not the beneficiary ──
  /** Purpose-of-payment code. BNM, BSP and BI all require one on inbound wires. */
  purposeCode: text('purpose_code'),
  /** Free-text purpose, shown to the partner alongside the code. */
  purposeDescription: text('purpose_description'),
  /** Where the money came from — required above threshold in most corridors. */
  sourceOfFunds: text('source_of_funds'),
  /** Payer's relationship to the beneficiary (supplier, employee, intragroup). */
  beneficiaryRelationship: text('beneficiary_relationship'),
  /**
   * The originator and beneficiary data as transmitted, frozen at authorization.
   *
   * A snapshot, not a join: R.16 is about what travelled WITH the payment, and
   * a beneficiary edited next week must not change what this payment carried.
   */
  travelRuleSnapshot: jsonb('travel_rule_snapshot'),

  // ── Settlement detail ────────────────────────────────────────────────────
  /** The beneficiary as the operator typed it, before it resolves to a supplier. */
  recipientName: text('recipient_name'),
  /** PAYOUT_ONLY, SWEEP_ACCOUNT or STORED_BALANCE — read on the settlement path. */
  deliveryTier: text('delivery_tier'),
  /**
   * The rest of one settlement's own detail: stablecoin and rail chosen, DAX
   * tier, peg-check verdict, Seal policy id, the composed on-chain actions.
   *
   * One jsonb rather than twenty sparse columns because these are attributes of
   * a single settlement, not dimensions anyone queries across. Anything that
   * later needs an index earns a column of its own.
   */
  settlementMetadata: jsonb('settlement_metadata'),

  ...timestamps,
}, (table) => [
  index('intents_org_idx').on(table.orgId),
  index('intents_org_created_idx').on(table.orgId, table.createdAt),
  index('intents_supplier_idx').on(table.supplierId),
  index('intents_state_idx').on(table.state),
  /** Scoped to the org, like `proposals_open_idempotency_unique` already is.
   *  Unscoped, the first tenant to use "payroll-friday" would block every
   *  other tenant from that key forever — a cross-tenant denial of service
   *  through a field the client chooses. */
  uniqueIndex('intents_idempotency_unique').on(table.orgId, table.idempotencyKey),
]);

/** Lifecycle audit trail — one row per state transition (statusHistory). */
export const intentTransitions = pgTable('intent_transitions', {
  id: text('id').primaryKey(),
  intentId: text('intent_id').notNull().references(() => paymentIntents.id),
  fromState: text('from_state'),
  toState: text('to_state').notNull(),
  /** Why. FAILED without one sends an operator to a restarted process's logs. */
  reason: text('reason'),
  actor: text('actor'),
  ...timestamps,
}, (table) => [index('transitions_intent_idx').on(table.intentId)]);

/** Track A — server-owned policy record. Thresholds are BIGINT USD micro
 *  units; the client can never supply any of these. */
export const orgPolicies = pgTable('org_policies', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  tier1ThresholdUsdMicro: bigint('tier1_threshold_usd_micro', { mode: 'bigint' }).notNull(),
  dualApprovalThresholdUsdMicro: bigint('dual_approval_threshold_usd_micro', { mode: 'bigint' }).notNull(),
  whitelistedAutoKinds: jsonb('whitelisted_auto_kinds').notNull(),
  operatingMinimumByCorridor: jsonb('operating_minimum_by_corridor').notNull(),
  perCorridorState: jsonb('per_corridor_state').notNull(),
  globalState: text('global_state').notNull().default('ARMED'),
  ...timestamps,
});

/**
 * Onboarding step 1 — a delivered fact, not a checkbox in flight.
 *
 * Signup validated `accepted: true` and stored nothing, so no money route
 * could ever prove the terms were agreed to. One row per user per terms
 * version; the money gate asks for any CURRENT-version row in the org
 * (lib/server/onboarding.ts), and re-acceptance after a version bump writes
 * a new row rather than updating the old one — the history is the point.
 */
export const termsAcceptances = pgTable('terms_acceptances', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** content/legal.ts TERMS_VERSION at the moment of acceptance. */
  version: text('version').notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Every stablecoin payment Splash quoted or verified — wallet transfers AND
 * x402 payments, because they share one allowance.
 *
 * A row is written at QUOTE time as a RESERVATION (status PENDING, with an
 * expiry), inside a transaction that locks the organisation row. Without the
 * reservation two quotes read the same "remaining" and both pass, and the cap
 * is breached by concurrency rather than by anyone lying. The window counts
 * CONFIRMED rows and PENDING rows that have not expired; an abandoned quote
 * stops counting when it lapses.
 *
 * CONFIRMED only after the server has read the executed transaction from the
 * chain and matched it to the quote — the browser's word is never enough.
 */
export const stablecoinOutflows = pgTable('stablecoin_outflows', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** 'TRANSFER' | 'X402' */
  kind: text('kind').notNull(),
  supplierId: text('supplier_id').references(() => suppliers.id),
  /** Always 'mainnet': the stablecoin lane has no sandbox (migration 0021). */
  network: text('network').notNull(),
  coinType: text('coin_type').notNull(),
  principalMinor: bigint('principal_minor', { mode: 'bigint' }).notNull(),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull(),
  senderAddress: text('sender_address').notNull(),
  recipientAddress: text('recipient_address').notNull(),
  feeAddress: text('fee_address'),
  /** 'PENDING' | 'CONFIRMED' | 'FAILED' | 'MISMATCH' | 'EXPIRED' */
  status: text('status').notNull().default('PENDING'),
  reservedUntil: timestamp('reserved_until', { withTimezone: true }).notNull(),
  txDigest: text('tx_digest').unique(),
  /** 'PENDING_MAINNET_PUBLISH' until Splash's contracts are on mainnet and the
   *  anchor is backfilled; 'NOT_REQUIRED' for sandbox rows. */
  anchorStatus: text('anchor_status').notNull(),
  auditAnchorId: text('audit_anchor_id'),
  /** sha256 of the canonical confirmed record (lib/payments/stablecoin-verify.ts). */
  auditHash: text('audit_hash'),
  /** For X402: the resource that was paid for. */
  resource: text('resource'),
  /** Who quoted it — maker-checker refuses them as the second approver. */
  requestedBy: text('requested_by').references(() => users.id),
  failureReason: text('failure_reason'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  index('stablecoin_outflows_org_created_idx').on(table.orgId, table.createdAt),
]);


/**
 * The operating dials, PER ORG.
 *
 * These lived in one JSON file with no org id, and `PUT /api/settings` was
 * guarded by `requireCustomerRequest` alone — no role check. So any signed-in
 * user of any tenant could set `requireDualApproval` to false for everybody.
 * The maker-checker control, the per-transfer ceiling and the daily ceiling all
 * read that file. A control a payer can switch off is not a control.
 */
export const orgSettings = pgTable('org_settings', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  /** Whole USD — policy dials a human types, not amounts that get multiplied. */
  perTransferLimitUsd: integer('per_transfer_limit_usd').notNull().default(50_000),
  dailyLimitUsd: integer('daily_limit_usd').notNull().default(250_000),
  approvalThresholdUsd: integer('approval_threshold_usd').notNull().default(10_000),
  autoAllocateTreasuryPct: integer('auto_allocate_treasury_pct').notNull().default(1),
  requireTotp: boolean('require_totp').notNull().default(true),
  requireDualApproval: boolean('require_dual_approval').notNull().default(true),
  blockHighRiskCorridors: boolean('block_high_risk_corridors').notNull().default(true),
  notifyOnSettlement: boolean('notify_on_settlement').notNull().default(true),
  /** 'code' — a one-time code typed back into Splash, so approving needs the
   *  phone AND a live authenticated session. 'reply' — APPROVE/REJECT in the
   *  chat, which authenticates a handset rather than a person. */
  approvalChannel: text('approval_channel').notNull().default('code'),
  whatsappEnabled: boolean('whatsapp_enabled').notNull().default(false),
  /** A limit that moved without a name attached is a limit nobody can ask about. */
  updatedBy: text('updated_by'),
  ...timestamps,
});

/**
 * An approver's WhatsApp number, bound to a user identity.
 *
 * A phone number is not an identity. WhatsApp authenticates a handset, and a
 * reply proves possession of a device rather than the intent of a person. So a
 * reply is accepted only when its number resolves to a row here, and the
 * approval is recorded against that USER — never against the number.
 */
/**
 * One approver, one proposal, one chance.
 *
 * A token is bound to one proposal AND one user, single-use and short-lived.
 * Per-approver rather than one code per proposal, because unanimous consent
 * means N distinct people must each act: a single shared code makes "three
 * approvers agreed" satisfiable by one person entering it three times, which
 * is exactly the control being claimed and exactly what it would not deliver.
 */
export const approvalTokens = pgTable('approval_tokens', {
  id: text('id').primaryKey(),
  proposalId: text('proposal_id').notNull().references(() => proposals.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** Whose ballot this is. A token arriving from anyone else is refused. */
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** The digits typed back into Splash in `code` mode. Short enough to read off
   *  a phone, and single-use, which is what makes short safe. */
  code: text('code').notNull(),
  channel: text('channel').notNull().default('code'),
  sentTo: text('sent_to'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  /** An approval request is a claim about the world at a moment — this balance,
   *  this corridor, this beneficiary. A code that still works next week
   *  approves a payment nobody re-examined. */
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** APPROVE or REJECT. A rejection has no row in `approvals` and is the most
   *  important answer that can come back, so it is recorded here. */
  decision: text('decision'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('approval_tokens_proposal_user_unique').on(table.proposalId, table.userId),
  index('approval_tokens_user_idx').on(table.userId, table.decidedAt),
  index('approval_tokens_code_idx').on(table.code),
]);

export const approverChannels = pgTable('approver_channels', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** E.164, normalised on write. */
  whatsappE164: text('whatsapp_e164'),
  /** Proven by a round trip before it may approve anything — an unverified
   *  number is a number somebody typed, and typos route approvals to strangers. */
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('approver_channels_user_org_unique').on(table.orgId, table.userId),
  /** One number, one person. Two approvers sharing a handset would make "two
   *  approvers agreed" mean one person pressed a button twice. */
  uniqueIndex('approver_channels_number_unique').on(table.whatsappE164),
]);

/**
 * Step-up codes (lib/server/step-up.ts): a 6-digit code WhatsApp'd to a
 * verified number, typed back into Splash by that person, bound by digest to
 * exactly what is being approved. Only an HMAC of the code is stored.
 */
export const stepUpCodes = pgTable('step_up_codes', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** 'WHATSAPP_PASSKEY' | 'CLICK' — the workspace's approval style at the time — or 'PASSKEY', a saved wallet's (0106). */
  method: text('method').notNull(),
  /** Who approves: the person the code was sent to (WHATSAPP_PASSKEY), or the
   *  person who clicked (CLICK). */
  approverUserId: text('approver_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestedBy: text('requested_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  subjectId: text('subject_id').notNull(),
  /** sha256 of the canonical subject — what the approver was shown. */
  subjectDigest: text('subject_digest').notNull(),
  summary: text('summary').notNull(),
  /** HMAC of the code; null for CLICK approvals. */
  codeHash: text('code_hash'),
  sentTo: text('sent_to'),
  delivered: boolean('delivered').notNull().default(false),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** WHATSAPP_PASSKEY: the right code was typed back. */
  codeVerifiedAt: timestamp('code_verified_at', { withTimezone: true }),
  /** WHATSAPP_PASSKEY: the passkey that then signed the approval. */
  passkeyCredentialId: text('passkey_credential_id').references(() => passkeyCredentials.id),
  /** The approval is given: code + passkey, or the click. */
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  supersededAt: timestamp('superseded_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [index('step_up_codes_subject_idx').on(table.orgId, table.purpose, table.subjectId)]);

export const proposals = pgTable('proposals', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  idempotencyKey: text('idempotency_key').notNull(),
  kind: text('kind').notNull(),
  /** Text, not enum: the agent lifecycle (DRAFTED…ANCHORED/REVERSED) is the
   *  authority (lib/queue/proposal-state.ts); freeze to an enum post-W6. */
  status: text('status').notNull(),
  tier: text('tier').notNull(),
  corridor: text('corridor'),
  createdBy: text('created_by').notNull(),
  unsignedTxBytes: text('unsigned_tx_bytes'),
  explain: jsonb('explain').notNull(),
  simulation: jsonb('simulation'),
  settlement: jsonb('settlement'),
  requiredApprovers: bigint('required_approvers', { mode: 'number' }).notNull().default(1),
  /** Track A §1.4 — canon versioning: any mutation to a canon field bumps the
   *  version, recomputes approval_hash, and voids all prior approvals. */
  version: bigint('version', { mode: 'number' }).notNull().default(1),
  approvalHash: text('approval_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  /** The payment this rebuilds into once approved. On the row, not in a
   *  process map: an approval that survives a restart must still be
   *  executable, and the thing approved and the thing executed must be one
   *  record rather than two that can drift. */
  executionPayload: jsonb('execution_payload'),
  /** The attempt, including a failure — so an approval that could not be
   *  carried out is visible rather than silent. Distinct from `settlement`,
   *  which holds the chain result. */
  executionState: text('execution_state'),
  executionError: text('execution_error'),
  executedAt: timestamp('executed_at', { withTimezone: true }),
  /** When it was handed to the payment route. SUBMITTED with no execution
   *  state long after this is a payment whose outcome nobody recorded
   *  (drizzle/0026, lib/queue/stuck-payments.ts). */
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  index('proposals_org_idx').on(table.orgId),
  index('proposals_status_idx').on(table.status),
  /** One proposal in flight per payment, not one proposal per payment ever
   *  (drizzle/0025). Finished — terminal, settled, or carried out — gives the
   *  key back. Mirrors `isProposalInFlight` in lib/queue/proposal-state.ts. */
  uniqueIndex('proposals_open_idempotency_unique')
    .on(table.orgId, table.idempotencyKey)
    .where(sql`${table.status} NOT IN ('ANCHORED', 'REJECTED', 'FAILED', 'EXPIRED', 'REVERSED', 'SETTLED') AND ${table.executionState} IS NULL`),
]);

export const approvals = pgTable('approvals', {
  id: text('id').primaryKey(),
  proposalId: text('proposal_id').notNull().references(() => proposals.id),
  userId: text('user_id').notNull(),
  role: text('role').notNull(),
  signatureRef: text('signature_ref'),
  signedAt: timestamp('signed_at', { withTimezone: true }).notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('approvals_one_per_user').on(table.proposalId, table.userId),
]);

/**
 * An approval, spent (lib/server/approved-proposal.ts). The first money route
 * to act on a proposal's approved-proposal claim inserts the row — or the
 * approvers' replay does, when the route refused before reaching the claim.
 * The primary key is the control: a second insert conflicts, so one approval
 * carries out one payment, however many requests or processes race for it.
 *
 * No foreign key to `proposals`. The proposal store is in memory and its
 * write-through is best-effort, so the proposal row may not be there; the
 * spend must not depend on it.
 */
export const consumedApprovals = pgTable('consumed_approvals', {
  proposalId: text('proposal_id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** What spent it: the route that acted on the claim, 'execution' when the
   *  replay closed it, 'backfill' for approvals carried out before the table. */
  consumedBy: text('consumed_by').notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const payouts = pgTable('payouts', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  intentId: text('intent_id').references(() => paymentIntents.id),
  rail: text('rail').notNull(),
  provider: text('provider').notNull(),
  status: text('status').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  providerReference: text('provider_reference'),
  ...timestamps,
}, (table) => [index('payouts_intent_idx').on(table.intentId)]);

export const webhookEvents = pgTable('webhook_events', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull(),
  payload: jsonb('payload').notNull(),
  status: webhookStatus('status').notNull().default('RECEIVED'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  // Replay/dupe rejection: a provider event lands exactly once.
  uniqueIndex('webhook_event_unique').on(table.provider, table.eventId),
]);

/* ── Double-entry ledger ─────────────────────────────────────────────
   Every money movement writes a journal entry whose postings sum to
   zero per currency, in the SAME transaction as the state change. */

export const journalEntries = pgTable('journal_entries', {
  id: text('id').primaryKey(),
  orgId: text('org_id').references(() => organizations.id),
  kind: text('kind').notNull(),
  intentId: text('intent_id'),
  /** What this movement refers to — the sweep job, funding session, intent.
   *  `kind` says which. Without it these rode in `intent_id`, which means an
   *  intent and nothing else. */
  refId: text('ref_id'),
  /** Chain evidence for a ledger line, so reconciling the ledger against the
   *  chain is a join rather than parsing prose out of `description`. */
  suiTxDigest: text('sui_tx_digest'),
  description: text('description'),
  ...timestamps,
}, (table) => [index('journal_intent_idx').on(table.intentId)]);

export const ledgerPostings = pgTable('ledger_postings', {
  id: text('id').primaryKey(),
  journalId: text('journal_id').notNull().references(() => journalEntries.id),
  account: text('account').notNull(),
  currency: text('currency').notNull(),
  /** Signed minor units: debits positive, credits negative. */
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  ...timestamps,
}, (table) => [
  index('postings_journal_idx').on(table.journalId),
  index('postings_account_idx').on(table.account, table.currency),
  /** One account's movements newest-first: the ledger page and every balance
   *  check. Carries the ordering so the read is a scan, not a sort. */
  index('postings_account_created_idx').on(table.account, table.currency, table.createdAt),
]);

/**
 * A business's KYB review case.
 *
 * Held in a `globalThis` Map until now, seeded with two invented companies, and
 * read by routes that were authenticated but not scoped — any signed-in user
 * could fetch any company's case by id, or find one by passing a business name
 * in a query string. The row carries a registration number, the SHA-256 of
 * every uploaded document, the reviewer's notes and the rejection reason, so
 * that was a cross-tenant read of exactly the material KYB exists to protect.
 *
 * `orgId` is not nullable. A case with no owner cannot be filtered by owner,
 * and one such row would escape every scope in the system.
 */
export const kybCases = pgTable('kyb_cases', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  businessName: text('business_name').notNull(),
  registrationNumber: text('registration_number').notNull(),
  /** SUBMITTED | IN_REVIEW | NEEDS_INFORMATION | APPROVED | REJECTED.
   *  Text rather than an enum: this is the reviewer's workflow, distinct from
   *  the org lifecycle in lib/compliance/kyb-state.ts that gates money. */
  state: text('state').notNull().default('SUBMITTED'),
  riskTier: text('risk_tier').notNull().default('UNASSIGNED'),
  corridorAccess: text('corridor_access').notNull().default('LOCKED'),
  assignedTo: text('assigned_to'),
  sumsubApplicantId: text('sumsub_applicant_id'),
  /** Metadata only — name, type, size, hash, storage key. The files stay
   *  encrypted behind `storageKey`. */
  documents: jsonb('documents').notNull().default([]),
  reviewNotes: text('review_notes'),
  decisionReason: text('decision_reason'),
  auditTrail: jsonb('audit_trail').notNull().default([]),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('kyb_cases_org_idx').on(table.orgId),
  index('kyb_cases_updated_idx').on(table.updatedAt),
  /** One live case per registration number per org. Two rows for one company
   *  mean two review histories, and a decision recorded against whichever the
   *  reviewer happened to open. */
  uniqueIndex('kyb_cases_org_registration_unique').on(table.orgId, table.registrationNumber),
]);

/**
 * One organisation's treasury balances.
 *
 * Held in `new Map()` until now, so a restart set every balance to zero except
 * the demo org's, which was re-seeded. A deploy could tell a customer their
 * Smart Treasury was empty.
 *
 * Keyed by ORG and nothing narrower: keyed by account, tenants shared a
 * treasury — which is exactly the bug that made every dashboard show the same
 * balance.
 */
export const treasuryLedgers = pgTable('treasury_ledgers', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  /** Micro-USD. Integers, never floats — see lib/server/json.ts for the wire
   *  boundary these cross. */
  availableMicro: bigint('available_micro', { mode: 'bigint' }).notNull().default(0n),
  treasuryPrincipalMicro: bigint('treasury_principal_micro', { mode: 'bigint' }).notNull().default(0n),
  /** MAY be negative. USDY accrues through price, so a falling redemption
   *  price is a real loss on the position — see migration 0017, which
   *  removed the floor 0016 wrongly put here. */
  treasuryYieldMicro: bigint('treasury_yield_micro', { mode: 'bigint' }).notNull().default(0n),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A promise that funds land back in Available on a stated date.
 *
 * These lived in a module-level array, and losing one loses an obligation: the
 * settlement cron reads this list, so a restart between request and settlement
 * dropped the withdrawal silently and the customer's money stayed in treasury
 * with nothing scheduled to release it.
 */
export const withdrawalNotices = pgTable('withdrawal_notices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  amountMicro: bigint('amount_micro', { mode: 'bigint' }).notNull(),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the funds land back in Available (T+1..T+3). */
  availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
  /** PENDING | SWAPPING | SETTLED | CANCELLED. */
  state: text('state').notNull().default('PENDING'),
}, (table) => [
  index('withdrawal_notices_org_idx').on(table.orgId),
  /** The settlement cron sweeps by due date and state, across every tenant. */
  index('withdrawal_notices_due_idx').on(table.state, table.availableAt),
]);

/**
 * The yield accrual baseline.
 *
 * Yield is a price DELTA, so accrual needs the previous observation. It was a
 * module-level `let`, so every deploy reset it to null — and a null baseline
 * correctly records nothing, which means a restart silently skipped a day of
 * yield for every customer. One row: there is one USDY price, not one per org.
 */
export const treasuryAccrualState = pgTable('treasury_accrual_state', {
  id: text('id').primaryKey(),
  lastAccruedPriceMicros: bigint('last_accrued_price_micros', { mode: 'bigint' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A stored balance being paid out to a bank through a sweep partner.
 *
 * Held in `operations.sweepJobs`, a `Map` on `globalThis`, until WS8. On
 * serverless every instance had its own copy, so the instance that opened a
 * sweep and the one asked about it later were usually not the same one, and a
 * cold start between EXECUTING and COMPLETED left the transfer pointing at a
 * job nobody could read.
 *
 * One per transfer. The in-memory code relied on that without saying so — a
 * transfer carries a single `sweepJobId` — and a second sweep for the same
 * transfer is a second payout of the same money.
 */
export const sweepJobs = pgTable('sweep_jobs', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  transferIntentId: text('transfer_intent_id').notNull().references(() => paymentIntents.id),
  recipientId: text('recipient_id').notNull(),
  partner: text('partner').notNull(),
  /** Micro-USDC. Integer minor units, never a float. */
  amountUsdcMicro: bigint('amount_usdc_micro', { mode: 'bigint' }).notNull(),
  targetCurrency: text('target_currency').notNull(),
  /** A ratio, not money: exact decimal, string in JS. */
  fxRate: numeric('fx_rate').notNull(),
  /** PENDING | EXECUTING | COMPLETED | FAILED. */
  state: text('state').notNull().default('PENDING'),
  heldDurationMs: integer('held_duration_ms'),
  partnerPayoutRef: text('partner_payout_ref'),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  demo: boolean('demo').notNull().default(false),
  ...timestamps,
}, (table) => [
  uniqueIndex('sweep_jobs_transfer_unique').on(table.transferIntentId),
  index('sweep_jobs_org_created_idx').on(table.orgId, table.createdAt),
]);

/**
 * A rate commitment made to one customer: this corridor, this rate, until then.
 *
 * Held in `operations.rateHolds` until WS8. `orgId` was optional there so the
 * demo seed could own nothing; here it is NOT NULL, because a hold with no
 * owner cannot be scoped and the demo seed never reaches a real database.
 */
export const rateHolds = pgTable('rate_holds', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  corridorCurrency: text('corridor_currency').notNull(),
  /** A ratio, not money: exact decimal, string in JS. */
  rate: numeric('rate').notNull(),
  /** Retired with the flat fee (A1 §2.8): a hold carries no fee, and every
   *  new row writes 0. The column stays so no migration rewrites old rows. */
  retiredFlatFeeRate: integer('fee_bps').notNull(),
  holdUntil: timestamp('hold_until', { withTimezone: true }).notNull(),
  scheduledExecuteAt: timestamp('scheduled_execute_at', { withTimezone: true }),
  alertRule: jsonb('alert_rule'),
  /** ACTIVE | EXECUTED | EXPIRED | CANCELLED. */
  state: text('state').notNull().default('ACTIVE'),
  transferIntentId: text('transfer_intent_id'),
  demo: boolean('demo').notNull().default(false),
  ...timestamps,
}, (table) => [
  index('rate_holds_org_created_idx').on(table.orgId, table.createdAt),
  index('rate_holds_active_until_idx').on(table.state, table.holdUntil),
]);

/**
 * A deposit a customer was asked to make, and what became of it.
 *
 * Held in a `Map` on `globalThis` in `lib/server/funding-sessions.ts` until
 * WS8, so a deposit webhook answered by another instance found no session.
 * `selection` is the funding choice exactly as the registry resolved it; it is
 * one value, not columns anyone queries across.
 */
export const fundingSessions = pgTable('funding_sessions', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** On-chain account id. Recorded, not the tenant key — it falls back to a
   *  value shared across orgs. */
  businessAccountId: text('business_account_id').notNull(),
  selection: jsonb('selection').notNull(),
  feeTier: text('fee_tier').notNull(),
  amountExpectedMicro: bigint('amount_expected_micro', { mode: 'bigint' }).notNull(),
  depositAddress: text('deposit_address'),
  depositUri: text('deposit_uri'),
  status: text('status').notNull().default('AWAITING_DEPOSIT'),
  sourceType: text('source_type'),
  kytPolicy: text('kyt_policy'),
  kytReasons: jsonb('kyt_reasons'),
  sourceTxDigest: text('source_tx_digest'),
  receivedCoinType: text('received_coin_type'),
  receivedAmountMicro: bigint('received_amount_micro', { mode: 'bigint' }),
  nativeSuiUsdc: boolean('native_sui_usdc'),
  normalizedAmountUsdcMicro: bigint('normalized_amount_usdc_micro', { mode: 'bigint' }),
  normalizeVenue: text('normalize_venue'),
  effectiveSlippageBps: integer('effective_slippage_bps'),
  transferIntentId: text('transfer_intent_id'),
  adminFlag: text('admin_flag'),
  ...timestamps,
}, (table) => [
  index('funding_sessions_org_created_idx').on(table.orgId, table.createdAt),
  index('funding_sessions_created_idx').on(table.createdAt),
]);

/**
 * Which funding session an on-chain deposit belongs to.
 *
 * The digest is the primary key: one deposit, one session, enforced by the
 * database rather than by a `Map` that guarded only the instance holding it.
 */
export const fundingSourceTransactions = pgTable('funding_source_transactions', {
  txDigest: text('tx_digest').primaryKey(),
  sessionId: text('session_id').notNull().references(() => fundingSessions.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The funding source an org last paid with, per on-chain account.
 *
 * Keyed by org AND account. Keyed by account alone, as the `Map` was, every
 * org on the shared fallback account id read each other's last choice.
 */
export const fundingLastUsedSources = pgTable('funding_last_used_sources', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  businessAccountId: text('business_account_id').notNull(),
  source: text('source').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.businessAccountId] }),
]);

/**
 * One Splash US → Splash Labuan leg behind a customer transfer: the USD sent,
 * the USDC acquired, and the bank and Labuan references an auditor follows.
 *
 * Held in a `Map` on `globalThis` until WS8, which the daily reconciliation
 * summed — so each serverless instance reconciled its own slice of the day.
 */
export const intercompanyTransfers = pgTable('intercompany_transfers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  transferIntentId: text('transfer_intent_id').notNull(),
  /** Micro units, integers. The record carries decimal strings; the store
   *  converts through lib/money.ts. */
  amountUsdMicro: bigint('amount_usd_micro', { mode: 'bigint' }).notNull(),
  amountUsdcMicro: bigint('amount_usdc_micro', { mode: 'bigint' }).notNull().default(0n),
  /** A ratio, not money: exact decimal, string in JS. */
  usdToUsdcRate: numeric('usd_to_usdc_rate').notNull(),
  maybankRef: text('maybank_ref').notNull().default(''),
  labuanSettlementId: text('labuan_settlement_id').notNull().default(''),
  state: text('state').notNull().default('INITIATED'),
  ...timestamps,
}, (table) => [
  /** One leg per customer transfer. A second would send the USD twice. */
  uniqueIndex('intercompany_transfer_unique').on(table.transferIntentId),
  index('intercompany_created_idx').on(table.createdAt),
]);

/**
 * A support ticket: a customer telling us something is wrong, and our answer.
 *
 * Held in a `Map` on `globalThis` in `lib/server/support.ts` until WS8, so a
 * ticket raised on one serverless instance was unknown to the instance the
 * staff console reached, and a cold start dropped every ticket. WS2 scoped the
 * store by org; `orgId` is NOT NULL here with a foreign key, because a ticket
 * with no owner cannot be scoped. The demo seed tickets live only in the
 * in-process fallback and never reach a real database.
 */
export const supportTickets = pgTable('support_tickets', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** bug | feature | complaint | other. */
  type: text('type').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  email: text('email'),
  /** OPEN | IN_REVIEW | REPLIED | CLOSED. */
  status: text('status').notNull().default('OPEN'),
  /** NORMAL | HIGH. */
  priority: text('priority').notNull().default('NORMAL'),
  assignedTo: text('assigned_to'),
  ...timestamps,
}, (table) => [
  index('support_tickets_org_updated_idx').on(table.orgId, table.updatedAt),
  index('support_tickets_updated_idx').on(table.updatedAt),
]);

/**
 * One reply on a ticket, customer or staff.
 *
 * Its own table, not an array on the ticket: the `Map` replaced the whole
 * replies array on every write, which in a database is a read-modify-write
 * that loses one of two replies sent at the same moment. An insert cannot.
 * `seq` orders replies even when two share a millisecond.
 */
export const supportTicketReplies = pgTable('support_ticket_replies', {
  id: text('id').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  ticketId: text('ticket_id').notNull().references(() => supportTickets.id),
  /** The ticket's org, so a reply can never be read across tenants on its own. */
  orgId: text('org_id').notNull().references(() => organizations.id),
  actor: text('actor').notNull(),
  /** customer | staff. */
  actorType: text('actor_type').notNull(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('support_ticket_replies_ticket_idx').on(table.ticketId, table.seq),
]);

/**
 * One business day's settlements across every tenant, folded into a Merkle
 * root, sealed to Walrus and anchored on Sui.
 *
 * Held in a `Map` on `globalThis` in `lib/server/audit-batches.ts` until WS8:
 * the batch existed only on the instance the cron hit, and after a cold start
 * the cron found no record of a root already on chain and anchored the day
 * again.
 *
 * No `org_id`, deliberately. Every other WS8 table has one because its rows
 * belong to a tenant; a batch belongs to all of them at once — its leaves are
 * many workspaces' transfer ids — so there is no owner to scope by. That is
 * why its readers are staff-only by name (`*ForStaff`, WS2) and sit behind the
 * staff session: the protection is who may read, not which rows.
 *
 * One batch per business date. The in-memory code relied on that (the map was
 * keyed by date) and the unique index now enforces it across instances.
 */
export const dailyAuditBatches = pgTable('daily_audit_batches', {
  /** `daily-audit:<business date>`. */
  id: text('id').primaryKey(),
  businessDate: date('business_date', { mode: 'string' }).notNull(),
  merkleRoot: text('merkle_root').notNull(),
  settlementCount: integer('settlement_count').notNull(),
  /** Each settlement's leaf hash and inclusion proof. One value, read whole. */
  leaves: jsonb('leaves').notNull(),
  walrusBlobId: text('walrus_blob_id').notNull(),
  /** demo | live. */
  walrusMode: text('walrus_mode').notNull(),
  sealPolicyId: text('seal_policy_id').notNull(),
  /** demo | live. */
  sealMode: text('seal_mode').notNull(),
  ciphertextHash: text('ciphertext_hash').notNull(),
  anchorObjectId: text('anchor_object_id'),
  anchorDigest: text('anchor_digest').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('daily_audit_batches_business_date_unique').on(table.businessDate),
]);

/**
 * A governance change every business owner is told about (v2, brief 3.5): an
 * upgrade or a new governance owner pending in the canonical upgrade wrapper,
 * a registry addition pending in the canonical compliance config, or one of
 * those having taken effect. lib/server/governance-events.ts decides what
 * counts, from the two objects' on-chain state; only the canonical objects
 * ever produce a row.
 *
 * No `org_id`, like `daily_audit_batches`: one announcement concerns every
 * tenant at once. Who sees it is decided per person, by
 * `governance_alert_deliveries`.
 *
 * One row per content key: what the alert says (wrapper + bytecode digest +
 * eta, and so on). Every cron run reads the same state again and derives the
 * same keys, and the unique index is why none is recorded twice.
 */
export const governanceAlerts = pgTable('governance_alerts', {
  /** `gov_` + 40 hex of sha256(content key). */
  id: text('id').primaryKey(),
  contentKey: text('content_key').notNull(),
  /** The wrapper or config the alert was read from. */
  subjectId: text('subject_id').notNull(),
  /** upgrade_proposed | owner_change_proposed | registry_addition_proposed |
   *  upgrade_committed | registry_addition_activated | fee_schedule_proposed |
   *  fee_recipient_proposed | fee_schedule_applied | fee_recipient_applied |
   *  fee_schedule_withdrawn | fee_recipient_withdrawn (migration 0054). */
  kind: text('kind').notNull(),
  /** The announced bytecode digest, 0x + 64 hex (upgrade_proposed). */
  bytecodeDigest: text('bytecode_digest'),
  upgradePolicy: integer('upgrade_policy'),
  /** Core's current package and version (upgrade_committed). */
  packageId: text('package_id'),
  packageVersion: bigint('package_version', { mode: 'number' }),
  /** 1 asset, 2 settlement app, 3 bridge adapter (registry alerts). */
  registry: integer('registry'),
  typeName: text('type_name'),
  newOwner: text('new_owner'),
  /** The payment kind a fee schedule alert is about, 0-4 (migration 0050). */
  feeKind: integer('fee_kind'),
  /** The proposed or applied fee recipient (fee recipient alerts). */
  feeRecipient: text('fee_recipient'),
  proposedAt: timestamp('proposed_at', { withTimezone: true }),
  /** When the change can take effect. */
  etaAt: timestamp('eta_at', { withTimezone: true }),
  /** Shown until then at the latest; a proposal until it lapses on chain. */
  activeUntil: timestamp('active_until', { withTimezone: true }).notNull(),
  summary: text('summary').notNull(),
  detail: text('detail').notNull(),
  reviewPath: text('review_path').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('governance_alerts_content_key_unique').on(table.contentKey),
  index('governance_alerts_active_until_idx').on(table.activeUntil),
]);

/**
 * The last state the governance monitor read of each watched object (the
 * upgrade wrapper, the compliance config), at the highest object version seen.
 * Written only when a read is newer than what is stored, so a lagging read
 * never replaces a newer one. The next run compares with it to see what took
 * effect, and its `pendingKeys` decide which proposal alerts are still shown.
 */
export const governanceWatchState = pgTable('governance_watch_state', {
  subjectId: text('subject_id').primaryKey(),
  /** wrapper | config | fee_config. */
  subjectKind: text('subject_kind').notNull(),
  objectVersion: bigint('object_version', { mode: 'number' }).notNull(),
  /** WrapperSnapshot | ConfigSnapshot (lib/server/governance-events.ts). */
  snapshot: jsonb('snapshot').notNull(),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
  ...timestamps,
});

/**
 * One owner told about one governance alert on one channel.
 *
 * The unique index on (alert, user, channel) is the idempotency: a cron run
 * claims an email or WhatsApp delivery by writing its row as `sending` first
 * and sends only if that write won, so a re-run, a retry or a second instance
 * cannot both send. A send that failed is recorded as `failed` and may be
 * claimed again, a bounded number of times. A claim left in `sending` longer
 * than the lease (lib/server/governance-alerts-store.ts) belongs to a run that
 * died, and may be claimed again too; a `sent` row never is. In-app rows are
 * written `sent` at once: nothing leaves the process.
 */
export const governanceAlertDeliveries = pgTable('governance_alert_deliveries', {
  id: text('id').primaryKey(),
  alertId: text('alert_id').notNull().references(() => governanceAlerts.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** The org in which this person is an owner (the first, if several). */
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** in_app | email | whatsapp. */
  channel: text('channel').notNull(),
  /** sending | sent | failed. */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(1),
  providerRef: text('provider_ref'),
  error: text('error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('governance_alert_deliveries_alert_user_channel_unique').on(table.alertId, table.userId, table.channel),
  index('governance_alert_deliveries_user_channel_idx').on(table.userId, table.channel),
]);

/**
 * Business Splash Wallet signature collection (v2 §4.1; migration 0033).
 *
 * One row per transaction a wallet, its founder or a member must sign: the
 * exact bytes, their digest, and what they do as decoded from those bytes
 * (lib/wallet/wallet-tx-describe.ts). `summary` is the server's decoding, not
 * anything a client sent. Scoped by `org_id` on every read
 * (lib/server/wallet-signing-store.ts).
 */
export const walletSigningRequests = pgTable('wallet_signing_requests', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** nominate_wallet | register_wallet | rotate_wallet | confirm_wallet_rotation |
   *  cancel_wallet_rotation | wallet_membership | wallet_payment | migration_transfer */
  purpose: text('purpose').notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  senderAddress: text('sender_address').notNull(),
  /** single | multisig */
  signerKind: text('signer_kind').notNull(),
  multisigPublicKey: text('multisig_public_key'),
  threshold: integer('threshold').notNull(),
  /** sponsored | gasless */
  gasMode: text('gas_mode').notNull(),
  txBytes: text('tx_bytes').notNull(),
  txDigest: text('tx_digest').notNull(),
  bytesHash: text('bytes_hash').notNull(),
  summary: jsonb('summary').notNull(),
  /** The request to open once this one executes: public keys and weights only. */
  nextStep: jsonb('next_step'),
  /** collecting | submitting | unknown | executed | failed | expired | cancelled.
   *  unknown: sent to the network with no answer yet; the cron reads the
   *  digest until it is final (migration 0034). */
  status: text('status').notNull(),
  /** When one caller claimed the submission (status submitting). */
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  requestedBy: text('requested_by').notNull().references(() => users.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  executedDigest: text('executed_digest'),
  error: text('error'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_signing_requests_digest_unique').on(table.txDigest),
  uniqueIndex('wallet_signing_requests_open_unique')
    .on(table.orgId, table.dedupeKey)
    .where(sql`${table.status} in ('collecting', 'submitting', 'unknown')`),
  index('wallet_signing_requests_org_status_idx').on(table.orgId, table.status),
]);

/**
 * What stands for the company on its BusinessAccount (migration 0099). The
 * account shows two references anyone can read; this row is how Splash proves
 * which company they mean. One per business. The salt and the number are never
 * shown, logged or put on chain.
 */
export const businessAccountReferences = pgTable('business_account_references', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  registrationNumber: text('registration_number').notNull(),
  /** Splash's own KYB record: `kyb-case:<id>` or `org:<id>`. */
  kybRecord: text('kyb_record').notNull(),
  salt: text('salt').notNull(),
  /** What the account's `ssm_number` field carries. */
  registrationRef: text('registration_ref').notNull(),
  /** What the account's `kyb_cid` field carries: random. */
  kybRef: text('kyb_ref').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('business_account_references_kyb_ref_unique').on(table.kybRef),
]);

/**
 * Who must sign a request, with what key and weight, and the partial
 * signature while the request is open. `signature` is cleared when the
 * request closes; `signature_sha256` stays as evidence.
 */
export const walletSigningSigners = pgTable('wallet_signing_signers', {
  requestId: text('request_id').notNull().references(() => walletSigningRequests.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** No foreign key (migration 0081): the record that a person declined outlives their account, like the audit trail. */
  userId: text('user_id').notNull(),
  address: text('address').notNull(),
  publicKey: text('public_key').notNull(),
  weight: integer('weight').notNull(),
  signature: text('signature'),
  signatureSha256: text('signature_sha256'),
  signedAt: timestamp('signed_at', { withTimezone: true }),
  /** This signer declined. The request stays open for the others. */
  declinedAt: timestamp('declined_at', { withTimezone: true }),
  /**
   * Who declined, as they were when they did (migration 0081), written in the same statement as
   * `declined_at`: the name and the title, each cleaned to plain words, nothing else. Empty text
   * means a snapshot was taken and nothing usable was left; null means the decline predates it.
   */
  declinedName: text('declined_name'),
  declinedTitle: text('declined_title'),
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  notifiedBy: text('notified_by'),
  ...timestamps,
}, (table) => [
  primaryKey({ columns: [table.requestId, table.userId] }),
  uniqueIndex('wallet_signing_signers_request_address_unique').on(table.requestId, table.address),
  index('wallet_signing_signers_user_idx').on(table.userId, table.orgId),
]);

/**
 * An owner's consent to a single-signer business wallet (D1: "1-of-1 only if
 * the business explicitly chooses it"). In a business with several owners, a
 * wallet one member can sign alone is built only once every other owner has
 * agreed to that exact wallet address, which the member keys and threshold
 * determine (migration 0034).
 */
export const walletSingleSignerConsents = pgTable('wallet_single_signer_consents', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  walletAddress: text('wallet_address').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.userId, table.walletAddress] }),
]);

/**
 * An address the business proved belongs to its payee (§4.7 builds the
 * proof). A1 §2.3: only such an address may be tagged WALLET on a
 * SpendPolicy (migration 0036). Evidence is kept as a hash.
 */
export const walletOwnershipProofs = pgTable('wallet_ownership_proofs', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  address: text('address').notNull(),
  method: text('method').notNull(),
  evidenceSha256: text('evidence_sha256').notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.address] }),
]);

/**
 * The link Splash sends a self-custody supplier to prove it holds the wallet
 * (v2 §4.7, D5b; migration 0047). The token in the link is kept only as its
 * SHA-256. Used once, whatever the outcome; the nonce is unique for ever.
 */
export const recipientOwnershipChallenges = pgTable('recipient_ownership_challenges', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  recipientId: text('recipient_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  address: text('address').notNull(),
  tokenSha256: text('token_sha256').notNull().unique('recipient_ownership_challenges_token_unique'),
  nonce: text('nonce').notNull().unique('recipient_ownership_challenges_nonce_unique'),
  message: text('message').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdBy: text('created_by').notNull(),
  sentTo: text('sent_to'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  outcome: text('outcome'),
  /** The recipient's ownership epoch when the challenge was made (0048). */
  recipientEpoch: integer('recipient_epoch').notNull().default(0),
}, (table) => [
  index('recipient_ownership_challenges_recipient_idx').on(table.orgId, table.recipientId, table.createdAt),
]);

/**
 * The receipt of a cross-chain USDC payment over CCTP V2 (v2 §4.7, D5c;
 * migration 0047): the burn on Sui, Circle's attestation, the mint on the
 * destination chain. Once per business and payment; forward only.
 */
export const crossChainTransfers = pgTable('cross_chain_transfers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  paymentRef: text('payment_ref').notNull(),
  recipientId: text('recipient_id').references(() => suppliers.id, { onDelete: 'set null' }),
  destinationChain: text('destination_chain').notNull(),
  destinationDomain: integer('destination_domain').notNull(),
  mintRecipient: text('mint_recipient').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxBridgeFeeMinor: bigint('max_bridge_fee_minor', { mode: 'bigint' }).notNull().default(0n),
  status: text('status').notNull(),
  /** Several receipts may share one burn: one owners' transaction may pay several cross-chain payments (0056). */
  burnDigest: text('burn_digest'),
  burnedAt: timestamp('burned_at', { withTimezone: true }),
  message: text('message'),
  messageNonce: text('message_nonce').unique('cross_chain_transfers_nonce_unique'),
  attestation: text('attestation'),
  attestedAt: timestamp('attested_at', { withTimezone: true }),
  mintedAmountMinor: bigint('minted_amount_minor', { mode: 'bigint' }),
  mintTxHash: text('mint_tx_hash'),
  mintedAt: timestamp('minted_at', { withTimezone: true }),
  sandbox: boolean('sandbox').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique('cross_chain_transfers_payment_unique').on(table.orgId, table.paymentRef),
  // One EVM transaction may carry several messages' mints (0048).
  unique('cross_chain_transfers_mint_unique').on(table.destinationChain, table.mintTxHash, table.messageNonce),
  index('cross_chain_transfers_burn_idx').on(table.burnDigest),
]);

/**
 * Who did what with the Business Splash Wallet's off-chain authority: an
 * owner appointing or revoking a person in charge, a migration sign-off, a
 * staff member's approval ask and what became of it (migration 0035).
 * Append-only: a trigger refuses UPDATE and DELETE.
 */
export const walletAuthorityEvents = pgTable('wallet_authority_events', {
  id: text('id').primaryKey(),
  /** The order events happened in, even within one clock tick. */
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** A user id, or `operator:<email>` for a Splash operator. No foreign key: the trail outlives the user (0037). */
  actorUserId: text('actor_user_id').notNull(),
  action: text('action').notNull(),
  subjectUserId: text('subject_user_id'),
  ref: text('ref'),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('wallet_authority_events_org_idx').on(table.orgId, table.createdAt),
  index('wallet_authority_events_ref_idx').on(table.ref).where(sql`${table.action} in ('deposit_review_released', 'deposit_review_refused')`),
]);

/**
 * Backup keys (migration 0113, lib/server/backup-keys.ts): an owner's spare, or
 * the key somebody else keeps. The public half only; a new one of the same kind
 * retires the one before it, which the wallet may still hold for a while.
 */
export const walletBackupKeys = pgTable('wallet_backup_keys', {
  /** `bk_…`, which is also how a signing request names this signer. */
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  kind: text('kind').$type<'spare' | 'holder'>().notNull(),
  /** Whose spare it is, or the owner who made it for the person keeping it. No foreign key: the wallet may hold the key longer than the business has the person. */
  ownerUserId: text('owner_user_id').notNull(),
  holderName: text('holder_name'),
  holderRole: text('holder_role'),
  /** 33-byte compressed key, base64. */
  publicKey: text('public_key').notNull(),
  suiAddress: text('sui_address').notNull(),
  /** The browser's own id of this passkey, base64url, so it can be asked for by name on any computer. */
  credentialId: text('credential_id').notNull(),
  rpId: text('rp_id').notNull(),
  /** The last time it signed something here, so it is known to work. */
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
  retiredAt: timestamp('retired_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('wallet_backup_keys_public_key').on(table.publicKey),
  uniqueIndex('wallet_backup_keys_one_holder').on(table.orgId).where(sql`${table.kind} = 'holder' and ${table.retiredAt} is null`),
  uniqueIndex('wallet_backup_keys_one_spare').on(table.orgId, table.ownerUserId).where(sql`${table.kind} = 'spare' and ${table.retiredAt} is null`),
  index('wallet_backup_keys_org_idx').on(table.orgId),
]);

export type LostKeyStatus = 'checking' | 'approving' | 'ready' | 'changing' | 'done' | 'refused' | 'cancelled';

/** One owner's lost key, from the report to the new key in the wallet (migration 0113, lib/server/lost-key.ts). */
export const lostKeyRequests = pgTable('lost_key_requests', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  note: text('note'),
  status: text('status').$type<LostKeyStatus>().notNull(),
  /** The lost key as the wallet holds it, base64 with its flag byte. */
  oldPublicKey: text('old_public_key').notNull(),
  /** `operator:<email>`, and how they checked who it is. For Splashz only. */
  checkedBy: text('checked_by'),
  checkedHow: text('checked_how'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  /** Another owner's user id, or the backup key's id. */
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  readyUntil: timestamp('ready_until', { withTimezone: true }),
  newPublicKey: text('new_public_key'),
  closedBy: text('closed_by'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('lost_key_requests_one_open').on(table.orgId, table.userId).where(sql`${table.status} in ('checking', 'approving', 'ready', 'changing')`),
  index('lost_key_requests_status_idx').on(table.status, table.createdAt),
]);

/** A code at sign-in on a new device: one row per person who set it up (migration 0114, lib/server/sign-in-codes.ts). */
export const signInCodes = pgTable('sign_in_codes', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** The code app's secret, sealed. The time step last used is kept, so one code works once. */
  appSecret: text('app_secret'),
  appLastStep: integer('app_last_step'),
  pendingSecret: text('pending_secret'),
  pendingUntil: timestamp('pending_until', { withTimezone: true }),
  shownCodeHash: text('shown_code_hash'),
  shownUntil: timestamp('shown_until', { withTimezone: true }),
  /** Null while it is off. */
  onAt: timestamp('on_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export type DeviceKind = 'computer' | 'phone' | 'tablet';

/** A device that signed in with a code. A trusted one is not asked again (migration 0114). */
export const signInDevices = pgTable('sign_in_devices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  name: text('name').notNull(),
  kind: text('kind').$type<DeviceKind>().notNull(),
  trusted: boolean('trusted').notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [uniqueIndex('sign_in_devices_token').on(table.userId, table.tokenHash)]);

export const signInRecoveryCodes = pgTable('sign_in_recovery_codes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [uniqueIndex('sign_in_recovery_codes_code').on(table.userId, table.codeHash)]);

/** A right password (or Google) that still waits for its code: ten minutes, five tries, one use (migration 0114). */
export const signInWaiting = pgTable('sign_in_waiting', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  credentialVersion: integer('credential_version').notNull(),
  remember: boolean('remember').notNull(),
  deviceName: text('device_name').notNull(),
  deviceKind: text('device_kind').$type<DeviceKind>().notNull(),
  suiAddress: text('sui_address'),
  orgId: text('org_id'),
  /** Set when this sign-in may put new codes in place of the old ones (migration 0115). */
  resetId: text('reset_id'),
  tries: integer('tries').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('sign_in_waiting_token').on(table.tokenHash),
  index('sign_in_waiting_user_idx').on(table.userId, table.expiresAt),
]);

export type CodeResetStatus = 'checking' | 'waiting' | 'done' | 'refused' | 'stopped';

/** Somebody with no way left to answer the code asks for new ones (migration 0115, lib/server/code-resets.ts). */
export const signInCodeResets = pgTable('sign_in_code_resets', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** The password it was asked with. A new password ends the request. */
  credentialVersion: integer('credential_version').notNull(),
  /** What the browser that asked holds. Only that browser can set the new codes. */
  tokenHash: text('token_hash').notNull(),
  /** The number the person reads to staff on the call. */
  numberHash: text('number_hash').notNull(),
  numberTries: integer('number_tries').notNull().default(0),
  deviceName: text('device_name').notNull(),
  note: text('note').notNull(),
  status: text('status').$type<CodeResetStatus>().notNull(),
  checkedBy: text('checked_by'),
  checkedHow: text('checked_how'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  opensAt: timestamp('opens_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  closedBy: text('closed_by'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('sign_in_code_resets_one_open').on(table.userId).where(sql`${table.status} in ('checking', 'waiting')`),
  uniqueIndex('sign_in_code_resets_token').on(table.tokenHash),
  index('sign_in_code_resets_status_idx').on(table.status, table.createdAt),
]);

/**
 * One staff login per person (migration 0102, lib/server/staff-accounts.ts).
 * Holds a hash of the password and of an unused link's token, never either one.
 */
export const staffAccounts = pgTable('staff_accounts', {
  id: text('id').primaryKey(),
  /** Trimmed and lower case. */
  email: text('email').notNull(),
  name: text('name').notNull(),
  /** compliance | operations */
  role: text('role').notNull(),
  /** requested | invited | active | declined | removed */
  status: text('status').notNull(),
  /** Added by the shared login while the first people were set up, so with no second approval. */
  bySharedLogin: boolean('by_shared_login').notNull().default(false),
  /** `staff:<id>`, or `operator:shared-login`. */
  requestedBy: text('requested_by').notNull(),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  passwordHash: text('password_hash'),
  /** Raised when the password changes or the person is removed: sessions made before end. */
  sessionVersion: integer('session_version').notNull().default(1),
  linkTokenHash: text('link_token_hash'),
  linkExpiresAt: timestamp('link_expires_at', { withTimezone: true }),
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  endedBy: text('ended_by'),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('staff_accounts_email_unique').on(table.email).where(sql`${table.status} in ('requested', 'invited', 'active')`),
  uniqueIndex('staff_accounts_link_unique').on(table.linkTokenHash).where(sql`${table.linkTokenHash} is not null`),
]);

/** The staff log: every change a staff member made (lib/staff/log.ts). Added to, never changed: the database refuses it (0117). */
export const staffEvents = pgTable('staff_events', {
  id: text('id').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  staffId: text('staff_id').references(() => staffAccounts.id),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('staff_events_action_idx').on(table.action, table.seq),
  index('staff_events_actor_idx').on(table.actor, table.seq),
]);

/** When each staff login's console last said it was open, and on which page (0117). Overwritten all the time: not a record. */
export const staffHere = pgTable('staff_here', {
  actor: text('actor').primaryKey(),
  page: text('page').notNull(),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
});

/**
 * The person in charge: an off-chain role an owner appoints and revokes, per
 * business (Sky, 25 Oct). With the owners, the highest authority, who signs
 * off a staff member's migration of their own USDC (migration 0035).
 */
export const walletPersonsInCharge = pgTable('wallet_persons_in_charge', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  grantedBy: text('granted_by').notNull(),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
  /** An owner's user id, or `operator:<email>` when a membership was removed (0037). */
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('wallet_persons_in_charge_active_unique').on(table.orgId, table.userId).where(sql`${table.revokedAt} is null`),
]);

/**
 * The Finance lead: one person per business whom an owner trusts with the
 * team (add, change and remove viewers, staff and approvers) and nothing else
 * that is an owner's. It sits on top of a membership, as the person in charge
 * does, and grants nothing unless the person is still an approver of this
 * business (migration 0066).
 */
export const walletFinanceLeads = pgTable('wallet_finance_leads', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  grantedBy: text('granted_by').notNull(),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('wallet_finance_leads_one_open').on(table.orgId).where(sql`${table.revokedAt} is null`),
]);

/**
 * Who may use Add funds and Withdraw inside the dashboard, granted by an
 * owner, member by member (migration 0066). Owners have both without a row.
 */
export const walletMemberAccess = pgTable('wallet_member_access', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  access: text('access').notNull(),
  grantedBy: text('granted_by').notNull(),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('wallet_member_access_one_open').on(table.orgId, table.userId, table.access).where(sql`${table.revokedAt} is null`),
  index('wallet_member_access_org_idx').on(table.orgId, table.userId),
]);

/**
 * An invitation to join a business's team (migration 0073). The person sees it
 * after signing in with the verified email it was sent to, and accepts or
 * declines; it ends after 7 days; its sender can withdraw it. There is no token
 * column on purpose: the signed-in person's own email finds it, so there is no
 * link to leak or replay.
 */
export const teamInvitations = pgTable('team_invitations', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** Lowercased, as users.email is. */
  email: text('email').notNull(),
  role: text('role').notNull(),
  invitedBy: text('invited_by').notNull(),
  /** pending, accepted, declined, withdrawn, expired */
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedBy: text('decided_by'),
  /** The email the invited person gets (migration 0082): null, sending, sent, failed or not_configured. */
  emailState: text('email_state'),
  /** Sends claimed. Part of the key given to the mail provider. */
  emailAttempts: integer('email_attempts').notNull().default(0),
  emailAttemptAt: timestamp('email_attempt_at', { withTimezone: true }),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  /** The provider's message id, when it gives one. Not a secret. */
  emailMessageRef: text('email_message_ref'),
}, (table) => [
  uniqueIndex('team_invitations_one_open').on(table.orgId, table.email).where(sql`${table.status} = 'pending'`),
  index('team_invitations_email_idx').on(table.email, table.status),
  index('team_invitations_org_idx').on(table.orgId, table.status),
]);

/**
 * A member's request to leave the business (migration 0073). Nothing changes
 * until an owner approves: the person keeps their access and any rule.
 */
export const teamLeaveRequests = pgTable('team_leave_requests', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** pending, approved, declined, withdrawn, closed (the person was removed another way) */
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedBy: text('decided_by'),
}, (table) => [
  uniqueIndex('team_leave_requests_one_open').on(table.orgId, table.userId).where(sql`${table.status} = 'pending'`),
  index('team_leave_requests_org_idx').on(table.orgId, table.status),
]);

/**
 * The highest authority's passkey-signed sign-off for one member moving the
 * USDC at one address into one business wallet (migration 0035).
 */
export const walletMigrationSignoffs = pgTable('wallet_migration_signoffs', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  memberUserId: text('member_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  fromAddress: text('from_address').notNull(),
  toWallet: text('to_wallet').notNull(),
  signedBy: text('signed_by').notNull(),
  message: text('message').notNull(),
  nonce: text('nonce').notNull().unique(),
  signature: text('signature'),
  signerAddress: text('signer_address'),
  signedAt: timestamp('signed_at', { withTimezone: true }),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('wallet_migration_signoffs_member_idx').on(table.orgId, table.memberUserId, table.fromAddress),
]);

/**
 * A request, by a staff member (or anyone but a viewer), that the owners
 * approve one open payment, for example one over the asker's spending rule.
 * `intent` is what the chain said when it was asked (migration 0035).
 */
export const walletApprovalAsks = pgTable('wallet_approval_asks', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  intentId: text('intent_id').notNull(),
  /** No foreign key: the ask outlives the user (0037). */
  requestedBy: text('requested_by').notNull(),
  intent: jsonb('intent').notNull(),
  note: text('note'),
  contentHash: text('content_hash').notNull(),
  walrusBlobId: text('walrus_blob_id').notNull(),
  /** open | signing | approved | declined | withdrawn */
  status: text('status').notNull(),
  signingRequestId: text('signing_request_id').references(() => walletSigningRequests.id),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  /** The deciding owner's name and title when they declined, as plain words (migration 0081); null before it, empty when nothing usable was left. */
  decidedName: text('decided_name'),
  decidedTitle: text('decided_title'),
  decisionNote: text('decision_note'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_approval_asks_open_unique').on(table.orgId, table.intentId).where(sql`${table.status} in ('open', 'signing')`),
  index('wallet_approval_asks_org_idx').on(table.orgId, table.status),
]);

/**
 * Each address of a member who was removed from a business (migration 0037).
 * Their spending rule lives on chain, beyond Splash's reach: until the
 * owners' quorum takes it back the index shows it as orphaned. Resolved when
 * an executed spending-rule change removes that spender from the policy.
 */
export const walletOffboardedSpenders = pgTable('wallet_offboarded_spenders', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull(),
  address: text('address').notNull(),
  /** removed */
  reason: text('reason').notNull(),
  offboardedBy: text('offboarded_by').notNull(),
  offboardedAt: timestamp('offboarded_at', { withTimezone: true }).notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, (table) => [
  index('wallet_offboarded_spenders_org_idx').on(table.orgId, table.address).where(sql`${table.resolvedAt} is null`),
]);

/* ── Funding the Business Splash Wallet (v2 §4.3, migration 0038) ───────── */

/**
 * A bank account in the company's name, a card, or a wallet the business
 * proved it controls. Identified by `fingerprint`, a SHA-256 of the account,
 * card or address: no full account or card number is stored.
 */
export const fundingSources = pgTable('funding_sources', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** bank_account | card | wallet */
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  holderName: text('holder_name'),
  fingerprint: text('fingerprint').notNull(),
  last4: text('last4'),
  /** Wallets: SUI | SOLANA | EVM, and the address in normalized form. */
  chain: text('chain'),
  address: text('address'),
  /** Cards and bank accounts seen through a funding partner. */
  provider: text('provider'),
  /** pending | verified | rejected | revoked */
  status: text('status').notNull(),
  /** company_name | wallet_signature | first_use */
  method: text('method'),
  evidenceSha256: text('evidence_sha256'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifiedBy: text('verified_by'),
  rejectedReason: text('rejected_reason'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  firstUseAt: timestamp('first_use_at', { withTimezone: true }),
  /** passed | failed */
  firstUseResult: text('first_use_result'),
  firstUseDetail: text('first_use_detail'),
  createdBy: text('created_by').notNull(),
  /** A proven wallet that may also receive money (0106): from `withdrawFrom`, 24 hours after the owners approved it. */
  canWithdraw: boolean('can_withdraw').notNull().default(false),
  withdrawFrom: timestamp('withdraw_from', { withTimezone: true }),
  /** The owner who asked for money out, and the one who approved it (the same person only where there is one owner). */
  withdrawRequestedBy: text('withdraw_requested_by'),
  withdrawRequestedAt: timestamp('withdraw_requested_at', { withTimezone: true }),
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** The kind of signature that proved it: key | multisig | zklogin | passkey | personal_sign | ed25519 */
  proofKind: text('proof_kind'),
  ...timestamps,
}, (table) => [
  // One live row per source: a revoked one may be added again (0039).
  uniqueIndex('funding_sources_org_fingerprint_live_unique').on(table.orgId, table.kind, table.fingerprint).where(sql`${table.status} <> 'revoked'`),
  index('funding_sources_wallet_idx').on(table.orgId, table.chain, table.address),
]);

/** The single-use message a business signs to prove it controls a wallet. */
export const fundingSourceChallenges = pgTable('funding_source_challenges', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  sourceId: text('source_id').notNull().references(() => fundingSources.id),
  message: text('message').notNull(),
  nonce: text('nonce').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One top-up into the business wallet. `id` is the idempotency key a funding
 * partner gets; `client_key` makes a retried click open nothing new.
 */
export const fundingIntents = pgTable('funding_intents', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  /** provider | wallet | cctp | swap */
  channel: text('channel').notNull(),
  provider: text('provider'),
  method: text('method'),
  sourceId: text('source_id').references(() => fundingSources.id),
  asset: text('asset').notNull(),
  sourceChain: text('source_chain'),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  /** The business wallet, read from the chain when the intent was made. */
  walletAddress: text('wallet_address').notNull(),
  quote: jsonb('quote'),
  instructions: jsonb('instructions'),
  /** awaiting_funds | provider_pending | arrived | failed | expired | cancelled */
  status: text('status').notNull(),
  providerRef: text('provider_ref'),
  /** top_up | transfer_top_up */
  purpose: text('purpose').notNull(),
  transferRef: text('transfer_ref'),
  arrivedDepositId: text('arrived_deposit_id'),
  failure: text('failure'),
  /** Where the money is from, as the business declared it when the top-up was made (lib/funding/declaration.ts). */
  declaration: jsonb('declaration'),
  createdBy: text('created_by').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('funding_intents_client_key_unique').on(table.orgId, table.clientKey),
  uniqueIndex('funding_intents_provider_ref_unique').on(table.provider, table.providerRef).where(sql`${table.providerRef} is not null`),
  index('funding_intents_org_idx').on(table.orgId, table.status),
]);

/** Money that arrived in the business wallet, as the chain recorded it. */
/**
 * A business's receiving account at NEAR Intents (0089): its own account
 * there, controlled by one person's passkey, with permanent addresses on
 * other chains. Splash stores the passkey's PUBLIC key and the addresses.
 * It holds no key that can move what is in the account, and no session or
 * refresh token for it: every move is signed on the owner's device.
 *
 * One per business. The account id is derived from the public key
 * (lib/funding/intents-account.ts), so the row cannot name an account the
 * stored key does not control.
 */
export const receivingAccounts = pgTable('receiving_accounts', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** "0x" + 40 hex: the account at NEAR Intents. */
  accountId: text('account_id').notNull(),
  /** The passkey that controls it. Revoking the passkey does not close the account: only that passkey can ever move what is in it. */
  credentialId: text('credential_id').notNull().references(() => passkeyCredentials.id),
  /** The passkey's public key (33-byte compressed P-256, base64), as it was when the account was opened. */
  publicKey: text('public_key').notNull(),
  rpId: text('rp_id').notNull(),
  /** [{ chain, chainLabel, address, coins }]: the permanent addresses, as the route gave them and Splash checked them. */
  addresses: jsonb('addresses').notNull().default(sql`'[]'::jsonb`),
  openedBy: text('opened_by').notNull().references(() => users.id),
  /** The one key change in flight on this account (migration 0090), and until when it holds. */
  keyChangeKeyId: text('key_change_key_id'),
  keyChangeUntil: timestamp('key_change_until', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('receiving_accounts_org_unique').on(table.orgId),
  uniqueIndex('receiving_accounts_account_unique').on(table.accountId),
]);

/**
 * The passkeys that can move money out of a receiving account (migration
 * 0090). Every key on the account can move the money alone; the contract,
 * not this table, says which keys are on it.
 */
export const receivingAccountKeys = pgTable('receiving_account_keys', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  accountId: text('account_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id),
  credentialId: text('credential_id').notNull().references(() => passkeyCredentials.id),
  /** 33-byte compressed P-256, base64, as Splash stores passkeys. */
  publicKey: text('public_key').notNull(),
  /** "p256:…", as NEAR Intents writes the key. */
  keyText: text('key_text').notNull(),
  /** requested (asked for, not on the account), active (on it), removed (taken off it, or a request withdrawn). */
  status: text('status').notNull(),
  /** The change being signed or sent: { action, payload, approverKeyId, approverUserId, preparedAt, sentAt?, txHash?, failure? }. */
  change: jsonb('change'),
  requestedAt: timestamp('requested_at', { withTimezone: true }),
  addedAt: timestamp('added_at', { withTimezone: true }),
  addedBy: text('added_by').references(() => users.id),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  removedBy: text('removed_by').references(() => users.id),
  ...timestamps,
}, (table) => [
  uniqueIndex('receiving_account_keys_key_unique').on(table.accountId, table.keyText),
  index('receiving_account_keys_org_idx').on(table.orgId),
]);

export const walletDeposits = pgTable('wallet_deposits', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  walletAddress: text('wallet_address').notNull(),
  suiDigest: text('sui_digest').notNull(),
  coinType: text('coin_type').notNull(),
  /** USDC | USDT | USDSUI, or a Sui-issued coin kept as it is (lib/funding/sui-stablecoins.ts) */
  asset: text('asset').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  channel: text('channel').notNull(),
  intentId: text('intent_id').references(() => fundingIntents.id),
  sourceId: text('source_id').references(() => fundingSources.id),
  sender: text('sender'),
  originChain: text('origin_chain'),
  originAddress: text('origin_address'),
  /** held | cleared | blocked | returned */
  status: text('status').notNull(),
  holdReasons: jsonb('hold_reasons').notNull().default(sql`'[]'::jsonb`),
  screening: jsonb('screening').notNull(),
  firstUse: boolean('first_use').notNull().default(false),
  arrivedAt: timestamp('arrived_at', { withTimezone: true }),
  /** arrival: what the transaction delivered (or a CCTP mint, up to what Circle minted). remainder: the rest of a mixed CCTP transaction, the sender's (0039). */
  part: text('part').notNull().default('arrival'),
  /** Status returned (0106): the owners' transaction that sent it back, and when. */
  returnedDigest: text('returned_digest'),
  returnedAt: timestamp('returned_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_deposits_arrival_part_unique').on(table.suiDigest, table.walletAddress, table.coinType, table.part),
  index('wallet_deposits_org_idx').on(table.orgId, table.status),
  index('wallet_deposits_intent_idx').on(table.orgId, table.intentId),
]);

/**
 * The deposit watcher's place in a business wallet's history (0039): the
 * indexer's cursor, and the net USDC every transaction it has read moved in
 * or out. USDC the balance shows beyond that is unaccounted and withheld.
 */
export const walletDepositSync = pgTable('wallet_deposit_sync', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  walletAddress: text('wallet_address').notNull(),
  usdcType: text('usdc_type').notNull(),
  cursor: text('cursor'),
  netUsdcMinor: bigint('net_usdc_minor', { mode: 'bigint' }).notNull().default(0n),
  txCount: integer('tx_count').notNull().default(0),
  syncedAt: timestamp('synced_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  primaryKey({ columns: [table.orgId, table.walletAddress] }),
]);

/** Every funding-source change, append-only (0039): who, what, with what evidence. */
export const fundingSourceEvents = pgTable('funding_source_events', {
  id: text('id').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** Null only for a change of the business's saved_wallets_only setting (0106). */
  sourceId: text('source_id').references(() => fundingSources.id),
  /** A user id, or `system` for a first-use check run on a deposit. */
  actorUserId: text('actor_user_id').notNull(),
  /** added | verified | revoked | first_use_passed | first_use_failed | withdraw_requested | withdraw_approved | withdraw_cancelled | saved_wallets_only_on | saved_wallets_only_off */
  action: text('action').notNull(),
  evidenceSha256: text('evidence_sha256'),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('funding_source_events_org_idx').on(table.orgId, table.createdAt),
]);

/**
 * Money out to the business's own saved wallet (0106, lib/server/own-wallet-withdrawals.ts).
 * How it stands is its signing request's (dedupe key `own:<id>`), never copied here.
 */
export const ownWalletWithdrawals = pgTable('own_wallet_withdrawals', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  sourceId: text('source_id').notNull().references(() => fundingSources.id),
  destination: text('destination').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('own_wallet_withdrawals_client_key_unique').on(table.orgId, table.clientKey),
  index('own_wallet_withdrawals_org_idx').on(table.orgId, table.createdAt),
  index('own_wallet_withdrawals_source_idx').on(table.orgId, table.sourceId),
]);

/** Each funding-partner webhook, once. */
export const fundingProviderEvents = pgTable('funding_provider_events', {
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull(),
  orgId: text('org_id').references(() => organizations.id),
  intentId: text('intent_id'),
  status: text('status').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.provider, table.eventId] }),
]);

/**
 * Each transfer on a NEAR Intents origin chain counts for one top-up or move
 * at most (migration 0097; BSC build spec 4.2 rule 7). The key is the chain,
 * the transaction hash, and the transfer within it:
 *   EVM token (Arbitrum, Robinhood Chain, BNB Chain) and Tron TRC-20: the
 *     position of its Transfer log in the transaction's receipt.
 *   -1, the whole transaction, where the reader takes one payment per
 *     transaction: the chain's own coin on an EVM chain, TRX, and Solana
 *     (SPL and SOL: what the address received in that transaction).
 * `chain` is Splash's name for it (OriginChain: BSC is chain id 56), and
 * `tx_hash` is lower case where the chain's hashes are hex.
 */
export const fundingOriginTransfers = pgTable('funding_origin_transfers', {
  chain: text('chain').notNull(),
  txHash: text('tx_hash').notNull(),
  logIndex: integer('log_index').notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  intentId: text('intent_id').notNull().references(() => fundingIntents.id),
  claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.chain, table.txHash, table.logIndex] }),
  index('funding_origin_transfers_intent_idx').on(table.orgId, table.intentId),
]);

/* ── Withdrawals to the business's own bank (v2 §4.4, migration 0040) ──── */

/**
 * The business's own bank account, stored only once the holder name, as given
 * and as the partner's name enquiry returns it from the bank, both match the
 * business's registered name. The account number and the beneficiary salt
 * are sealed (lib/payouts/withdrawal-rules.ts); `beneficiary_ref` is the
 * stable commitment a bank-payout intent carries.
 */
export const withdrawalDestinations = pgTable('withdrawal_destinations', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  partner: text('partner').notNull(),
  country: text('country').notNull(),
  currency: text('currency').notNull(),
  bankCode: text('bank_code').notNull(),
  holderName: text('holder_name').notNull(),
  bankHolderName: text('bank_holder_name').notNull(),
  nameCheckRef: text('name_check_ref').notNull(),
  fingerprint: text('fingerprint').notNull(),
  last4: text('last4').notNull(),
  accountSealed: text('account_sealed').notNull(),
  beneficiarySaltSealed: text('beneficiary_salt_sealed').notNull(),
  beneficiaryRef: text('beneficiary_ref').notNull(),
  label: text('label').notNull(),
  /** own_account (a withdrawal) | supplier (a payout to another business, 0042) */
  kind: text('kind').notNull().default('own_account'),
  /** A supplier's ISO 20022 party (structured address, registration), sealed like the account (0042). */
  partySealed: text('party_sealed'),
  /** The payer's relationship to a supplier (lib/payments/iso20022.ts RELATIONSHIPS) (0042). */
  relationship: text('relationship'),
  /** verified | revoked */
  status: text('status').notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
  verifiedBy: text('verified_by').notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('withdrawal_destinations_live_unique').on(table.orgId, table.partner, table.fingerprint).where(sql`${table.status} <> 'revoked'`),
  index('withdrawal_destinations_org_idx').on(table.orgId, table.status),
]);

/** The business's fixed deposit address with a payout partner, verified once by a test deposit. */
export const partnerDepositAddresses = pgTable('partner_deposit_addresses', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  partner: text('partner').notNull(),
  address: text('address').notNull(),
  accountRef: text('account_ref').notNull(),
  /** pending_test | test_requested | test_sent | verified | revoked */
  status: text('status').notNull(),
  testAmountMinor: bigint('test_amount_minor', { mode: 'bigint' }).notNull(),
  testRequestId: text('test_request_id'),
  testDigest: text('test_digest'),
  testWallet: text('test_wallet'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('partner_deposit_addresses_live_unique').on(table.orgId, table.partner).where(sql`${table.status} <> 'revoked'`),
  uniqueIndex('partner_deposit_addresses_address_unique').on(table.partner, table.address).where(sql`${table.status} <> 'revoked'`),
  uniqueIndex('partner_deposit_addresses_account_ref_unique').on(table.partner, table.accountRef).where(sql`${table.status} <> 'revoked'`),
  uniqueIndex('partner_deposit_addresses_test_digest_unique').on(table.testDigest).where(sql`${table.testDigest} is not null`),
]);

/** One withdrawal from the business wallet to the business's own bank. */
export const withdrawals = pgTable('withdrawals', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  requestHash: text('request_hash').notNull(),
  partner: text('partner').notNull(),
  destinationId: text('destination_id').notNull().references(() => withdrawalDestinations.id),
  depositAddressId: text('deposit_address_id').notNull().references(() => partnerDepositAddresses.id),
  depositAddress: text('deposit_address').notNull(),
  walletAddress: text('wallet_address').notNull(),
  paymentRef: text('payment_ref').notNull(),
  /** The on-chain intent id, derived from the account and payment_ref: the partner's idempotency key. */
  intentId: text('intent_id').notNull(),
  beneficiaryRef: text('beneficiary_ref').notNull(),
  commitmentSaltSealed: text('commitment_salt_sealed').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxFeeMinor: bigint('max_fee_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  rateMicro: bigint('rate_micro', { mode: 'bigint' }).notNull(),
  receiveMinor: bigint('receive_minor', { mode: 'bigint' }).notNull(),
  quote: jsonb('quote').notNull(),
  quoteRef: text('quote_ref').notNull(),
  quoteExpiresAt: timestamp('quote_expires_at', { withTimezone: true }).notNull(),
  partnerRef: text('partner_ref'),
  signingRequestId: text('signing_request_id'),
  suiDigest: text('sui_digest'),
  settlementPostedAt: timestamp('settlement_posted_at', { withTimezone: true }),
  bankRef: text('bank_ref'),
  returnDigest: text('return_digest'),
  /** The USDC a return put back in the wallet, as the chain shows it (0041). */
  returnedMinor: bigint('returned_minor', { mode: 'bigint' }),
  /** When the executed transaction's IntentCreated event was read and named this intent id (0041). */
  intentConfirmedAt: timestamp('intent_confirmed_at', { withTimezone: true }),
  /** Why the digest is held back from the partner, for ops (0041). */
  settlementHold: text('settlement_hold'),
  /** withdrawal (to the business's own bank) | supplier_payout (to a supplier's bank) (0042). */
  kind: text('kind').notNull().default('withdrawal'),
  /** ISO 20022 ExternalPurpose1Code (0042). */
  purposeCode: text('purpose_code'),
  /** The masked pacs.008-style evidence of what the partner was sent (lib/payments/iso20022.ts pacs008Evidence) (0042). */
  iso20022: jsonb('iso20022'),
  /** A withdrawal row written before its ISO 20022 copy was kept (0044); every newer row carries one. */
  iso20022Legacy: boolean('iso20022_legacy').notNull().default(false),
  /** How often Splash asked the partner for a failed payout's USDC back (0044). */
  returnAsks: integer('return_asks').notNull().default(0),
  returnAskedAt: timestamp('return_asked_at', { withTimezone: true }),
  /** When the partner accepted the return; null while it is still owed (0044). */
  returnAcceptedAt: timestamp('return_accepted_at', { withTimezone: true }),
  /** preparing | awaiting_signatures | sent | partner_received | paid_out | failed | returned | cancelled */
  status: text('status').notNull(),
  failure: text('failure'),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('withdrawals_client_key_unique').on(table.orgId, table.clientKey),
  uniqueIndex('withdrawals_intent_unique').on(table.intentId),
  uniqueIndex('withdrawals_payment_ref_unique').on(table.paymentRef),
  uniqueIndex('withdrawals_partner_ref_unique').on(table.partner, table.partnerRef).where(sql`${table.partnerRef} is not null`),
  uniqueIndex('withdrawals_sui_digest_unique').on(table.suiDigest).where(sql`${table.suiDigest} is not null`),
  uniqueIndex('withdrawals_return_digest_unique').on(table.returnDigest).where(sql`${table.returnDigest} is not null`),
  index('withdrawals_org_idx').on(table.orgId, table.status),
  index('withdrawals_org_kind_idx').on(table.orgId, table.kind, table.status),
  index('withdrawals_return_owed_idx').on(table.status).where(sql`${table.status} = 'failed' and ${table.returnAcceptedAt} is null`),
]);

/**
 * Every on-chain return counted for a withdrawal or supplier payout, short or
 * whole (0043). A digest counts for one payout only, the first that claims it;
 * a payout's returned amount is the sum of its rows.
 */
export const withdrawalReturns = pgTable('withdrawal_returns', {
  digest: text('digest').primaryKey(),
  withdrawalId: text('withdrawal_id').notNull().references(() => withdrawals.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  creditedMinor: bigint('credited_minor', { mode: 'bigint' }).notNull(),
  checkpoint: bigint('checkpoint', { mode: 'bigint' }).notNull(),
  eventId: text('event_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('withdrawal_returns_withdrawal_idx').on(table.withdrawalId),
]);

/** Every withdrawal, destination and deposit-address change, append-only (0040). */
export const withdrawalEvents = pgTable('withdrawal_events', {
  id: text('id').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** destination | deposit_address | withdrawal */
  subject: text('subject').notNull(),
  subjectId: text('subject_id'),
  /** A user id, `system`, or `partner:<id>`. */
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('withdrawal_events_org_idx').on(table.orgId, table.createdAt),
]);

/**
 * A signed partner event Splash does not know (0044): acknowledged, changes
 * nothing, kept for ops. Only the type, status and event id, cut short.
 */
export const payoutPartnerUnknownEvents = pgTable('payout_partner_unknown_events', {
  partner: text('partner').notNull(),
  /** The event id, or a hash of the body when it has none. */
  eventKey: text('event_key').notNull(),
  eventId: text('event_id'),
  eventType: text('event_type').notNull(),
  eventStatus: text('event_status').notNull(),
  deliveries: integer('deliveries').notNull().default(1),
  firstReceivedAt: timestamp('first_received_at', { withTimezone: true }).notNull().defaultNow(),
  lastReceivedAt: timestamp('last_received_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.partner, table.eventKey] }),
]);

/** Each payout-partner webhook, once. */
export const payoutPartnerEvents = pgTable('payout_partner_events', {
  partner: text('partner').notNull(),
  eventId: text('event_id').notNull(),
  orgId: text('org_id').references(() => organizations.id),
  subjectId: text('subject_id'),
  status: text('status').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.partner, table.eventId] }),
]);

/* ── Compliance (v2 §4.6, migration 0045) ─────────────────────────────── */

/**
 * Every KYT screening of an address a business pays or is paid from: the
 * provider, its own reference and its verdict, or null when there was no
 * answer (an attempt is evidence too). Append-only: a trigger refuses UPDATE
 * and DELETE. A provider's reference is kept once per business.
 */
export const kytScreenings = pgTable('kyt_screenings', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** deposit | wallet_recipient | exchange_recipient | cross_chain_recipient */
  subjectKind: text('subject_kind').notNull(),
  chain: text('chain').notNull(),
  address: text('address').notNull(),
  txRef: text('tx_ref'),
  /** elliptic | chainalysis_sanctions | ofac_sdn | sandbox | none */
  provider: text('provider').notNull(),
  /** CLEAR | REVIEW | BLOCK, or null: unscreened. */
  verdict: text('verdict'),
  reference: text('reference'),
  riskScore: numeric('risk_score'),
  detail: text('detail').notNull(),
  screenedAt: timestamp('screened_at', { withTimezone: true }),
  requestedBy: text('requested_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('kyt_screenings_reference_unique').on(table.orgId, table.provider, table.reference, table.chain, table.address).where(sql`${table.reference} is not null`),
  index('kyt_screenings_subject_idx').on(table.orgId, table.chain, table.address, table.createdAt),
]);

/**
 * The Travel Rule message for one payment to an exchange recipient
 * (VASP-to-VASP through Sumsub), once per payment: `payment_ref` is the
 * on-chain intent id when the intent exists, else the signing request's id,
 * and it is Sumsub's txnId, so a retry names the same transfer. The status
 * moves forward only (lib/compliance/sumsub.ts travelRuleAdvances).
 */
export const travelRuleTransfers = pgTable('travel_rule_transfers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  paymentRef: text('payment_ref').notNull(),
  signingRequestId: text('signing_request_id'),
  exchange: text('exchange').notNull(),
  depositAddress: text('deposit_address').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  /** sha256 of the request Splash sent: a retry must send the same one. */
  requestHash: text('request_hash').notNull(),
  /** sumsub | sandbox */
  provider: text('provider').notNull(),
  sandbox: boolean('sandbox').notNull(),
  providerRef: text('provider_ref'),
  /** preparing | sending | unconfirmed | submitted | awaiting_counterparty | on_hold | approved | rejected */
  status: text('status').notNull(),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('travel_rule_transfers_payment_unique').on(table.orgId, table.paymentRef),
  uniqueIndex('travel_rule_transfers_provider_ref_unique').on(table.provider, table.providerRef).where(sql`${table.providerRef} is not null`),
]);

/**
 * What Zeke has already said once in a sign-in session (v2 §4.8): the
 * read-only limitation statement and the first-recipient nudge. One row per
 * org, session and notice; the primary key is the "once" — a claim is an
 * insert that either lands or conflicts, so two tabs, two instances or a
 * retried request cannot say it twice. `session_key` is an HMAC of the signed
 * session under a server secret (lib/server/zeke-session-notices.ts), never
 * the email. The money-moving statement is not here: it is said every time.
 *
 * No foreign key to organizations, on purpose: the sample workspace
 * ('demo-business') has no organizations row, and a claim that failed on a
 * missing org would turn into the ledger's unknown answer (the read statement
 * shown every turn, the nudge never). Rows are small, expire after 31 days and
 * carry nothing but the org id, so an orphan after an org is deleted is inert.
 */
export const zekeSessionNotices = pgTable('zeke_session_notices', {
  orgId: text('org_id').notNull(),
  sessionKey: text('session_key').notNull(),
  /** READ_LIMIT | FIRST_RECIPIENT */
  notice: text('notice').notNull(),
  shownAt: timestamp('shown_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.sessionKey, table.notice] }),
  index('zeke_session_notices_shown_at_idx').on(table.shownAt),
]);

/**
 * A near-threshold alert for one business's spending rules (v2 Phase 2;
 * migration 0051): lib/server/near-threshold.ts decides it from the chain.
 * Detective only. Unique on (org, content key), so a re-run records it once;
 * the row is the in-app alert, read by the business's owners only
 * (lib/server/near-threshold-store.ts).
 */
export const spendRuleAlerts = pgTable('spend_rule_alerts', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  contentKey: text('content_key').notNull(),
  /** near_threshold_repeat | same_recipient_many_spenders */
  kind: text('kind').notNull(),
  /** near_threshold | over_threshold */
  severity: text('severity').notNull(),
  policyId: text('policy_id').notNull(),
  recipient: text('recipient'),
  beneficiary: text('beneficiary'),
  spenders: jsonb('spenders').notNull(),
  countedMinor: text('counted_minor').notNull(),
  thresholdMinor: text('threshold_minor').notNull(),
  payments: integer('payments').notNull(),
  summary: text('summary').notNull(),
  detail: text('detail').notNull(),
  activeUntil: timestamp('active_until', { withTimezone: true }).notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('spend_rule_alerts_org_content_key_unique').on(table.orgId, table.contentKey),
  index('spend_rule_alerts_org_active_idx').on(table.orgId, table.activeUntil),
]);

/**
 * Subscription billing (A1 §6; migration 0052), behind
 * FEATURE_SUBSCRIPTION_BILLING, off. lib/server/subscription-billing.ts is
 * the only reader and writer, and nothing reaches it while the flag is off.
 */
export const subscriptionPlans = pgTable('subscription_plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(),
  /** calendar_month_utc, the only interval. */
  interval: text('interval').notNull().default('calendar_month_utc'),
  termMonths: integer('term_months').notNull().default(12),
  lifetimeCapMinor: bigint('lifetime_cap_minor', { mode: 'bigint' }),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export const subscriptions = pgTable('subscriptions', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  planId: text('plan_id').notNull().references(() => subscriptionPlans.id),
  /** pending | active | grace | lapsed | cancelled | replaced | ended | abandoned */
  status: text('status').notNull(),
  priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(),
  lifetimeCapMinor: bigint('lifetime_cap_minor', { mode: 'bigint' }),
  wallet: text('wallet').notNull(),
  financeAddress: text('finance_address').notNull(),
  allowanceName: text('allowance_name').notNull(),
  allowanceId: text('allowance_id'),
  allowanceCapId: text('allowance_cap_id'),
  termStart: timestamp('term_start', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  graceUntil: timestamp('grace_until', { withTimezone: true }),
  signingRequestId: text('signing_request_id'),
  cancelRequestId: text('cancel_request_id'),
  replacesId: text('replaces_id'),
  ...timestamps,
});

export const subscriptionPulls = pgTable('subscription_pulls', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  subscriptionId: text('subscription_id').notNull().references(() => subscriptions.id),
  /** YYYY-MM, the calendar month (UTC) billed. Unique per org. */
  period: text('period').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  /** awaiting_signature | submitted | succeeded | failed | superseded (never drawn; the month is billed again, migration 0053) */
  status: text('status').notNull(),
  txBytes: text('tx_bytes').notNull(),
  txDigest: text('tx_digest').notNull(),
  attempts: integer('attempts').notNull().default(1),
  failureReason: text('failure_reason'),
  succeededAt: timestamp('succeeded_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('subscription_pulls_org_period_unique').on(table.orgId, table.period).where(sql`status <> 'superseded'`),
  uniqueIndex('subscription_pulls_digest_unique').on(table.txDigest),
]);

export const subscriptionInvoices = pgTable('subscription_invoices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  pullId: text('pull_id').notNull().references(() => subscriptionPulls.id),
  number: text('number').notNull(),
  period: text('period').notNull(),
  planName: text('plan_name').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  /** Set when its pull was superseded (never drawn): the invoice is void. */
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('subscription_invoices_pull_unique').on(table.pullId),
  uniqueIndex('subscription_invoices_number_unique').on(table.number),
]);

export const subscriptionReceipts = pgTable('subscription_receipts', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  pullId: text('pull_id').notNull().references(() => subscriptionPulls.id),
  invoiceId: text('invoice_id').notNull().references(() => subscriptionInvoices.id),
  suiDigest: text('sui_digest').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('subscription_receipts_pull_unique').on(table.pullId),
  uniqueIndex('subscription_receipts_digest_unique').on(table.suiDigest),
]);

export const subscriptionNotices = pgTable('subscription_notices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  pullId: text('pull_id').notNull().references(() => subscriptionPulls.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** pull_failed */
  kind: text('kind').notNull(),
  /** sending | sent | failed */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(1),
  error: text('error'),
  ...timestamps,
}, (table) => [
  uniqueIndex('subscription_notices_pull_user_kind_unique').on(table.pullId, table.userId, table.kind),
]);

/** One owner emailed about one near-threshold alert; claimed before it is sent. */
export const spendRuleAlertDeliveries = pgTable('spend_rule_alert_deliveries', {
  id: text('id').primaryKey(),
  alertId: text('alert_id').notNull().references(() => spendRuleAlerts.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** email */
  channel: text('channel').notNull(),
  /** sending | sent | failed */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(1),
  providerRef: text('provider_ref'),
  error: text('error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('spend_rule_alert_deliveries_alert_user_channel_unique').on(table.alertId, table.userId, table.channel),
]);

/**
 * A swap or redemption from the business wallet, handed to its signers
 * (v2 D9, brief 5.7; migration 0055). Unique on (org, intent id): the
 * intent id is the idempotency key. lib/server/treasury-wallet-orders.ts.
 */
export const treasuryWalletOrders = pgTable('treasury_wallet_orders', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  intentId: text('intent_id').notNull(),
  /** swap (USDC to USDY) | redeem (USDY to USDC). */
  direction: text('direction').notNull(),
  amountInMinor: bigint('amount_in_minor', { mode: 'bigint' }).notNull(),
  minOutMinor: bigint('min_out_minor', { mode: 'bigint' }).notNull(),
  quotedOutMinor: bigint('quoted_out_minor', { mode: 'bigint' }).notNull(),
  priceMicros: bigint('price_micros', { mode: 'bigint' }).notNull(),
  requestHash: text('request_hash').notNull(),
  /** awaiting_signatures | executed | failed | expired | cancelled. */
  status: text('status').notNull(),
  sandbox: boolean('sandbox').notNull(),
  providerRef: text('provider_ref'),
  txDigest: text('tx_digest'),
  requestedBy: text('requested_by').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** The business wallet the order is bound to (migration 0056): its source, and the only recipient. */
  sourceAddress: text('source_address').notNull(),
  recipientAddress: text('recipient_address').notNull(),
  inCoinType: text('in_coin_type').notNull(),
  outCoinType: text('out_coin_type').notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  /** What the requester ticked before a swap (migration 0094): { version, ids, by, at }. Null on redemptions. */
  acknowledgements: jsonb('acknowledgements'),
  ...timestamps,
}, (table) => [
  uniqueIndex('treasury_wallet_orders_org_intent_unique').on(table.orgId, table.intentId),
  index('treasury_wallet_orders_org_created_idx').on(table.orgId, table.createdAt),
]);

/** The fund-manager referral for one business (migration 0055). lib/server/fund-referral-store.ts. */
export const treasuryFundReferrals = pgTable('treasury_fund_referrals', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  answers: jsonb('answers').notNull(),
  /** eligible | not_eligible. */
  outcome: text('outcome').notNull(),
  category: text('category'),
  assessedBy: text('assessed_by').notNull(),
  assessedAt: timestamp('assessed_at', { withTimezone: true }).notNull(),
  referralOpenedAt: timestamp('referral_opened_at', { withTimezone: true }),
  linkedReference: text('linked_reference'),
  linkedBy: text('linked_by'),
  linkedAt: timestamp('linked_at', { withTimezone: true }),
  /** When the fund manager confirmed the reference is this business's (migration 0056). */
  linkConfirmedAt: timestamp('link_confirmed_at', { withTimezone: true }),
  /** The latest row of treasuryFundReferralHistory with kind 'assessed'. */
  latestAssessmentId: text('latest_assessment_id').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('treasury_fund_referrals_linked_reference_unique').on(table.linkedReference).where(sql`${table.linkedReference} IS NOT NULL`),
]);

/** Everything that happened to a fund referral, append-only (migration 0056). lib/server/fund-referral-store.ts. */
export const treasuryFundReferralHistory = pgTable('treasury_fund_referral_history', {
  id: text('id').primaryKey(),
  /** The order things happened in, even within one millisecond. */
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** assessed | linked | released. */
  kind: text('kind').notNull(),
  actor: text('actor').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
  answers: jsonb('answers'),
  outcome: text('outcome'),
  category: text('category'),
  reference: text('reference'),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('treasury_fund_referral_history_org_seq_idx').on(table.orgId, table.seq),
]);

/**
 * A supplier's invoice the business is paying (v2 brief 5.8, Pay invoices;
 * migration 0057). lib/server/bills-store.ts is the only reader and writer.
 *
 * Intake reads it (Zeke and the parser), a person confirms what was read,
 * matches a verified recipient and schedules it; approval and payment run in
 * the payment flow, which reports back the intent and the Sui digest. The
 * status only moves forward (lib/bills/flow.ts), and every move is a guarded
 * UPDATE on the status it leaves.
 */
export const payableInvoices = pgTable('payable_invoices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** The client's idempotency key for the intake (a UUID), unique per org. */
  intakeKey: text('intake_key').notNull(),
  /** review | scheduled | approving | paid | cancelled. */
  status: text('status').notNull(),
  documentName: text('document_name'),
  documentSha256: text('document_sha256').notNull(),
  /** The text that was read, so the page can show where each value came from. */
  documentText: text('document_text'),
  /** lib/bills/extract.ts BillExtraction: every field, its confidence and why. */
  extraction: jsonb('extraction').notNull(),
  // What a person confirmed. Null until then.
  payeeName: text('payee_name'),
  payeeKey: text('payee_key'),
  invoiceNumber: text('invoice_number'),
  invoiceNumberKey: text('invoice_number_key'),
  /** Six decimals in `currency`. */
  amountMinor: bigint('amount_minor', { mode: 'bigint' }),
  currency: text('currency'),
  dueDate: text('due_date'),
  invoiceDate: text('invoice_date'),
  /** ISO 3166-1 alpha-2. */
  payeeCountry: text('payee_country'),
  confirmedBy: text('confirmed_by'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  duplicateAckBy: text('duplicate_ack_by'),
  duplicateAckReason: text('duplicate_ack_reason'),
  duplicateAckAt: timestamp('duplicate_ack_at', { withTimezone: true }),
  recipientId: text('recipient_id'),
  matchedBy: text('matched_by'),
  matchedAt: timestamp('matched_at', { withTimezone: true }),
  /** Why a recipient unlike the confirmed supplier was chosen (migration 0058). */
  matchReason: text('match_reason'),
  scheduledFor: text('scheduled_for'),
  scheduledBy: text('scheduled_by'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  /** The payment flow's intent for this invoice. One invoice, one intent. */
  paymentIntentId: text('payment_intent_id'),
  /** Bumped when an intent closes unpaid, is withdrawn, or the invoice goes
   *  back to review; part of the hand-off key (migration 0059). */
  paymentAttempt: integer('payment_attempt').notNull().default(0),
  approvalRequestedBy: text('approval_requested_by'),
  approvalRequestedAt: timestamp('approval_requested_at', { withTimezone: true }),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  suiDigest: text('sui_digest'),
  /** testnet | mainnet: where the digest is (migration 0058). */
  suiNetwork: text('sui_network'),
  receiptNo: text('receipt_no'),
  approvers: jsonb('approvers'),
  /** The self-billed e-invoice made for it, once (lib/myinvois/self-billed.ts). */
  myinvois: jsonb('myinvois'),
  myinvoisSha256: text('myinvois_sha256'),
  myinvoisGeneratedAt: timestamp('myinvois_generated_at', { withTimezone: true }),
  myinvoisGeneratedBy: text('myinvois_generated_by'),
  /** Who did what, appended to, never rewritten. */
  history: jsonb('history').notNull(),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('payable_invoices_org_intake_unique').on(table.orgId, table.intakeKey),
  index('payable_invoices_org_created_idx').on(table.orgId, table.createdAt),
  uniqueIndex('payable_invoices_payment_intent_unique').on(table.paymentIntentId),
  uniqueIndex('payable_invoices_sui_digest_unique').on(table.suiDigest),
  // Partial indexes (WHERE status IN scheduled/approving/paid) live in the SQL:
  // payable_invoices_number_once_unique (0057, by the typed supplier name) and
  // payable_invoices_recipient_number_once_unique (0058, by who is paid).
]);

/**
 * A payment started from Transfer (migration 0064): to a Splash business or a
 * saved wallet or exchange recipient. The client's key is unique per business.
 */
export const walletTransfers = pgTable('wallet_transfers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  requestHash: text('request_hash').notNull(),
  paymentRef: text('payment_ref').notNull(),
  route: text('route').notNull(),
  payeeKind: text('payee_kind').notNull(),
  recipientId: text('recipient_id'),
  businessId: text('business_id'),
  payeeName: text('payee_name').notNull(),
  payeeMasked: text('payee_masked'),
  payeeCountry: text('payee_country'),
  address: text('address').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxFeeMinor: bigint('max_fee_minor', { mode: 'bigint' }).notNull(),
  feeKind: integer('fee_kind').notNull(),
  reference: text('reference'),
  signingRequestId: text('signing_request_id').references(() => walletSigningRequests.id),
  askId: text('ask_id').references(() => walletApprovalAsks.id),
  requestedBy: text('requested_by').notNull(),
  /** The hash of the sealed record made for this payment (hex, sha256 of the plain record) and its Walrus blob id (hex): what the chain anchors, kept so later decision records can name it (migration 0085). */
  recordHash: text('record_hash'),
  recordBlobId: text('record_blob_id'),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_transfers_org_key_unique').on(table.orgId, table.clientKey),
  uniqueIndex('wallet_transfers_org_ref_unique').on(table.orgId, table.paymentRef),
  index('wallet_transfers_org_created_idx').on(table.orgId, table.createdAt),
  index('wallet_transfers_request_idx').on(table.signingRequestId),
  index('wallet_transfers_org_requester_idx').on(table.orgId, table.requestedBy),
]);

/**
 * One decision about a payment (migration 0085): a signature, a decline, or an owner's answer to a staff member's ask. Internal ids,
 * times and hashes ONLY: no name is stored here. The name and title are inside the sealed decision record (Seal, on Walrus), which
 * `content_hash` is the hash of and `walrus_blob_id` points at. Never rewritten: the one allowed change is sealing it, once.
 */
export const paymentTrailEvents = pgTable('payment_trail_events', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  transferId: text('transfer_id').notNull().references(() => walletTransfers.id, { onDelete: 'cascade' }),
  signingRequestId: text('signing_request_id'),
  askId: text('ask_id'),
  userId: text('user_id').notNull(),
  /** The person's role in the business when they decided: owner, approver, staff or viewer. */
  role: text('role').notNull(),
  kind: text('kind').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
  /** The payment's own record hash (hex) this decision is bound to; null for a payment made before records were kept with it. */
  baseHash: text('base_hash'),
  contentHash: text('content_hash'),
  walrusBlobId: text('walrus_blob_id'),
  sealedAt: timestamp('sealed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('payment_trail_events_decision_unique').on(table.transferId, table.userId, table.kind),
  index('payment_trail_events_org_transfer_idx').on(table.orgId, table.transferId),
]);

/**
 * Which key opens which sealed record (migration 0100, lib/server/sealed-records.ts). One row per file written, for a payment or a
 * decision about one. References only: nothing a record says is here. Added, never changed.
 */
export const sealedRecords = pgTable('sealed_records', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** payment | decision */
  subjectKind: text('subject_kind').notNull(),
  /** The id the record names: a transfer, batch, payout or withdrawal key, or the decision's row. */
  subjectId: text('subject_id').notNull(),
  /** sha256 of the plain record (hex), as the payment holds it. */
  contentHash: text('content_hash').notNull(),
  /** The Walrus file id (hex of its text), as the payment holds it. */
  walrusBlobId: text('walrus_blob_id').notNull(),
  sealPolicyId: text('seal_policy_id').notNull(),
  /** live | sandbox */
  mode: text('mode').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('sealed_records_org_blob_idx').on(table.orgId, table.walrusBlobId),
  index('sealed_records_org_subject_idx').on(table.orgId, table.subjectKind, table.subjectId),
]);

/**
 * The message a staff member read and confirmed before paying an exchange
 * account alone (migration 0077): the exact payload, the exact text it was
 * hashed from, bound to the intent id and the payment. Never rewritten.
 */
export const walletTransferDisclosures = pgTable('wallet_transfer_disclosures', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  transferId: text('transfer_id').notNull().references(() => walletTransfers.id, { onDelete: 'cascade' }),
  intentId: text('intent_id').notNull(),
  paymentRef: text('payment_ref').notNull(),
  signingRequestId: text('signing_request_id'),
  payload: jsonb('payload').notNull(),
  canonical: text('canonical').notNull(),
  payloadHash: text('payload_hash').notNull(),
  confirmedBy: text('confirmed_by').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('wallet_transfer_disclosures_transfer_unique').on(table.orgId, table.transferId),
  uniqueIndex('wallet_transfer_disclosures_intent_unique').on(table.orgId, table.intentId),
  index('wallet_transfer_disclosures_request_idx').on(table.orgId, table.signingRequestId),
]);

/** A link made to share a receipt (migration 0064). Only the token's hash is kept. */
export const paymentReceiptShares = pgTable('payment_receipt_shares', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  paymentRef: text('payment_ref').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdBy: text('created_by').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('payment_receipt_shares_hash_unique').on(table.tokenHash),
  index('payment_receipt_shares_org_ref_idx').on(table.orgId, table.paymentRef),
]);

/** The self-billed MyInvois file made for a payment, once per payment (migration 0064). */
export const paymentEInvoices = pgTable('payment_einvoices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  paymentRef: text('payment_ref').notNull(),
  document: jsonb('document').notNull(),
  sha256: text('sha256').notNull(),
  guideline: text('guideline').notNull(),
  generatedBy: text('generated_by').notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).notNull(),
  history: jsonb('history').notNull().default([]),
}, (table) => [
  uniqueIndex('payment_einvoices_org_ref_unique').on(table.orgId, table.paymentRef),
]);

/**
 * A batch of payments the owners sign once (v2 brief 5.6, migration 0065). The
 * client's key is unique per business. It names the signing request once an
 * owner has started the signatures; a batch a staff member prepared has none.
 */
export const walletBatches = pgTable('wallet_batches', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  requestHash: text('request_hash').notNull(),
  label: text('label'),
  rowCount: integer('row_count').notNull(),
  totalAmountMinor: bigint('total_amount_minor', { mode: 'bigint' }).notNull(),
  totalMaxFeeMinor: bigint('total_max_fee_minor', { mode: 'bigint' }).notNull(),
  signingRequestId: text('signing_request_id').references(() => walletSigningRequests.id),
  requestedBy: text('requested_by').notNull(),
  /** A bank row's declaration, one for the batch (migration 0092). Null when the batch has no bank row. */
  purposeCode: text('purpose_code'),
  sourceOfFunds: text('source_of_funds'),
  ...timestamps,
}, (table) => [
  uniqueIndex('wallet_batches_org_key_unique').on(table.orgId, table.clientKey),
  index('wallet_batches_org_created_idx').on(table.orgId, table.createdAt),
  index('wallet_batches_request_idx').on(table.signingRequestId),
]);

/** One payment of a batch, in the order of the sheet (migration 0065). Its payment reference is unique per business. */
export const walletBatchRows = pgTable('wallet_batch_rows', {
  id: text('id').primaryKey(),
  batchId: text('batch_id').notNull().references(() => walletBatches.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  position: integer('position').notNull(),
  paymentRef: text('payment_ref').notNull(),
  payeeKind: text('payee_kind').notNull(),
  recipientId: text('recipient_id'),
  businessId: text('business_id'),
  payeeName: text('payee_name').notNull(),
  payeeMasked: text('payee_masked'),
  payeeCountry: text('payee_country'),
  address: text('address').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxFeeMinor: bigint('max_fee_minor', { mode: 'bigint' }).notNull(),
  feeKind: integer('fee_kind').notNull(),
  reference: text('reference'),
  /** 'batch': in the owners' one Sui transaction. 'single': its own payment through Transfer's server path, linked by `linkedId` (migration 0092). */
  rail: text('rail').notNull().default('batch'),
  /** A single row's own payment: a wallet transfer (wtr_…) or a bank payout. Null until it is made. */
  linkedId: text('linked_id'),
  /** Why a single row was not made, in words. */
  failure: text('failure'),
  /** A bank row's saved bank account (a payout beneficiary). */
  beneficiaryId: text('beneficiary_id'),
  /** A bank row: the least the partner's quote said the supplier receives, in local minor units. */
  acceptedReceiveMinor: bigint('accepted_receive_minor', { mode: 'bigint' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('wallet_batch_rows_batch_position_unique').on(table.batchId, table.position),
  uniqueIndex('wallet_batch_rows_org_ref_unique').on(table.orgId, table.paymentRef),
  index('wallet_batch_rows_org_idx').on(table.orgId),
]);

/**
 * A request for pilot access to a route that is not live yet (v2 brief D16):
 * Malaysia, Vietnam, Thailand or Singapore, from the landing calculator.
 *
 * Public input, so it is scoped narrowly. One row per email and route (the
 * unique index), so asking twice changes nothing and a flood of one address
 * adds nothing. No customer route reads it back; the staff console reads it
 * through `listAccessRequestsForStaff` (lib/server/access-requests.ts).
 */
export const accessRequests = pgTable('access_requests', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  company: text('company').notNull(),
  /** MYR | VND | THB | SGD. */
  currency: text('currency').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('access_requests_email_currency_unique').on(table.email, table.currency),
  index('access_requests_created_idx').on(table.createdAt),
]);

/**
 * A scheduled batch (v2 Phase 3, migration 0069): payments to verified
 * recipients, set to fall due once, every week or every month, in the mode an
 * owner chose. `items` are the recipients and amounts as they were saved (the
 * address, the amount and the fee shown), so a run can tell when one changed.
 * (org, client key) is unique: a double click makes one schedule.
 */
export const paymentSchedules = pgTable('payment_schedules', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  name: text('name').notNull(),
  /** ask | auto */
  mode: text('mode').notNull(),
  /** once | weekly | monthly */
  cadence: text('cadence').notNull(),
  firstDueAt: timestamp('first_due_at', { withTimezone: true }).notNull(),
  /** The next time it falls due that has not been run; null when there is none. */
  nextDueAt: timestamp('next_due_at', { withTimezone: true }),
  /** active | stopped | completed | deleted */
  status: text('status').notNull(),
  createdBy: text('created_by').notNull(),
  /** owner | finance_lead: an automatic schedule is always an owner's. */
  createdAs: text('created_as').notNull(),
  items: jsonb('items').notNull(),
  itemCount: integer('item_count').notNull(),
  totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull(),
  confirmedNewPayees: boolean('confirmed_new_payees').notNull().default(false),
  version: integer('version').notNull().default(1),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }),
  stoppedBy: text('stopped_by'),
  ...timestamps,
}, (table) => [
  uniqueIndex('payment_schedules_org_key_unique').on(table.orgId, table.clientKey),
  index('payment_schedules_org_idx').on(table.orgId, table.status),
  index('payment_schedules_due_idx').on(table.status, table.nextDueAt),
]);

/**
 * One run of a schedule, for one due date. (schedule, due date) is unique:
 * running twice is running once. `claimedAt` is the lease a runner holds.
 */
export const paymentScheduleRuns = pgTable('payment_schedule_runs', {
  id: text('id').primaryKey(),
  scheduleId: text('schedule_id').notNull().references(() => paymentSchedules.id),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** YYYY-MM-DD, UTC. */
  dueDate: text('due_date').notNull(),
  dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
  /** The mode the schedule was in when the run was made. */
  mode: text('mode').notNull(),
  /** How it was actually carried out: ask (a person signs) or auto (inside the allowance). Null until it starts. */
  ranAs: text('ran_as'),
  /** scheduled | waiting_approval | approved | paid | skipped | failed | lapsed */
  status: text('status').notNull(),
  reasonCode: text('reason_code'),
  /** Plain words for the owners. */
  reason: text('reason'),
  /** True when an automatic run was handed back to "ask me first". */
  fallback: boolean('fallback').notNull().default(false),
  batchId: text('batch_id').references(() => walletBatches.id),
  itemCount: integer('item_count').notNull().default(0),
  totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull().default(0n),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull().default(0n),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  noticeDayBeforeAt: timestamp('notice_day_before_at', { withTimezone: true }),
  noticeRunningAt: timestamp('notice_running_at', { withTimezone: true }),
  noticeReceiptAt: timestamp('notice_receipt_at', { withTimezone: true }),
  skippedBy: text('skipped_by'),
  skippedAt: timestamp('skipped_at', { withTimezone: true }),
  /**
   * When this run's first automatic payment may be claimed (migration 0076). Null while no window has been announced; set
   * once, when the "starting" notice goes out. The payment claim refuses to run before it.
   */
  startsAt: timestamp('starts_at', { withTimezone: true }),
  /** The schedule's version when the window opened: a schedule changed inside the window hands the run back at its end. */
  windowVersion: integer('window_version'),
  ...timestamps,
}, (table) => [
  uniqueIndex('payment_schedule_runs_schedule_due_unique').on(table.scheduleId, table.dueDate),
  index('payment_schedule_runs_org_idx').on(table.orgId, table.createdAt),
  index('payment_schedule_runs_status_idx').on(table.status, table.dueAt),
  index('payment_schedule_runs_batch_idx').on(table.batchId),
]);

/**
 * One payment of an automatic run, claimed once (pending, submitting, then
 * paid or failed). The payment reference is unique per business and is also
 * the payment's idempotency key on chain. `gasBudgetMist` counts toward the
 * business's 24-hour network-fee allowance.
 */
export const paymentScheduleRunPayments = pgTable('payment_schedule_run_payments', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull().references(() => paymentScheduleRuns.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  position: integer('position').notNull(),
  paymentRef: text('payment_ref').notNull(),
  recipientId: text('recipient_id'),
  businessId: text('business_id'),
  payeeName: text('payee_name').notNull(),
  address: text('address').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxFeeMinor: bigint('max_fee_minor', { mode: 'bigint' }).notNull(),
  feeKind: integer('fee_kind').notNull(),
  reference: text('reference'),
  /** pending | submitting | paid | failed */
  status: text('status').notNull(),
  digest: text('digest'),
  gasBudgetMist: bigint('gas_budget_mist', { mode: 'bigint' }).notNull().default(0n),
  error: text('error'),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('payment_schedule_run_payments_run_position_unique').on(table.runId, table.position),
  uniqueIndex('payment_schedule_run_payments_org_ref_unique').on(table.orgId, table.paymentRef),
  index('payment_schedule_run_payments_org_idx').on(table.orgId, table.createdAt),
]);

/**
 * Per business: the kill switch for automatic payments (any one owner may
 * pause) and the daily limit the owners set, which Splash's server enforces.
 */
export const scheduledPaymentSettings = pgTable('scheduled_payment_settings', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  autoPaused: boolean('auto_paused').notNull().default(false),
  pausedBy: text('paused_by'),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  dailyCapMinor: bigint('daily_cap_minor', { mode: 'bigint' }),
  /** A daily limit asked for and waiting for the owners' signatures (migration 0070); it becomes the limit when that request executes. */
  pendingDailyCapMinor: bigint('pending_daily_cap_minor', { mode: 'bigint' }),
  pendingCapRequestId: text('pending_cap_request_id'),
  /** Minutes between telling the owners a run is starting and its first automatic payment: 0 to 60, 10 by default (migration 0076). */
  graceMinutes: integer('grace_minutes').notNull().default(10),
  ...timestamps,
});

/**
 * A business's limit that is not the standard one (migration 0078). No row for
 * a kind means the standard limit (lib/limits/rules.ts DEFAULT_LIMITS). Written
 * when an owner lowers a limit, or when an approved higher limit takes effect.
 * `value` is USDC minor units for the three amounts and days for `days`.
 */
export const businessLimits = pgTable('business_limits', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  kind: text('kind').notNull(),
  value: bigint('value', { mode: 'bigint' }).notNull(),
  /** raised | lowered | restored (migration 0079) | starting (a new business, started at its proposal; migration 0086). */
  source: text('source').notNull(),
  /** A user id (an owner), `system:limits` when the notice ran out, or `system:migration` for a figure the business already ran on. */
  changedBy: text('changed_by').notNull(),
  requestId: text('request_id'),
  /** The highest figure this business has legitimately held for the limit (migration 0079): an owner restores up to it at once. Never below `value`. */
  heldMax: bigint('held_max', { mode: 'bigint' }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.kind], name: 'business_limits_pk' }),
]);

/**
 * An owner's request to Splash for a higher limit (migration 0078). Staff
 * approve (or approve a smaller figure) or decline with a reason; an approval
 * starts a 24 hour notice, and the owner can cancel until it has passed.
 * pending | approved | declined | cancelled | applied.
 */
export const businessLimitRequests = pgTable('business_limit_requests', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  kind: text('kind').notNull(),
  requestedValue: bigint('requested_value', { mode: 'bigint' }).notNull(),
  /** What the limit was when it was asked. */
  currentValue: bigint('current_value', { mode: 'bigint' }).notNull(),
  reason: text('reason').notNull(),
  /** The caller's idempotency key: the same key is the same request. */
  requestKey: text('request_key').notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('pending'),
  grantedValue: bigint('granted_value', { mode: 'bigint' }),
  /** `operator:<email>`. For a grant that needed two people this is the SECOND approver. */
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  declineReason: text('decline_reason'),
  /** The first of two Splash staff to approve a large grant (migration 0086): `operator:<email>`, their role, when, and the figure they approved. The request stays pending; nothing starts. */
  firstApprovedBy: text('first_approved_by'),
  firstApproverRole: text('first_approver_role'),
  firstApprovedAt: timestamp('first_approved_at', { withTimezone: true }),
  firstGrantedValue: bigint('first_granted_value', { mode: 'bigint' }),
  /** The role (compliance | operations) of whoever decided: the second approver of a large grant. */
  decidedRole: text('decided_role'),
  /** decided_at + 24 hours. */
  effectiveAt: timestamp('effective_at', { withTimezone: true }),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  cancelledBy: text('cancelled_by'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  approvedNotifiedAt: timestamp('approved_notified_at', { withTimezone: true }),
  declinedNotifiedAt: timestamp('declined_notified_at', { withTimezone: true }),
  effectiveNotifiedAt: timestamp('effective_notified_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('business_limit_requests_key_unique').on(table.orgId, table.requestKey),
  uniqueIndex('business_limit_requests_one_open').on(table.orgId, table.kind).where(sql`${table.status} in ('pending', 'approved')`),
  index('business_limit_requests_queue_idx').on(table.status, table.requestedAt),
]);

/**
 * The three answers a business gave about how it will use Splash, what was read from them and the proposal worked out
 * (migration 0086, lib/limits/start.ts). One row per business. The `*_text` columns hold the answers as the owner wrote
 * them, cleaned and at most 40 characters; they are shown to the owner and to Splash staff as text and are never written
 * to the trail or the logs. `appliedAt` is set once, when a new business was started at the proposal.
 */
export const businessLimitAnswers = pgTable('business_limit_answers', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  monthlyText: text('monthly_text').notNull(),
  perWeekText: text('per_week_text').notNull(),
  firstText: text('first_text').notNull(),
  monthlyMinor: bigint('monthly_minor', { mode: 'bigint' }).notNull(),
  perWeek: integer('per_week').notNull(),
  firstMinor: bigint('first_minor', { mode: 'bigint' }).notNull(),
  proposedPerPayment: bigint('proposed_per_payment', { mode: 'bigint' }).notNull(),
  proposedDaily: bigint('proposed_daily', { mode: 'bigint' }).notNull(),
  proposedMonthly: bigint('proposed_monthly', { mode: 'bigint' }).notNull(),
  wantedPerPayment: bigint('wanted_per_payment', { mode: 'bigint' }).notNull(),
  wantedDaily: bigint('wanted_daily', { mode: 'bigint' }).notNull(),
  wantedMonthly: bigint('wanted_monthly', { mode: 'bigint' }).notNull(),
  /** Counts up each time the answers change: a new version is a new "Ask for higher limits". */
  version: integer('version').notNull().default(1),
  formulaVersion: integer('formula_version').notNull(),
  answeredBy: text('answered_by').notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  ...timestamps,
}, (table) => [
  uniqueIndex('business_limit_answers_org_unique').on(table.orgId),
]);

/**
 * When nobody who can approve answers (v2 Phase 3, p3-no-approver; migration 0087).
 *
 * One row per (kind of request, request id, step): the row is the idempotency key, so a step of the
 * escalation ladder ("asked", "reminder_10m", "reminder_1h", "reminder_4h", "lapsed", and each
 * "Remind them now") happens once however often the cron runs. lib/server/approval-wait.ts.
 */
export const approvalWaitSteps = pgTable('approval_wait_steps', {
  /** signing | ask */
  subjectKind: text('subject_kind').notNull(),
  subjectId: text('subject_id').notNull(),
  step: text('step').notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.subjectKind, table.subjectId, table.step] }),
  index('approval_wait_steps_org_idx').on(table.orgId, table.subjectKind, table.subjectId),
]);

/**
 * One person told at one step: the in-app notice and the record of the e-mail. Words only (no amount,
 * no payee, no address, no secret). The e-mail is claimed (`sending`) before it is sent.
 */
export const approvalNotices = pgTable('approval_notices', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  subjectKind: text('subject_kind').notNull(),
  subjectId: text('subject_id').notNull(),
  step: text('step').notNull(),
  userId: text('user_id').notNull(),
  /** approver | requester | owner */
  audience: text('audience').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  linkPath: text('link_path').notNull(),
  /** pending | sending | sent | failed | not_configured */
  emailState: text('email_state').notNull().default('pending'),
  emailAttempts: integer('email_attempts').notNull().default(0),
  emailClaimedAt: timestamp('email_claimed_at', { withTimezone: true }),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('approval_notices_once').on(table.subjectKind, table.subjectId, table.step, table.userId),
  index('approval_notices_user_idx').on(table.orgId, table.userId, table.createdAt),
]);

/**
 * Splash's copy of the digital-currency addresses on OFAC's SDN list
 * (migration 0091, lib/server/sanctions-list.ts). Public data, refreshed daily.
 */
export const sanctionedAddresses = pgTable('sanctioned_addresses', {
  /** The address as compared (lib/compliance/ofac-sdn.ts sanctionsKey). */
  key: text('key').primaryKey(),
  address: text('address').notNull(),
  coin: text('coin').notNull(),
  entryUid: text('entry_uid').notNull(),
  name: text('name').notNull(),
  list: text('list').notNull(),
  publishedOn: text('published_on').notNull(),
  ...timestamps,
}, (table) => [index('sanctioned_addresses_list_idx').on(table.list)]);

/** When each sanctions list was last read whole. Stale after 48 hours. */
export const sanctionsListRefreshes = pgTable('sanctions_list_refreshes', {
  list: text('list').primaryKey(),
  publishedOn: text('published_on').notNull(),
  sha256: text('sha256').notNull(),
  addressCount: integer('address_count').notNull(),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull(),
  ...timestamps,
});

/* ── Paying a supplier on BNB Chain (BSC build spec section 5, migration 0098) ── */

/**
 * A supplier's address on BNB Chain (chain id 56), lower case. Proven when the
 * supplier signed Splash's challenge with it (EIP-191 personal_sign,
 * lib/payouts/near-bsc.ts). A contract is paid only once proven or once an
 * owner confirmed it is an exchange deposit address.
 */
export const bscPayoutRecipients = pgTable('bsc_payout_recipients', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  address: text('address').notNull(),
  label: text('label').notNull(),
  /** Who holds the address, for the Travel Rule record. */
  holderName: text('holder_name').notNull(),
  country: text('country'),
  /** What BNB Chain said when it was added: code at the address (eth_getCode). Null when it could not be read. */
  isContract: boolean('is_contract'),
  exchangeConfirmedBy: text('exchange_confirmed_by'),
  exchangeConfirmedAt: timestamp('exchange_confirmed_at', { withTimezone: true }),
  /** unproven | proven */
  proofState: text('proof_state').notNull().default('unproven'),
  proofChallenge: text('proof_challenge'),
  proofChallengeExpiresAt: timestamp('proof_challenge_expires_at', { withTimezone: true }),
  proofSignature: text('proof_signature'),
  provedAt: timestamp('proved_at', { withTimezone: true }),
  /** active | removed */
  status: text('status').notNull().default('active'),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('bsc_payout_recipients_active_unique').on(table.orgId, table.address).where(sql`${table.status} = 'active'`),
]);

/**
 * One payout to a supplier on BNB Chain through NEAR Intents 1Click. Amounts on
 * BNB Chain (18 decimals) are decimal strings of the token's smallest unit: a
 * bigint holds only about nine tokens at that scale. The intent id is the
 * payout's idempotency key for life; a refreshed price keeps it.
 */
export const bscPayouts = pgTable('bsc_payouts', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  clientKey: text('client_key').notNull(),
  requestHash: text('request_hash').notNull(),
  recipientId: text('recipient_id').notNull().references(() => bscPayoutRecipients.id),
  supplierAddress: text('supplier_address').notNull(),
  /** USDT | USDC, on BNB Chain */
  token: text('token').notNull(),
  /** The business's own Sui wallet: it sends, and the route refunds to it. */
  walletAddress: text('wallet_address').notNull(),
  paymentRef: text('payment_ref').notNull(),
  intentId: text('intent_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  maxFeeMinor: bigint('max_fee_minor', { mode: 'bigint' }).notNull(),
  /** The kind Splash's fee is charged as, and the kind signed: 2 (outside Sui), or 1 on payouts prepared before 26 Dec 2026. */
  feeKind: integer('fee_kind').notNull().default(2),
  /** The quote's deposit address, on Sui. */
  depositAddress: text('deposit_address').notNull(),
  amountOutUnits: text('amount_out_units').notNull(),
  minAmountOutUnits: text('min_amount_out_units').notNull(),
  /** Splash's own deadline (PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES): nothing is sent after it. */
  quoteDeadline: timestamp('quote_deadline', { withTimezone: true }).notNull(),
  /** The route's deadline, which is later than the one asked for. Kept, never enforced in place of Splash's. */
  routeDeadline: timestamp('route_deadline', { withTimezone: true }).notNull(),
  quote: jsonb('quote').notNull(),
  quoteCount: integer('quote_count').notNull().default(1),
  /** preparing | awaiting_signatures | sent | confirming | paid | under_review | delayed | refunded | held | cancelled */
  status: text('status').notNull(),
  signingRequestId: text('signing_request_id'),
  suiDigest: text('sui_digest'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  routeStatus: text('route_status'),
  routeCheckedAt: timestamp('route_checked_at', { withTimezone: true }),
  deliveryTxHash: text('delivery_tx_hash'),
  deliveredUnits: text('delivered_units'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  reviewReason: text('review_reason'),
  refundDigest: text('refund_digest'),
  refundedMinor: bigint('refunded_minor', { mode: 'bigint' }),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
  /** The last alert to ops. What each one said is an `alerted` event. */
  alertedAt: timestamp('alerted_at', { withTimezone: true }),
  /** lib/compliance/travel-rule.ts travelRuleSnapshot, written when the payout is prepared. */
  travelRule: jsonb('travel_rule').notNull(),
  recordHash: text('record_hash'),
  recordBlobId: text('record_blob_id'),
  createdBy: text('created_by').notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex('bsc_payouts_client_key_unique').on(table.orgId, table.clientKey),
  uniqueIndex('bsc_payouts_intent_unique').on(table.intentId),
  uniqueIndex('bsc_payouts_payment_ref_unique').on(table.paymentRef),
  uniqueIndex('bsc_payouts_deposit_unique').on(table.depositAddress),
  uniqueIndex('bsc_payouts_sui_digest_unique').on(table.suiDigest).where(sql`${table.suiDigest} is not null`),
  uniqueIndex('bsc_payouts_delivery_unique').on(table.deliveryTxHash).where(sql`${table.deliveryTxHash} is not null`),
  index('bsc_payouts_org_idx').on(table.orgId, table.status),
]);

/** What happened to each BNB Chain payout, in order. Words and references only. */
export const bscPayoutEvents = pgTable('bsc_payout_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  payoutId: text('payout_id').notNull().references(() => bscPayouts.id),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  detail: jsonb('detail'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('bsc_payout_events_payout_idx').on(table.orgId, table.payoutId, table.at)]);

/** Raw bytes (migration 0105): a sealed document. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
  fromDriver: (value) => Buffer.from(value),
});

/**
 * Splashz's own company check (migration 0105, lib/server/company-check.ts).
 * One per business. The people (names, birth dates, ID numbers) are one sealed
 * blob; nothing about them is stored in the clear.
 */
export const companyChecks = pgTable('company_checks', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** draft | submitted | more_needed | approved | rejected */
  status: text('status').notNull().default('draft'),
  legalName: text('legal_name').notNull().default(''),
  registrationNumber: text('registration_number').notNull().default(''),
  country: text('country').notNull().default(''),
  /** Where a company from a country at war is run from (migration 0109). Empty for every other company. */
  runFrom: text('run_from').notNull().default(''),
  addressLine: text('address_line').notNull().default(''),
  city: text('city').notNull().default(''),
  postcode: text('postcode').notNull().default(''),
  businessActivity: text('business_activity').notNull().default(''),
  website: text('website').notNull().default(''),
  volumeBand: text('volume_band').notNull().default(''),
  sourceOfFunds: text('source_of_funds').notNull().default(''),
  peopleSealed: text('people_sealed'),
  declarations: jsonb('declarations').notNull().default({}),
  submittedByUserId: text('submitted_by_user_id'),
  submittedByEmail: text('submitted_by_email'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('company_checks_org_unique').on(table.orgId),
  index('company_checks_status_idx').on(table.status, table.submittedAt),
]);

export const companyCheckDocuments = pgTable('company_check_documents', {
  id: text('id').primaryKey(),
  checkId: text('check_id').notNull().references(() => companyChecks.id, { onDelete: 'cascade' }),
  orgId: text('org_id').notNull().references(() => organizations.id),
  /** registration | id | address | ownership */
  kind: text('kind').notNull(),
  personId: text('person_id'),
  fileName: text('file_name').notNull(),
  mediaType: text('media_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  sealed: bytea('sealed').notNull(),
  uploadedBy: text('uploaded_by').notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('company_check_documents_check_idx').on(table.checkId),
]);

/** Who sent, opened, decided, paused: added to, never changed. */
export const companyCheckEvents = pgTable('company_check_events', {
  id: text('id').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  checkId: text('check_id'),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('company_check_events_org_idx').on(table.orgId, table.seq),
]);

/** What a person's profile says, and each change they asked for (lib/server/customer-profile.ts). */
export const customerProfiles = pgTable('customer_profiles', {
  email: text('email').primaryKey(),
  profile: jsonb('profile').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const customerProfileRequests = pgTable('customer_profile_requests', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  /** PENDING | APPROVED | REJECTED | CANCELLED */
  state: text('state').notNull(),
  request: jsonb('request').notNull(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('customer_profile_requests_one_pending').on(table.email).where(sql`"state" = 'PENDING'`),
  index('customer_profile_requests_submitted_idx').on(table.submittedAt),
]);

/** When each business wallet's signatures were last matched with what its owners approved here (lib/server/wallet-watch.ts). */
export const walletWatch = pgTable('wallet_watch', {
  orgId: text('org_id').primaryKey().references(() => organizations.id),
  wallet: text('wallet').notNull(),
  lookedAt: timestamp('looked_at', { withTimezone: true }).notNull(),
});

/** A transaction a business wallet signed that Splashz has no record of. */
export const walletUnknownSends = pgTable('wallet_unknown_sends', {
  orgId: text('org_id').notNull().references(() => organizations.id),
  digest: text('digest').notNull(),
  wallet: text('wallet').notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  foundAt: timestamp('found_at', { withTimezone: true }).notNull(),
  toldAt: timestamp('told_at', { withTimezone: true }),
}, (table) => [
  primaryKey({ columns: [table.orgId, table.digest] }),
  index('wallet_unknown_sends_org_found_idx').on(table.orgId, table.foundAt),
]);

/** A business's names on Splashz: the current one, and any it had before. Never another business's (lib/server/business-names.ts). */
export const businessNames = pgTable('business_names', {
  name: text('name').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  current: boolean('current').notNull().default(true),
  chosenBy: text('chosen_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('business_names_one_current').on(table.orgId).where(sql`"current"`),
  index('business_names_org_idx').on(table.orgId),
]);
