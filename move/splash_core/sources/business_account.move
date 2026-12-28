/// BusinessAccount — who may move money out of a tenant, and under what bound.
///
/// ─── What Phase 6 changed, and why ──────────────────────────────────────────
///
/// Before this, a `BusinessAccount` was an address-owned object with a single
/// `owner` field and no notion of approval at all. Every authority question the
/// product answers — who can release a payment, what happens when that person
/// leaves, how much can leave in a day, how do we stop an account we believe is
/// compromised — was answered off-chain, in a Postgres row, by a server the
/// tenant does not control. The chain recorded the outcome and enforced none of
/// the rules.
///
/// It now holds:
///
///   * `owners` — plural, because a company is not a private key, and a sole
///     owner losing their key was previously terminal. Before a business
///     wallet registers, any owner may change membership. Once it has, the
///     wallet (the owners' quorum) does, and every owner keeps the emergency
///     brake (`freeze_account`).
///   * `frozen` — two independent flags. An owner can stop their own account;
///     compliance can stop it too, and owners cannot lift the compliance one.
///   * `recovery_party` — a nominated outsider who can ADD an owner after a
///     72-hour public notice that any owner can cancel. That is all it does.
///     It does not make the new owner the founder, so it cannot nominate a
///     business wallet for an account whose founder lost their key before
///     nominating one, and it cannot restore a business wallet whose quorum
///     is lost: only that wallet can rotate itself.
///   * `authority_epoch` — a counter bumped by EVERY membership or freeze
///     change. A spending-rule approval (`splash_spend`) carries the value it
///     was given at, so any such change kills approvals already in flight, and
///     a change and its reversal do not resurrect them: the second one bumps
///     again.
///   * the tier's ceilings: one transfer, a rolling day and a rolling month,
///     charged on every payout whichever path releases it.
///   * the business wallet (v2, D1): the owners' multisig, whose signature
///     pays and which funds the spending rules.
///   * `backup_signers` — keys the owners put aside for the day a passkey is
///     lost: an owner's own recovery words, or a key held by the company's
///     lawyer, CFO or custodian. Adding one is the owners' choice; an account
///     starts with none. A backup key is a member of the wallet and nothing
///     else: it is not an owner, so it cannot freeze, approve a payment or
///     change who is on the account. It can never pay alone, and the owners
///     never need it to pay (`assert_signers`).
///
/// v2 has no per-person approver set. The legacy path it served
/// (`payment_intent::confirm_with_approval`) is not published to mainnet
/// (decision 3): a public function can never be removed once published.
///
/// ─── The object is now SHARED ───────────────────────────────────────────────
///
/// It has to be. Owned means "nameable only by its owner's transactions", and
/// an object several owners, the business wallet and the settlement apps must
/// all touch cannot be owned by one of them. This is also SECURITY.md's own
/// recommendation at the end of the audit.
///
/// The consequence is that anybody can pass `&mut BusinessAccount` into any
/// function here, so authority is never inferred from possession — every
/// mutator checks the caller against the sets above. That is the correct shape
/// for authority anyway: possession of a reference to a shared object proves
/// nothing.
///
/// ─── What this does not do ──────────────────────────────────────────────────
///
/// An account whose owner set is full (`MAX_MEMBERS`) cannot be recovered,
/// because `execute_recovery` has nowhere to add the new owner. Sixteen owners
/// all losing their keys is not the failure this is guarding against, but it is
/// a way to make an account deliberately recovery-proof, and it is better said
/// than discovered.
module splash_core::business_account;

use splash_core::address_registry::{Self, Registry};
use splash_core::cap_registry::{Self, CapRegistry};
use splash_core::multisig;
use splash_core::spend_window::{Self, SpendWindow};
use std::string::String;
use sui::clock::{Self, Clock};
use sui::event;
use sui::vec_set::{Self, VecSet};

// ─── Abort codes ───────────────────────────────────────────────────────────
const E_ALREADY_VERIFIED: u64 = 1;
const E_EMPTY_SSM_NUMBER: u64 = 2;
const E_EMPTY_KYB_CID: u64 = 3;
const E_INVALID_HOLDER: u64 = 4;
/// `revoke_verification` called on an account that was never verified.
const E_NOT_VERIFIED_YET: u64 = 5;

// ─── Phase 6 authority (20-block) ──────────────────────────────────────────
//
// 21, 29–33, 41 and 60 are retired with the legacy approver set and its
// `PayoutApproval` (decision 3). They are not reused: the earlier testnet
// packages raise them with their old meanings.
const E_NOT_AN_OWNER: u64 = 20;
const E_FROZEN: u64 = 22;
const E_NOT_FROZEN: u64 = 23;
/// Removing this owner would leave the account with none, which is a brick.
const E_LAST_OWNER: u64 = 24;
const E_ALREADY_A_MEMBER: u64 = 25;
const E_NOT_A_MEMBER: u64 = 26;
const E_NOT_RECOVERY_PARTY: u64 = 27;
const E_INVALID_ADDRESS: u64 = 28;
const E_TOO_MANY_MEMBERS: u64 = 34;
/// A recovery party that is already an owner is not a recovery party, it is
/// a second key held by the same people.
const E_RECOVERY_IS_INSIDER: u64 = 35;
const E_NOT_VERIFIED: u64 = 36;
const E_NO_RECOVERY_PARTY: u64 = 37;
const E_RECOVERY_PENDING: u64 = 38;
const E_NO_PENDING_RECOVERY: u64 = 39;
const E_RECOVERY_NOT_DUE: u64 = 40;
/// The payout is larger than this tier's single-transfer ceiling.
const E_OVER_PER_TRANSFER_CAP: u64 = 42;
/// The payout is below the platform minimum.
const E_BELOW_MINIMUM: u64 = 43;
const E_UNKNOWN_TIER: u64 = 44;

// ─── v2 business wallet (45-block) ─────────────────────────────────────────
/// The account already has a wallet. A wallet changes only by rotation.
const E_WALLET_ALREADY_REGISTERED: u64 = 45;
/// The sender is not the wallet the founder nominated for this account.
const E_WALLET_NOT_NOMINATED: u64 = 46;
/// The sender is not the multisig address these members derive.
const E_WALLET_MISMATCH: u64 = 47;
/// One member can meet the threshold alone, and the wallet did not say it
/// chose that.
const E_SINGLE_SIGNER_NOT_ACKNOWLEDGED: u64 = 48;
/// The account has no wallet yet.
const E_NO_WALLET: u64 = 49;
/// The sender is not the account's wallet.
const E_NOT_THE_WALLET: u64 = 50;
/// The rotation names the wallet that is already current.
const E_SAME_WALLET: u64 = 51;
/// There is no rotation waiting to be confirmed or cancelled.
const E_NO_PENDING_ROTATION: u64 = 52;
/// The sender is not the wallet the rotation is waiting for.
const E_NOT_THE_PENDING_WALLET: u64 = 53;
/// A rotation is already waiting. Cancel it before proposing another.
const E_ROTATION_PENDING: u64 = 54;
/// Only the founding owner nominates the account's wallet.
const E_NOT_THE_FOUNDER: u64 = 55;
/// The wallet registering does not match the nomination: a different
/// address, or a different single-signer choice.
const E_NOMINATION_MISMATCH: u64 = 56;
/// A wallet member is neither an owner of the account nor a backup key the
/// owners named. The signers are the business's own people (D1).
const E_SIGNER_NOT_AN_OWNER: u64 = 57;
/// Once a wallet is registered, only the wallet can lift an owner freeze.
const E_WALLET_MUST_UNFREEZE: u64 = 58;
/// This owner is a member of the business wallet, or of the wallet a pending
/// rotation names. Rotate them out of the wallet first.
const E_OWNER_IS_A_SIGNER: u64 = 59;

/// This object was migrated past the code being called (see `VERSION`).
const E_WRONG_VERSION: u64 = 61;

// ─── Backup keys (62-block) ────────────────────────────────────────────────
/// One backup key could meet the wallet's threshold by itself.
const E_BACKUP_SIGNS_ALONE: u64 = 62;
/// The owners in the wallet could not meet its threshold without a backup
/// key, so whoever holds that key could hold the business's money hostage.
const E_OWNERS_NEED_A_BACKUP: u64 = 63;
/// The address is a backup key, and a backup key is never also an owner or
/// the recovery party.
const E_BACKUP_IS_INSIDER: u64 = 64;
/// The address is already a backup key.
const E_ALREADY_A_BACKUP: u64 = 65;
/// The address is not a backup key.
const E_NOT_A_BACKUP: u64 = 66;
/// This backup key is a member of the business wallet, or of the wallet a
/// pending rotation names. Rotate it out of the wallet first.
const E_BACKUP_IS_A_SIGNER: u64 = 67;

/// The code version this account was written by. Every function that changes
/// it, or decides who may act on it, checks it equals `VERSION`. Upgrades are
/// additive only, so a bug in published code cannot be edited out; a later
/// upgrade retires it instead by adding a quorum-run `migrate` that raises
/// the stored version, after which the old functions abort. Plain reads are
/// not gated, so indexers and clients can still read a migrated object.
const VERSION: u64 = 1;

// ─── Bounds ────────────────────────────────────────────────────────────────
/// `VecSet` membership is a linear scan and an unbounded set is both a gas
/// cliff and an object-size risk. Sixteen owners is well past any real
/// finance team.
const MAX_MEMBERS: u64 = 16;

/// Backup keys an account may name. A Sui multisig has ten members at most
/// and at least one of them is an owner, so more could never all sign.
const MAX_BACKUP_SIGNERS: u64 = 9;

/// Recovery is announced 72 hours before it can execute. The delay is a
/// DETECTION window: it is worthless if nobody watches, which is why
/// `RecoveryRequested` is an event and why any owner can cancel.
const RECOVERY_DELAY_MS: u64 = 259_200_000;

// ─── Limits, by tier ────────────────────────────────────────────────────────
//
// Set by the custodian, not by the tenant. Every account starts at TIER 3 and
// moves up only when the custodian says so — `request_limit_increase` records
// that a tenant asked, and changes nothing on its own.
//
// All figures are the settled coin's MINOR UNITS at six decimals, which every
// stablecoin in the supported corridors uses. Written as scaled integers on
// purpose: `20_000` would be two cents, which reads like a limit and is a
// brick.
//
//   Tier 3   per transfer     20,000     daily     20,000    monthly    500,000
//   Tier 2   per transfer    200,000     daily    200,000    monthly  5,000,000
//   Tier 1   per transfer  1,000,000     daily  unlimited    monthly  unlimited
//
// Tier 1's per-transfer ceiling is the platform maximum: "unlimited" is a
// statement about the rolling windows, not a licence to move any single amount
// without a second look. Tier 2's daily figure is the one number the custodian
// did not state; it is set to the per-transfer ceiling, matching Tier 3 where
// the two are equal, and is the value to correct if the real one differs.
const TIER_1: u8 = 1;
const TIER_2: u8 = 2;
const TIER_3: u8 = 3;

const TIER_1_PER_TRANSFER: u64 = 1_000_000_000_000;
const TIER_2_PER_TRANSFER: u64 = 200_000_000_000;
const TIER_3_PER_TRANSFER: u64 = 20_000_000_000;

const TIER_2_DAILY: u64 = 200_000_000_000;
const TIER_3_DAILY: u64 = 20_000_000_000;

const TIER_2_MONTHLY: u64 = 5_000_000_000_000;
const TIER_3_MONTHLY: u64 = 500_000_000_000;

/// The floor on a single payout. Below this the fixed costs of settling,
/// anchoring and screening exceed the payment, and the corridor minimums the
/// partners quote start here.
const MIN_TRANSFER_MINOR: u64 = 99_000_000;

// ─── Capabilities ──────────────────────────────────────────────────────────

/// AdminCap — GOVERNANCE authority. Gates KYB verification and its withdrawal,
/// compliance-side freezing, per-account ceilings, anchor-cap rotation,
/// `compliance_config::create`, relaxations of the compliance parameters, and
/// `peg_monitor::init_peg_state`.
///
/// Has `store` so it can be transferred to a cold 2-of-3 Sui multisig address
/// (see the key-ceremony runbook).
///
/// What it is NOT, since Phase 6: a money key. Value movement in
/// `splash_custody` is gated by `TreasuryCap`, and a payout from a business
/// account needs that account's own wallet to sign it, or a spending rule the
/// wallet funded — `AdminCap` can do neither. The cold multisig can stop a
/// tenant and cannot spend from one.
public struct AdminCap has key, store {
    id: UID,
}

/// TreasuryCap — MONEY authority. The ONLY capability that can take value out
/// of a custodial object in `splash_custody`.
///
/// Not `sui::coin::TreasuryCap`, which mints a currency. This one spends one.
/// Different module path, and they never appear in the same signature, but the
/// collision is worth naming rather than discovering.
///
/// Before Phase 6 this was `AdminCap`, which also gated KYB verification, the
/// compliance config, guardian minting, pause and unpause, every limit change
/// and every allowlist. Auditing "who can move money" therefore meant auditing
/// thirty-odd functions across three modules and concluding that they all
/// could. Now it is a grep: `&TreasuryCap` appears five times, and
/// `scripts/check-treasury-cap.mjs` fails the build if any function taking
/// `&AdminCap` learns to split a balance.
///
/// The key ceremony changes with it. `TreasuryCap` is the cold 2-of-3 that
/// must never be online; `AdminCap` governs, and a governance action that
/// cannot move a coin does not need the same ceremony.
///
/// `store`, so it can be transferred to a multisig address.
public struct TreasuryCap has key, store {
    id: UID,
}

/// AnchorCap — hot-key authority for routine, NON-FINANCIAL attestations:
/// `audit_anchor::anchor_audit_hash`, `receipt_v2::create_receipt`,
/// `peg_monitor::update_peg`.
///
/// S-10 fix (see SECURITY.md). Those writes previously required `&AdminCap`;
/// because the peg daemon signs one every ~30s, `AdminCap` could never move to
/// the cold multisig, leaving full authority on a hot host.
///
/// Renamed from `AttestationCap` in Phase 6 alongside the split, so the four
/// caps say what they gate: govern (`AdminCap`), spend (`TreasuryCap`), attest
/// (`AnchorCap`), restrict (`ComplianceCap`).
///
/// Deliberately `key` ONLY (no `store`): it cannot be `public_transfer`red out
/// of this module, so every custody change goes through `rotate_anchor_cap` /
/// `destroy_anchor_cap` and leaves an event for off-chain monitoring.
///
/// Phase 7 added the generation. Possession is no longer authority on its own:
/// every function that accepts one checks it against `CapRegistry`, so a cap
/// from a superseded generation is dead on chain rather than merely
/// discouraged off it. That is what makes a STOLEN cap recoverable — the old
/// answer, "off-chain rejection of anchors bearing the retired id", was a hope
/// about future consumers, not a control.
public struct AnchorCap has key {
    id: UID,
    generation: u64,
}

// ─── Objects ───────────────────────────────────────────────────────────────

/// A recovery in its notice period.
public struct PendingRecovery has store, drop {
    new_owner: address,
    requested_at_ms: u64,
    effective_at_ms: u64,
}

/// A wallet rotation the new wallet has not yet confirmed.
public struct PendingWallet has store, drop {
    wallet: address,
    threshold: u16,
    signers: vector<address>,
    single_signer: bool,
}

/// The founder's nomination: which wallet may register, and whether the
/// founder chose a wallet one member can sign for alone.
public struct Nomination has store, drop, copy {
    wallet: address,
    single_signer: bool,
}

public struct BusinessAccount has key {
    id: UID,
    /// The founding owner. Kept as a stable attribution anchor for events and
    /// for `splash_custody::delegation`, which records it on every delegation;
    /// it is NOT the authority check. Use `is_owner`. Before a business wallet
    /// registers, only the founder can remove the founder and only the founder
    /// nominates the wallet. Once the wallet registers, the wallet may remove
    /// the founder like any other owner who no longer signs for it, and this
    /// field keeps naming them.
    owner: address,
    owners: VecSet<address>,
    /// Set by an owner. An owner can lift it.
    frozen: bool,
    /// Set by `AdminCap`. An owner CANNOT lift it — that is the point.
    admin_frozen: bool,
    recovery_party: Option<address>,
    pending_recovery: Option<PendingRecovery>,
    /// Bumped by every membership change, freeze, unfreeze, recovery, wallet
    /// registration or rotation, and verification withdrawal. A spending-rule
    /// approval (`splash_spend`) carries the value it was given at.
    authority_epoch: u64,
    ssm_number: String,
    kyb_cid: String,
    is_verified: bool,
    risk_score: u8,
    /// 1, 2 or 3. Every account starts at 3; only `AdminCap` moves it.
    tier: u8,
    /// The largest single payout this tier permits.
    per_transfer_cap_minor: u64,
    daily: SpendWindow,
    monthly: SpendWindow,
    /// v2 (D1). The business's Splash Wallet: a Sui native multisig address
    /// whose members are the owners' passkeys. Splash has no key to it. Its
    /// own signature authorises paying from it (`payment_intent::
    /// confirm_from_business_wallet`) and funding spending rules
    /// (`splash_spend`). `none` until the wallet registers itself.
    wallet: Option<address>,
    wallet_threshold: u16,
    /// Each member's own single-key address (`multisig::signer_address`), in
    /// member order. These are the people who may give a second approval.
    wallet_signers: vector<address>,
    /// True if any one member can meet the threshold alone. The founder chose
    /// that at nomination and the wallet acknowledged it (D1).
    single_signer: bool,
    /// Goes up on every registration and every confirmed rotation. Spending
    /// rules copy it, so rotating A → B → A brings back A's address but none
    /// of A's old rules.
    wallet_epoch: u64,
    /// Keys that may be members of the wallet without being owners. Added and
    /// removed under the owner rules (`assert_membership_authority`). Empty
    /// until an owner adds one.
    backup_signers: VecSet<address>,
    /// Named by the founder before the wallet registers, so neither a
    /// stranger's multisig nor a single co-owner can claim the account.
    nominated_wallet: Option<Nomination>,
    /// A rotation the new wallet has not confirmed yet.
    pending_wallet: Option<PendingWallet>,
    /// See `VERSION`.
    version: u64,
}

// ─── Events ────────────────────────────────────────────────────────────────

/// WS5: the registration number and the KYB pointer stay on the object, off
/// the event stream — an event is forever, and a company number is metadata.
public struct ApplicationReceived has copy, drop {
    business_account_id: address,
    owner: address,
}

public struct BusinessUnverified has copy, drop {
    business_account_id: address,
    owner: address,
}

/// WS5: the risk score stays on the object, off the event stream.
public struct BusinessVerified has copy, drop {
    business_account_id: address,
    owner: address,
}

/// Every authority change, in one event shape, carrying the epoch it produced.
/// An off-chain watcher that sees an epoch it did not expect has seen an
/// authority change it did not initiate.
public struct AuthorityChanged has copy, drop {
    business_account_id: address,
    /// `b"add_owner"`, `b"remove_owner"`, `b"freeze"`, `b"unfreeze"`,
    /// `b"admin_freeze"`, `b"admin_unfreeze"`, `b"recovery_party"`,
    /// `b"recovered"`, `b"verification_revoked"`, `b"register_wallet"`,
    /// `b"rotate_wallet"`, `b"add_backup_signer"`, `b"remove_backup_signer"`.
    change: vector<u8>,
    subject: address,
    by: address,
    authority_epoch: u64,
}

public struct RecoveryRequested has copy, drop {
    business_account_id: address,
    new_owner: address,
    requested_by: address,
    effective_at_ms: u64,
}

public struct RecoveryCancelled has copy, drop {
    business_account_id: address,
    cancelled_by: address,
}

public struct TierChanged has copy, drop {
    business_account_id: address,
    tier: u8,
    per_transfer_cap_minor: u64,
    daily_cap_minor: u64,
    monthly_cap_minor: u64,
    by: address,
}

/// A tenant asking for more room. Carries no authority — the custodian's
/// `set_tier` is the only thing that moves a ceiling.
public struct LimitIncreaseRequested has copy, drop {
    business_account_id: address,
    current_tier: u8,
    requested_tier: u8,
    justification: vector<u8>,
    requested_by: address,
}

/// Emitted whenever anchor authority moves. Security-critical: off-chain
/// monitoring should alert on any rotation it did not initiate.
public struct AnchorCapRotated has copy, drop {
    retired_cap_id: address,
    new_cap_id: address,
    holder: address,
}

public struct AnchorCapDestroyed has copy, drop {
    anchor_cap_id: address,
}

/// An owner named the wallet that may register for this account.
public struct WalletNominated has copy, drop {
    business_account_id: address,
    wallet: address,
    by: address,
}

/// The wallet registered itself. Everything here is already public on chain:
/// the wallet is the sender, and its members are in every signature it makes.
public struct WalletRegistered has copy, drop {
    business_account_id: address,
    wallet: address,
    threshold: u16,
    signer_count: u64,
    single_signer: bool,
    authority_epoch: u64,
}

/// The current wallet proposed a new one. Nothing changes until the new
/// wallet confirms.
public struct WalletRotationProposed has copy, drop {
    business_account_id: address,
    wallet: address,
    new_wallet: address,
    threshold: u16,
    signer_count: u64,
    single_signer: bool,
}

/// The new wallet confirmed; it is now the account's wallet. Funds stay at
/// the old address until the owners move them, and every allowance the old
/// wallet funded stays bound to the old wallet.
public struct WalletRotated has copy, drop {
    business_account_id: address,
    old_wallet: address,
    new_wallet: address,
    authority_epoch: u64,
}

public struct WalletRotationCancelled has copy, drop {
    business_account_id: address,
    cancelled_wallet: address,
}

// ─── Publish ───────────────────────────────────────────────────────────────

/// Mint exactly one of each cap, to the publisher.
///
/// The `AnchorCap` is minted HERE and nowhere else. Phase 6 deleted
/// `mint_attestation_cap`, which let `AdminCap` mint attestation authority to
/// an arbitrary address any number of times — authority created from nothing,
/// which is the inverse of every other rule in this package. Rotation is now
/// one-in-one-out through `rotate_anchor_cap`, so the number of anchor caps
/// that exist is fixed at publish and cannot be increased by anyone.
fun init(ctx: &mut TxContext) {
    let publisher = tx_context::sender(ctx);
    transfer::transfer(AdminCap { id: object::new(ctx) }, publisher);
    transfer::transfer(TreasuryCap { id: object::new(ctx) }, publisher);
    // Minted at the genesis generation. `cap_registry::init` shares the
    // registry at the same value in this same publish transaction — neither
    // module can read the other's object during `init`, so both hardcode it
    // and a test asserts they agree.
    transfer::transfer(
        AnchorCap { id: object::new(ctx), generation: cap_registry::genesis() },
        publisher,
    );
}

// ─── Application ───────────────────────────────────────────────────────────

public fun submit_application(
    ssm_number: String,
    kyb_cid: String,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(std::string::length(&ssm_number) > 0, E_EMPTY_SSM_NUMBER);
    assert!(std::string::length(&kyb_cid) > 0, E_EMPTY_KYB_CID);

    let owner = tx_context::sender(ctx);
    let mut owners = vec_set::empty<address>();
    owners.insert(owner);

    let account = BusinessAccount {
        id: object::new(ctx),
        owner,
        owners,
        frozen: false,
        admin_frozen: false,
        recovery_party: option::none(),
        pending_recovery: option::none(),
        authority_epoch: 0,
        ssm_number,
        kyb_cid,
        is_verified: false,
        risk_score: 0,
        // Everyone starts at the bottom tier. A new account is an account
        // nobody has assessed, and the limits say so.
        tier: TIER_3,
        per_transfer_cap_minor: TIER_3_PER_TRANSFER,
        daily: spend_window::new_daily(TIER_3_DAILY, clock),
        monthly: spend_window::new_monthly(TIER_3_MONTHLY, clock),
        wallet: option::none(),
        wallet_threshold: 0,
        wallet_signers: vector[],
        single_signer: false,
        wallet_epoch: 0,
        backup_signers: vec_set::empty(),
        nominated_wallet: option::none(),
        pending_wallet: option::none(),
        version: VERSION,
    };

    event::emit(ApplicationReceived {
        business_account_id: object::uid_to_address(&account.id),
        owner,
    });

    transfer::share_object(account);
}

// ─── KYB ───────────────────────────────────────────────────────────────────

///
/// An account that already has a business wallet, and that compliance has
/// not frozen, enters it in the business-wallet registry here (A1 §2.3): a
/// payment to it is free inside the network from now on.
public fun verify_business(_: &AdminCap, account: &mut BusinessAccount, registry: &mut Registry, risk_score: u8) {
    assert_version(account);
    assert!(!account.is_verified, E_ALREADY_VERIFIED);
    account.is_verified = true;
    account.risk_score = risk_score;
    join_network(account, registry);

    event::emit(BusinessVerified {
        business_account_id: object::uid_to_address(&account.id),
        owner: account.owner,
    });
}

/// Withdraw a business's verified status.
///
/// `verify_business` asserts `!is_verified` and there was no inverse anywhere
/// in the package, so an account verified on mainnet was verified FOREVER. For
/// a licensed e-money issuer that is a compliance defect standing on its own.
///
/// Deliberately resets `risk_score` to 0 as well — leaving a stale score on an
/// unverified account invites a later reader to treat it as still assessed —
/// and bumps the authority epoch, so approvals already in flight against this
/// account die with the verification rather than settling after it.
///
/// The business wallet leaves the business-wallet registry (A1 §2.3): an
/// account Splash no longer verifies is not inside the network, so a payment
/// to its wallet is charged as an ordinary wallet payment.
public fun revoke_verification(_: &AdminCap, account: &mut BusinessAccount, registry: &mut Registry, ctx: &TxContext) {
    assert_version(account);
    assert!(account.is_verified, E_NOT_VERIFIED_YET);
    leave_network(account, registry);
    account.is_verified = false;
    account.risk_score = 0;
    let founder = account.owner;
    bump(account, b"verification_revoked", founder, ctx);

    event::emit(BusinessUnverified {
        business_account_id: object::uid_to_address(&account.id),
        owner: account.owner,
    });
}

// ─── Membership ────────────────────────────────────────────────────────────

/// Every authority change goes through here, so no path can change membership
/// without invalidating in-flight approvals. A change that forgets to bump is
/// a change that lets an approval given before it still pay.
fun bump(account: &mut BusinessAccount, change: vector<u8>, subject: address, ctx: &TxContext) {
    account.authority_epoch = account.authority_epoch + 1;
    event::emit(AuthorityChanged {
        business_account_id: object::uid_to_address(&account.id),
        change,
        subject,
        by: tx_context::sender(ctx),
        authority_epoch: account.authority_epoch,
    });
}

fun assert_owner(account: &BusinessAccount, ctx: &TxContext) {
    assert!(account.owners.contains(&tx_context::sender(ctx)), E_NOT_AN_OWNER);
}

/// Before a business wallet registers, membership cannot change while the
/// account is stopped.
///
/// Without this, an owner watching a freeze land could add a fresh owner
/// address and be ready the moment it lifts — and a compliance freeze is
/// exactly the situation where the people with owner keys may be the problem.
fun assert_thawed(account: &BusinessAccount) {
    assert!(!account.frozen && !account.admin_frozen, E_FROZEN);
}

/// Who may change the owners and name the recovery party. Returns true when
/// it is the business wallet.
///
/// Before a business wallet registers: any owner, while the account is
/// thawed, as it always was.
///
/// Once the wallet registers: the wallet only, because it is the owners'
/// quorum (D1) and one owner key must not be able to hold the account. Any
/// such change bumps `authority_epoch`, which voids every spending-rule
/// approval in flight, so one owner making it alone could void them at will.
/// The wallet may act under an OWNER freeze: in the same transaction that
/// lifts a freeze, it can remove the owner who pulled it, and it can add a
/// replacement person to rotate into the wallet while the brake is on. It may
/// not act under a compliance freeze, which only `AdminCap` lifts.
fun assert_membership_authority(account: &BusinessAccount, ctx: &TxContext): bool {
    if (account.wallet.is_some()) {
        assert_wallet(account, ctx);
        assert!(!account.admin_frozen, E_FROZEN);
        true
    } else {
        assert_owner(account, ctx);
        assert_thawed(account);
        false
    }
}

/// Add an owner. Before the business wallet registers, any owner; after, the
/// wallet (see `assert_membership_authority`).
public fun add_owner(account: &mut BusinessAccount, who: address, ctx: &TxContext) {
    assert_version(account);
    assert_membership_authority(account, ctx);
    assert!(who != @0x0, E_INVALID_ADDRESS);
    assert!(!account.owners.contains(&who), E_ALREADY_A_MEMBER);
    assert!(account.owners.length() < MAX_MEMBERS, E_TOO_MANY_MEMBERS);
    // An address that is already the nominated recovery party cannot also be
    // an owner; see `set_recovery_party`.
    assert!(!is_recovery_party(account, who), E_RECOVERY_IS_INSIDER);
    // Nor can a backup key: the wallet's rules count the two separately.
    assert!(!account.backup_signers.contains(&who), E_BACKUP_IS_INSIDER);

    account.owners.insert(who);
    bump(account, b"add_owner", who, ctx);
}

/// Remove an owner.
///
/// BEFORE a business wallet registers, any owner may remove an owner, except
/// that the FOUNDING owner (`account.owner`) can only be removed by
/// themselves.
///
/// Without that rule, one compromised owner key could remove every co-owner,
/// the founder among them, and with the founder gone nobody could ever
/// nominate the business wallet (`nominate_wallet` is founder-only, and a
/// founder who has left the owners no longer speaks for the account).
/// Pinning the founder means a co-owner compromise leaves someone standing
/// who can freeze, remove the intruder and go on to nominate the wallet.
///
/// It is not symmetric and cannot be: if the FOUNDER's key is the compromised
/// one, they can still remove everyone else. Something has to be the anchor.
/// Choosing the address that opened the account — the one the KYB file is
/// against — makes the anchor the party the licence already knows.
///
/// AFTER the wallet registers, the anchor is the wallet: the owners' quorum.
/// Only the wallet removes owners, the founder included, and it may do so
/// under an owner freeze (see `assert_membership_authority`). Otherwise a
/// founder the quorum had rotated out of the wallet could never be removed,
/// and could re-freeze the account after every unfreeze for good.
public fun remove_owner(account: &mut BusinessAccount, who: address, ctx: &TxContext) {
    assert_version(account);
    let by_wallet = assert_membership_authority(account, ctx);
    assert!(account.owners.contains(&who), E_NOT_A_MEMBER);
    // The last owner cannot remove themselves. An account with no owners has no
    // path back except the recovery party, and `recovery_party` is optional.
    assert!(account.owners.length() > 1, E_LAST_OWNER);
    assert!(by_wallet || who != account.owner || tx_context::sender(ctx) == account.owner, E_NOT_AN_OWNER);
    // v2: every member of the business wallet is an owner or a backup key,
    // always, the founder included. Someone leaving is rotated out of the wallet first
    // (rotate_wallet, then confirm_wallet_rotation), and removed as an owner
    // after.
    assert!(!account.wallet_signers.contains(&who), E_OWNER_IS_A_SIGNER);
    assert!(
        account.pending_wallet.is_none() || !account.pending_wallet.borrow().signers.contains(&who),
        E_OWNER_IS_A_SIGNER,
    );

    account.owners.remove(&who);
    bump(account, b"remove_owner", who, ctx);
}

// ─── Backup keys ───────────────────────────────────────────────────────────

/// Name a key that may be a member of the business wallet without being an
/// owner: an owner's recovery words, or a key the company's lawyer, CFO or
/// custodian holds. Any owner before the business wallet registers, the
/// wallet after (`assert_membership_authority`).
///
/// Naming a key puts it in no wallet. The founder's nomination, or a rotation
/// the wallet signs, does that, and both check what a backup key may weigh
/// (`assert_signers`).
///
/// A backup key is an outsider with one job, so the same address is never
/// also an owner or the recovery party. Otherwise the holder could name
/// themselves an owner after the notice period and be both halves of a check
/// that is meant to take two people.
public fun add_backup_signer(account: &mut BusinessAccount, who: address, ctx: &TxContext) {
    assert_version(account);
    assert_membership_authority(account, ctx);
    assert!(who != @0x0, E_INVALID_ADDRESS);
    assert!(!account.owners.contains(&who) && !is_recovery_party(account, who), E_BACKUP_IS_INSIDER);
    assert!(!account.backup_signers.contains(&who), E_ALREADY_A_BACKUP);
    assert!(account.backup_signers.length() < MAX_BACKUP_SIGNERS, E_TOO_MANY_MEMBERS);

    account.backup_signers.insert(who);
    bump(account, b"add_backup_signer", who, ctx);
}

/// Take a backup key off the account. The same authority as adding one. A key
/// that is still a member of the wallet, or of a rotation waiting to be
/// confirmed, is rotated out first, as an owner is.
public fun remove_backup_signer(account: &mut BusinessAccount, who: address, ctx: &TxContext) {
    assert_version(account);
    assert_membership_authority(account, ctx);
    assert!(account.backup_signers.contains(&who), E_NOT_A_BACKUP);
    assert!(!account.wallet_signers.contains(&who), E_BACKUP_IS_A_SIGNER);
    assert!(
        account.pending_wallet.is_none() || !account.pending_wallet.borrow().signers.contains(&who),
        E_BACKUP_IS_A_SIGNER,
    );

    account.backup_signers.remove(&who);
    bump(account, b"remove_backup_signer", who, ctx);
}

// ─── Freeze ────────────────────────────────────────────────────────────────

/// Owner-initiated stop. Any owner can set it: the emergency brake, which
/// every owner keeps, before and after a business wallet registers. Who can
/// lift it is in `unfreeze_account`.
public fun freeze_account(account: &mut BusinessAccount, ctx: &TxContext) {
    assert_version(account);
    assert_owner(account, ctx);
    assert!(!account.frozen, E_FROZEN);
    account.frozen = true;
    bump(account, b"freeze", tx_context::sender(ctx), ctx);
}

/// Lift an owner freeze.
///
/// Any one owner can freeze, as the emergency brake. Before a business wallet
/// exists, any one owner can also lift it. Once the wallet is registered,
/// only the wallet (the owners' quorum) can: a single rogue co-owner must not
/// be able to release a brake their colleagues pulled.
public fun unfreeze_account(account: &mut BusinessAccount, ctx: &TxContext) {
    assert_version(account);
    if (account.wallet.is_some()) {
        assert!(tx_context::sender(ctx) == *account.wallet.borrow(), E_WALLET_MUST_UNFREEZE);
    } else {
        assert_owner(account, ctx);
    };
    assert!(account.frozen, E_NOT_FROZEN);
    // Note what this does NOT clear: `admin_frozen`. An owner lifting their own
    // freeze must not lift a compliance one.
    account.frozen = false;
    bump(account, b"unfreeze", tx_context::sender(ctx), ctx);
}

/// Compliance stop. Separate flag, `AdminCap`-only in both directions, so an
/// owner cannot lift it by lifting their own.
///
/// While it stands, the business wallet is out of the business-wallet
/// registry (A1 §2.3): a business compliance has stopped is not inside the
/// network. `admin_unfreeze` puts it back. An OWNER freeze changes nothing
/// here: it is the owners' own brake on paying out, and says nothing about
/// whether Splash still verifies the business that is paid.
///
/// Two Splash officers, proven on chain. `AdminCap` has `store`, so holding it
/// says nothing about how many people agreed. Both directions also prove the
/// sender is a multisig of `keys` that no single member can sign for
/// (`multisig::assert_quorum_sender`), as compliance_config's governance acts
/// do. One phished or rogue key can neither freeze a business nor release a
/// compliance freeze. A freeze only stops Splash's own rails; it moves no
/// money.
public fun admin_freeze(
    _: &AdminCap,
    account: &mut BusinessAccount,
    registry: &mut Registry,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
    ctx: &TxContext,
) {
    assert_version(account);
    multisig::assert_quorum_sender(&keys, &weights, threshold, ctx);
    assert!(!account.admin_frozen, E_FROZEN);
    leave_network(account, registry);
    account.admin_frozen = true;
    let founder = account.owner;
    bump(account, b"admin_freeze", founder, ctx);
}

/// Lift a compliance freeze. The same quorum proof as `admin_freeze`.
public fun admin_unfreeze(
    _: &AdminCap,
    account: &mut BusinessAccount,
    registry: &mut Registry,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
    ctx: &TxContext,
) {
    assert_version(account);
    multisig::assert_quorum_sender(&keys, &weights, threshold, ctx);
    assert!(account.admin_frozen, E_NOT_FROZEN);
    account.admin_frozen = false;
    join_network(account, registry);
    let founder = account.owner;
    bump(account, b"admin_unfreeze", founder, ctx);
}

// ─── Recovery ──────────────────────────────────────────────────────────────

fun is_recovery_party(account: &BusinessAccount, who: address): bool {
    account.recovery_party.is_some() && *account.recovery_party.borrow() == who
}

/// Nominate an outsider who can restore access if the owner keys are lost.
///
/// They must not already be an owner. A recovery party drawn from the same
/// set of people is not a recovery path, it is a second copy of the same
/// failure.
///
/// Naming the recovery party names who may later become an owner, and it
/// bumps `authority_epoch`, so it follows the owner rules: any owner before a
/// business wallet registers, the wallet after (`assert_membership_authority`).
///
/// A recovery still running is cancelled in the same call (audit 21 Dec
/// 2026, item 7). Before, this aborted while one was pending, so a hostile
/// recovery party could re-request after every owner's cancel, faster than
/// the wallet's quorum could gather signatures to replace it. Cancelling
/// here does not let anyone skip the notice: the new party must request
/// afresh and wait the full 72 hours.
public fun set_recovery_party(account: &mut BusinessAccount, who: address, ctx: &TxContext) {
    assert_version(account);
    assert_membership_authority(account, ctx);
    assert!(who != @0x0, E_INVALID_ADDRESS);
    assert!(!account.owners.contains(&who), E_RECOVERY_IS_INSIDER);
    assert!(!account.backup_signers.contains(&who), E_BACKUP_IS_INSIDER);
    if (account.pending_recovery.is_some()) {
        let _ = account.pending_recovery.extract();
        event::emit(RecoveryCancelled {
            business_account_id: object::uid_to_address(&account.id),
            cancelled_by: tx_context::sender(ctx),
        });
    };

    account.recovery_party = option::some(who);
    bump(account, b"recovery_party", who, ctx);
}

/// Begin a recovery. Recovery party only, and it does not take effect for 72
/// hours, during which any owner can cancel it.
public fun request_recovery(
    account: &mut BusinessAccount,
    new_owner: address,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert_version(account);
    assert!(account.recovery_party.is_some(), E_NO_RECOVERY_PARTY);
    assert!(is_recovery_party(account, tx_context::sender(ctx)), E_NOT_RECOVERY_PARTY);
    assert!(account.pending_recovery.is_none(), E_RECOVERY_PENDING);
    assert!(new_owner != @0x0, E_INVALID_ADDRESS);
    assert!(!account.owners.contains(&new_owner), E_ALREADY_A_MEMBER);
    // The recovery party cannot recover itself into an owner (audit 21 Dec
    // 2026, item 7): it would be owner and outside rescuer at once, the
    // insider `set_recovery_party` and `add_owner` refuse.
    assert!(new_owner != tx_context::sender(ctx), E_RECOVERY_IS_INSIDER);
    assert!(!account.backup_signers.contains(&new_owner), E_BACKUP_IS_INSIDER);

    let now = clock::timestamp_ms(clock);
    let effective_at_ms = now + RECOVERY_DELAY_MS;
    account.pending_recovery = option::some(PendingRecovery {
        new_owner,
        requested_at_ms: now,
        effective_at_ms,
    });

    event::emit(RecoveryRequested {
        business_account_id: object::uid_to_address(&account.id),
        new_owner,
        requested_by: tx_context::sender(ctx),
        effective_at_ms,
    });
}

/// Cancel a running recovery. Any owner — this is what makes the notice period
/// a defence rather than a countdown — the business wallet (the owners'
/// quorum, which is not itself an owner), or the recovery party, who may
/// simply have made a mistake.
public fun cancel_recovery(account: &mut BusinessAccount, ctx: &TxContext) {
    assert_version(account);
    let caller = tx_context::sender(ctx);
    let is_wallet = account.wallet.is_some() && *account.wallet.borrow() == caller;
    assert!(
        account.owners.contains(&caller) || is_wallet || is_recovery_party(account, caller),
        E_NOT_AN_OWNER,
    );
    assert!(account.pending_recovery.is_some(), E_NO_PENDING_RECOVERY);

    let _ = account.pending_recovery.extract();
    event::emit(RecoveryCancelled {
        business_account_id: object::uid_to_address(&account.id),
        cancelled_by: caller,
    });
}

/// Execute a matured recovery.
///
/// It ADDS an owner. It does not remove the existing ones, and it does not
/// transfer the account. That asymmetry is the containment: a hostile recovery
/// party who waits out the notice gets co-ownership, not the company, and the
/// surviving owners (once a business wallet is registered, the wallet) can
/// remove them the moment it lands. If the owner keys are
/// genuinely lost there is nobody left to remove, and adding is all that was
/// needed.
///
/// The authority epoch moves, because a recovery means the account's people
/// have changed: every spending-rule approval given before it dies, and the
/// owners give again what they still want paid.
public fun execute_recovery(account: &mut BusinessAccount, clock: &Clock, ctx: &TxContext) {
    assert_version(account);
    assert!(is_recovery_party(account, tx_context::sender(ctx)), E_NOT_RECOVERY_PARTY);
    assert!(account.pending_recovery.is_some(), E_NO_PENDING_RECOVERY);
    assert!(
        clock::timestamp_ms(clock) >= account.pending_recovery.borrow().effective_at_ms,
        E_RECOVERY_NOT_DUE,
    );
    // Nobody joins an account compliance has stopped, recovery included
    // (audit 21 Dec 2026, item 7; `add_owner` refuses the same). The request
    // may still be made, so the notice clock can run during the freeze.
    assert!(!account.admin_frozen, E_FROZEN);
    // And never the recovery party itself, whatever was requested.
    assert!(account.pending_recovery.borrow().new_owner != tx_context::sender(ctx), E_RECOVERY_IS_INSIDER);
    assert!(account.owners.length() < MAX_MEMBERS, E_TOO_MANY_MEMBERS);

    let new_owner = account.pending_recovery.borrow().new_owner;
    // If the surviving owners added this address themselves during the notice
    // period, the recovery has already happened and there is nothing to do.
    // Aborting rather than proceeding matters: `execute_recovery` bumps the
    // authority epoch, which voids every spending-rule approval in flight, and
    // a rescuer who can force that on an account that did not need rescuing
    // holds a 72-hour delayed denial-of-service.
    assert!(!account.owners.contains(&new_owner), E_ALREADY_A_MEMBER);
    // Checked again: it may have been named a backup key during the notice.
    assert!(!account.backup_signers.contains(&new_owner), E_BACKUP_IS_INSIDER);

    let _ = account.pending_recovery.extract();
    account.owners.insert(new_owner);

    bump(account, b"recovered", new_owner, ctx);
}

// ─── The business wallet (v2, D1) ──────────────────────────────────────────
//
// The wallet is a Sui native multisig of the owners' passkeys, and of any
// backup keys the owners chose to add (`backup_signers`). These functions
// record WHICH multisig it is, and the only party that can write that record
// is the multisig itself: every write below asserts that the transaction's
// sender is the address the members derive, so it carries the protocol's proof
// that a quorum of exactly those members signed. The operator and `AdminCap`
// have no path in here at all.

/// Name the wallet that may register for this account. FOUNDER only.
///
/// Without a nomination, any multisig could register itself as the wallet of
/// an account that has none. With a nomination any owner could make, one
/// co-owner could register a 1-of-1 of their own key first, and only the
/// wallet can rotate the wallet, so nobody could take the slot back. The
/// founder is already this account's anchor until a wallet registers (the
/// one owner the others cannot remove), so the founder names the wallet AND
/// whether it is a wallet one
/// member can sign for alone. Re-nominating before registration replaces the
/// earlier choice; after registration, the wallet changes only by rotation.
public fun nominate_wallet(
    account: &mut BusinessAccount,
    wallet: address,
    single_signer: bool,
    ctx: &TxContext,
) {
    assert_version(account);
    assert!(tx_context::sender(ctx) == account.owner, E_NOT_THE_FOUNDER);
    // A founder who has left the owners no longer speaks for the account.
    assert!(account.owners.contains(&account.owner), E_NOT_THE_FOUNDER);
    assert_thawed(account);
    assert!(wallet != @0x0, E_INVALID_ADDRESS);
    assert!(account.wallet.is_none(), E_WALLET_ALREADY_REGISTERED);

    account.nominated_wallet = option::some(Nomination { wallet, single_signer });
    event::emit(WalletNominated {
        business_account_id: object::uid_to_address(&account.id),
        wallet,
        by: tx_context::sender(ctx),
    });
}

/// The wallet registers itself: `keys`, `weights` and `threshold` describe it,
/// and the sender must be exactly the address they derive.
///
/// Three further rules. The wallet must be the one the founder nominated,
/// with the single-signer choice the founder made. Every member must be an
/// owner of the account or a backup key the owners named, so the signers are
/// the business's own people (D1) and no key the business does not know can
/// be slipped in, and a backup key may neither pay alone nor be needed to pay
/// (`assert_signers`). And a wallet one
/// member can sign for alone must say so itself: `single_signer_ack`. That
/// status comes from `multisig::is_single_signer`, from the weights, not from
/// `threshold < 2`: weights `[2, 1, 1]` under threshold 2 are a one-person
/// wallet as surely as a 1-of-1 is.
///
/// Once the account is verified, the wallet is in the business-wallet
/// registry (A1 §2.3), so a payment to it from another business is charged
/// as a Splash-business payment: free inside the network. Registering before
/// KYB is verified enters nothing; `verify_business` enters the wallet then.
public fun register_wallet(
    account: &mut BusinessAccount,
    registry: &mut Registry,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
    single_signer_ack: bool,
    ctx: &TxContext,
) {
    assert_version(account);
    assert_thawed(account);
    assert!(account.wallet.is_none(), E_WALLET_ALREADY_REGISTERED);
    let sender = tx_context::sender(ctx);
    assert!(account.nominated_wallet.is_some(), E_WALLET_NOT_NOMINATED);
    let nomination = *account.nominated_wallet.borrow();
    assert!(nomination.wallet == sender, E_WALLET_NOT_NOMINATED);
    assert!(multisig::derive_address(&keys, &weights, threshold) == sender, E_WALLET_MISMATCH);
    let single_signer = multisig::is_single_signer(&weights, threshold);
    assert!(single_signer == nomination.single_signer, E_NOMINATION_MISMATCH);
    assert!(!single_signer || single_signer_ack, E_SINGLE_SIGNER_NOT_ACKNOWLEDGED);
    let signers = multisig::signer_addresses(&keys);
    assert_signers(account, &signers, &weights, threshold);

    let signer_count = signers.length();
    account.wallet = option::some(sender);
    account.wallet_threshold = threshold;
    account.wallet_signers = signers;
    account.single_signer = single_signer;
    account.wallet_epoch = account.wallet_epoch + 1;
    account.nominated_wallet = option::none();
    join_network(account, registry);
    bump(account, b"register_wallet", sender, ctx);

    event::emit(WalletRegistered {
        business_account_id: object::uid_to_address(&account.id),
        wallet: sender,
        threshold,
        signer_count,
        single_signer,
        authority_epoch: account.authority_epoch,
    });
}

/// Propose a new wallet, signed by the current one.
///
/// A Sui multisig address is the hash of its members, so adding or removing a
/// signer gives a new address. This records the new one as PENDING; it becomes
/// the wallet only when it signs `confirm_wallet_rotation` itself. That second
/// step proves the new members can actually reach their threshold before
/// anything depends on them. A one-step rotation to a wallet nobody can sign
/// for would lock the account, because only the wallet can rotate it.
///
/// The members are validated against Sui's own multisig rules here, since the
/// new wallet has not signed anything yet, and every new member must be an
/// owner or a backup key, under the rules registration applies.
///
/// Allowed while the OWNERS have frozen the account: replacing a compromised
/// signer is exactly what a freeze buys time for. Under an owner freeze the
/// wallet can add the replacement person as an owner (`add_owner`) and
/// propose them here in the same transaction; once the new wallet confirms,
/// it can lift the freeze and remove whoever pulled it in one transaction.
/// Refused under a compliance freeze.
public fun rotate_wallet(
    account: &mut BusinessAccount,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
    single_signer_ack: bool,
    ctx: &TxContext,
) {
    assert_version(account);
    assert!(!account.admin_frozen, E_FROZEN);
    let current = assert_wallet(account, ctx);
    assert!(account.pending_wallet.is_none(), E_ROTATION_PENDING);
    let new_wallet = multisig::derive_address(&keys, &weights, threshold);
    assert!(new_wallet != current, E_SAME_WALLET);
    let single_signer = multisig::is_single_signer(&weights, threshold);
    assert!(!single_signer || single_signer_ack, E_SINGLE_SIGNER_NOT_ACKNOWLEDGED);
    let signers = multisig::signer_addresses(&keys);
    assert_signers(account, &signers, &weights, threshold);

    let signer_count = signers.length();
    account.pending_wallet = option::some(PendingWallet {
        wallet: new_wallet,
        threshold,
        signers,
        single_signer,
    });

    event::emit(WalletRotationProposed {
        business_account_id: object::uid_to_address(&account.id),
        wallet: current,
        new_wallet,
        threshold,
        signer_count,
        single_signer,
    });
}

/// The new wallet confirms the rotation and becomes the account's wallet.
///
/// What this does NOT do: move funds, or move allowances. Funds sit in the old
/// wallet's address balance, and every allowance the old wallet funded names
/// the old wallet as funder, until the owners move the balance and revoke and
/// re-propose from the new wallet. The dashboard runs that as a one-time flow.
///
/// The business-wallet registry (A1 §2.3) moves with it: the old wallet is
/// cleared and, if the account is verified, the new one entered, so the old
/// address is charged as an ordinary wallet from now on.
public fun confirm_wallet_rotation(account: &mut BusinessAccount, registry: &mut Registry, ctx: &TxContext) {
    assert_version(account);
    assert!(!account.admin_frozen, E_FROZEN);
    assert!(account.pending_wallet.is_some(), E_NO_PENDING_ROTATION);
    let sender = tx_context::sender(ctx);
    assert!(account.pending_wallet.borrow().wallet == sender, E_NOT_THE_PENDING_WALLET);

    let old_wallet = *account.wallet.borrow();
    let PendingWallet { wallet, threshold, signers, single_signer } = account.pending_wallet.extract();
    // Checked again: a key taken off the account since the proposal must not
    // become a signer. The weights need no second look. They are part of the
    // address that just signed, and a pending member can change neither from
    // owner to backup nor back: `remove_owner` and `remove_backup_signer`
    // refuse one, and `add_owner` and `add_backup_signer` refuse an address
    // that is already the other.
    assert_signers_are_known(account, &signers);
    leave_network(account, registry);
    account.wallet = option::some(wallet);
    account.wallet_threshold = threshold;
    account.wallet_signers = signers;
    account.single_signer = single_signer;
    account.wallet_epoch = account.wallet_epoch + 1;
    join_network(account, registry);
    bump(account, b"rotate_wallet", wallet, ctx);

    event::emit(WalletRotated {
        business_account_id: object::uid_to_address(&account.id),
        old_wallet,
        new_wallet: wallet,
        authority_epoch: account.authority_epoch,
    });
}

/// The current wallet withdraws a rotation the new one has not confirmed.
/// Allowed while frozen: withdrawing a change is always safe.
public fun cancel_wallet_rotation(account: &mut BusinessAccount, ctx: &TxContext) {
    assert_version(account);
    assert_wallet(account, ctx);
    assert!(account.pending_wallet.is_some(), E_NO_PENDING_ROTATION);
    let PendingWallet { wallet, threshold: _, signers: _, single_signer: _ } = account.pending_wallet.extract();
    event::emit(WalletRotationCancelled {
        business_account_id: object::uid_to_address(&account.id),
        cancelled_wallet: wallet,
    });
}

// ─── Inside the network (A1 §2.3) ──────────────────────────────────────────

/// The account's wallet counts in the business-wallet registry: it has one,
/// Splash has verified the business (KYB), and compliance has not frozen it.
/// Each account adds its wallet to the registry exactly while this holds:
/// every change to any of the three leaves the registry first
/// (`leave_network`) and joins it after (`join_network`), so the registry's
/// count for an address is the number of such accounts whose wallet it is.
fun in_network(account: &BusinessAccount): bool {
    account.wallet.is_some() && account.is_verified && !account.admin_frozen
}

/// Before a change: take this account's wallet out, if it was in.
fun leave_network(account: &BusinessAccount, registry: &mut Registry) {
    if (in_network(account)) address_registry::remove_business_wallet(registry, *account.wallet.borrow());
}

/// After a change: put this account's wallet in, if it now counts.
fun join_network(account: &BusinessAccount, registry: &mut Registry) {
    if (in_network(account)) address_registry::add_business_wallet(registry, *account.wallet.borrow());
}

/// The sender is this account's registered wallet. Returns it.
public fun assert_wallet(account: &BusinessAccount, ctx: &TxContext): address {
    assert_version(account);
    assert!(account.wallet.is_some(), E_NO_WALLET);
    let wallet = *account.wallet.borrow();
    assert!(tx_context::sender(ctx) == wallet, E_NOT_THE_WALLET);
    wallet
}

/// Who may be a member of a business wallet, and what each may weigh.
///
///   1. Every member is an owner or a backup key the owners named.
///   2. No backup key meets the threshold alone. Whoever finds or is lent one
///      cannot move a cent with it.
///   3. The owners in the wallet meet the threshold between them, without any
///      backup key. The holder of one can help, and can never hold the
///      business's money hostage by refusing.
///
/// Two backup keys together may meet the threshold, and that is the point of
/// having them: an owner who lost their passkey signs with their own recovery
/// words and the holder signs with theirs. The chain cannot tell which key is
/// whose, so it cannot stop two OUTSIDE holders whose weights add up. The
/// owners choose the weights and sign for them, and the dashboard proposes
/// only wallets in which outside holders cannot reach the threshold together.
///
/// Weights sum to at most 2,550 (`multisig::assert_valid`), which u16 holds.
fun assert_signers(account: &BusinessAccount, signers: &vector<address>, weights: &vector<u8>, threshold: u16) {
    assert_signers_are_known(account, signers);
    let mut owners_weight: u16 = 0;
    let mut i = 0;
    while (i < signers.length()) {
        let weight = weights[i] as u16;
        if (account.backup_signers.contains(&signers[i])) {
            assert!(weight < threshold, E_BACKUP_SIGNS_ALONE);
        } else {
            owners_weight = owners_weight + weight;
        };
        i = i + 1;
    };
    assert!(owners_weight >= threshold, E_OWNERS_NEED_A_BACKUP);
}

fun assert_signers_are_known(account: &BusinessAccount, signers: &vector<address>) {
    let mut i = 0;
    while (i < signers.length()) {
        assert!(
            account.owners.contains(&signers[i]) || account.backup_signers.contains(&signers[i]),
            E_SIGNER_NOT_AN_OWNER,
        );
        i = i + 1;
    };
}

/// The account's UID, for `payment_intent` to derive v2 intent UIDs from
/// (`derived_object::claim`), so one payment reference opens one intent per
/// account, for ever. The Sui verifier requires the claim to sit in the module
/// that builds the intent, hence this accessor.
///
/// `public(package)`: nothing outside `splash_core` can touch the account's
/// dynamic fields.
public(package) fun uid_mut(account: &mut BusinessAccount): &mut UID { &mut account.id }

public(package) fun uid(account: &BusinessAccount): &UID { &account.id }

// ─── The ceiling ───────────────────────────────────────────────────────────

/// Move an account to a tier, and with it every ceiling that tier grants.
///
/// `AdminCap`-gated because it is a custodian decision, not a tenant one — an
/// account that could raise its own ceiling does not have one.
///
/// Raising does not forgive spend already inside either window (see
/// `spend_window::set_cap`), so "raise, drain, lower" moves no more than
/// "raise and drain" would.
public fun set_tier(_: &AdminCap, account: &mut BusinessAccount, tier: u8, ctx: &TxContext) {
    assert_version(account);
    let (per_transfer, daily, monthly) = tier_limits(tier);
    account.tier = tier;
    account.per_transfer_cap_minor = per_transfer;
    spend_window::set_cap(&mut account.daily, daily);
    spend_window::set_cap(&mut account.monthly, monthly);

    event::emit(TierChanged {
        business_account_id: object::uid_to_address(&account.id),
        tier,
        per_transfer_cap_minor: per_transfer,
        daily_cap_minor: daily,
        monthly_cap_minor: monthly,
        by: tx_context::sender(ctx),
    });
}

/// The ceilings a tier grants. The single place they are written down.
public fun tier_limits(tier: u8): (u64, u64, u64) {
    if (tier == TIER_1) {
        (TIER_1_PER_TRANSFER, spend_window::unlimited(), spend_window::unlimited())
    } else if (tier == TIER_2) {
        (TIER_2_PER_TRANSFER, TIER_2_DAILY, TIER_2_MONTHLY)
    } else if (tier == TIER_3) {
        (TIER_3_PER_TRANSFER, TIER_3_DAILY, TIER_3_MONTHLY)
    } else {
        abort E_UNKNOWN_TIER
    }
}

/// Record that a tenant has asked for a higher tier.
///
/// It changes NOTHING. That is the point: a limit increase is a custodian
/// decision taken after re-assessment, and a function that let a tenant move
/// their own ceiling — even by one step, even with a delay — would be a
/// self-service limit raise wearing a request's clothing. This emits an event
/// the custodian's queue reads, and `set_tier` is the answer.
///
/// Callable by an owner only, and refused when the account is frozen: an
/// account that has been stopped is not in a position to be asking for more.
public fun request_limit_increase(
    account: &BusinessAccount,
    requested_tier: u8,
    justification: vector<u8>,
    ctx: &TxContext,
) {
    assert_version(account);
    assert!(account.owners.contains(&tx_context::sender(ctx)), E_NOT_AN_OWNER);
    assert!(!account.frozen && !account.admin_frozen, E_FROZEN);
    // Refuses a request for a tier that does not exist, and a request that is
    // not actually an increase — tier numbers descend as limits rise.
    let (_, _, _) = tier_limits(requested_tier);
    assert!(requested_tier < account.tier, E_UNKNOWN_TIER);

    event::emit(LimitIncreaseRequested {
        business_account_id: object::uid_to_address(&account.id),
        current_tier: account.tier,
        requested_tier,
        justification,
        requested_by: tx_context::sender(ctx),
    });
}

// ─── Charging a payout ─────────────────────────────────────────────────────

/// The checks every payout from an account passes, whichever path released
/// it: KYB, both freeze flags, this tier's per-transfer ceiling, and the
/// rolling day and month. `with_floor` adds the platform minimum.
///
/// The floor exists because a partner payout's fixed costs (settling,
/// anchoring, screening, the corridor minimums) exceed a smaller payment. A
/// USDC transfer to a wallet or to another Splash business has none of those
/// costs and a product minimum of 1 USDC, so `payment_intent` asks for the
/// floor on bank payouts only.
///
/// `public(package)`. Exposing it would let anyone burn a tenant's daily room
/// without settling anything.
///
/// `payment_intent` also holds a bank payout to `ComplianceConfig.
/// min_settlement_amount` where it is higher than 99 USDC. That check lives
/// in `payment_intent`, which can read the config; this module cannot import
/// `compliance_config`, which imports it.
public(package) fun charge_payout(account: &mut BusinessAccount, amount: u64, with_floor: bool, clock: &Clock) {
    assert_version(account);
    assert!(account.is_verified, E_NOT_VERIFIED);
    assert!(!account.frozen && !account.admin_frozen, E_FROZEN);

    // Three ceilings, in the order an operator would ask about them: is this
    // payment itself too big, then has the day filled, then the month. Each
    // aborts with its own code so the answer to "why was this refused?" is not
    // a guess.
    assert!(!with_floor || amount >= MIN_TRANSFER_MINOR, E_BELOW_MINIMUM);
    assert_within_per_transfer_cap(account, amount);
    spend_window::charge(&mut account.daily, amount, clock);
    spend_window::charge(&mut account.monthly, amount, clock);
}

/// This tier's single-transfer ceiling, with the code `charge_payout` uses.
/// `payment_intent` also checks it when a bank payout opens, so an intent the
/// tier could never settle is refused before it claims its payment reference.
/// The tier can still move after that (`set_tier`), so settlement checks it
/// again.
public(package) fun assert_within_per_transfer_cap(account: &BusinessAccount, amount: u64) {
    assert_version(account);
    assert!(amount <= account.per_transfer_cap_minor, E_OVER_PER_TRANSFER_CAP);
}

// ─── Anchor cap custody ────────────────────────────────────────────────────

/// Rotate anchor authority: one cap in, one cap out.
///
/// This replaces `mint_attestation_cap`, which took an `AdminCap` and a
/// destination address and created authority from nothing, any number of
/// times. Consuming the retired cap conserves the count, so the cold multisig
/// can MOVE anchor authority and can never manufacture a second concurrent
/// holder.
///
/// If the live cap is LOST rather than rotated, this function cannot help,
/// because there is no old cap to consume. That recovery is the break-glass
/// below, which needs no old cap: `arm_break_glass_anchor_cap`, then
/// `execute_break_glass_anchor_cap` inside the ninety-second window.
public fun rotate_anchor_cap(
    _: &AdminCap,
    retired: AnchorCap,
    holder: address,
    ctx: &mut TxContext,
) {
    assert!(holder != @0x0, E_INVALID_HOLDER);

    // The generation is CARRIED, not bumped. This is a custody move — the
    // operator is handing the cap to a new host — and bumping here would
    // revoke nothing that is not already being consumed.
    let AnchorCap { id: retired_id, generation } = retired;
    let fresh = AnchorCap { id: object::new(ctx), generation };

    event::emit(AnchorCapRotated {
        retired_cap_id: object::uid_to_address(&retired_id),
        new_cap_id: object::uid_to_address(&fresh.id),
        holder,
    });

    object::delete(retired_id);
    transfer::transfer(fresh, holder);
}

/// Burn an `AnchorCap` without replacing it. Callable by its holder.
///
/// Note honestly what this is NOT: it cannot claw back a *stolen* cap, since
/// the thief simply never calls this. Containment for a stolen anchor cap is
/// (a) it can move no funds by construction, and (b) off-chain rejection of
/// anchors bearing the retired cap id. See the key-ceremony runbook.
public fun destroy_anchor_cap(cap: AnchorCap) {
    let AnchorCap { id, generation: _ } = cap;
    event::emit(AnchorCapDestroyed {
        anchor_cap_id: object::uid_to_address(&id),
    });
    object::delete(id);
}

/// BREAK-GLASS, step one of two: arm a revocation of every outstanding
/// `AnchorCap`. Nothing is revoked until `execute_break_glass_anchor_cap` runs
/// inside the ninety-second window.
///
/// This is the answer to the two holes Phase 6 left open and named: a cap that
/// is LOST (so `rotate_anchor_cap` has nothing to consume) and a cap that is
/// STOLEN (so its holder will never destroy it). Both are the same operation —
/// the old cap's generation stops being current, so it stops working, whether
/// it is at the bottom of a river or in a thief's wallet.
///
/// It does not restore the arbitrary minting Phase 6 deleted. The bump that
/// creates this capability is the same bump that kills the previous one, in one
/// transaction, so there is still never a second concurrent holder.
///
/// There is no notice period, only the ninety-second commit window, and
/// `cap_registry`'s module comment argues that at length: a notice period would
/// protect against an `AdminCap` that already holds strictly more authority
/// than the cap being rotated, and would hand a thief a window.
///
/// Operational cost, which is real: the operator server's cap dies the instant
/// the execute lands, and anchoring fails until the new object id is deployed. The
/// `CapabilityRevoked` event is the signal. See the key-ceremony runbook.
public fun arm_break_glass_anchor_cap(
    _: &AdminCap,
    registry: &mut CapRegistry,
    holder: address,
    reason: vector<u8>,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(holder != @0x0, E_INVALID_HOLDER);
    cap_registry::arm(registry, cap_registry::kind_anchor(), holder, reason, clock, ctx);
}

/// Execute an armed anchor-cap revocation, inside the ninety-second window.
///
/// Two transactions rather than one. The window is a COMMIT window, not a
/// notice period: it is far too short for a thief to notice and react, and long
/// enough that a misclick or a stale script cannot kill a live operational
/// capability on its own. If it lapses, arm again — nothing is half-done,
/// because the generation moves only here.
///
/// The holder comes from the arming, so this call cannot redirect the
/// replacement somewhere the first transaction did not name.
public fun execute_break_glass_anchor_cap(
    _: &AdminCap,
    registry: &mut CapRegistry,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let (generation, holder) = cap_registry::bump(registry, cap_registry::kind_anchor(), clock, ctx);
    transfer::transfer(AnchorCap { id: object::new(ctx), generation }, holder);
}

/// Abandon an armed revocation without revoking anything.
public fun cancel_break_glass(_: &AdminCap, registry: &mut CapRegistry, ctx: &TxContext) {
    cap_registry::disarm(registry, ctx);
}

/// The check every consumer of an `AnchorCap` must make.
///
/// `scripts/check-cap-generations.mjs` fails the build if a function takes
/// `&AnchorCap` without calling this — because a single consumer that forgets
/// is a hole through which a revoked cap keeps working, and it would be found
/// by an incident rather than by a build.
public fun assert_anchor_cap(registry: &CapRegistry, cap: &AnchorCap) {
    cap_registry::assert_current(registry, cap_registry::kind_anchor(), cap.generation);
}

public fun anchor_cap_generation(cap: &AnchorCap): u64 { cap.generation }

// ─── Views ─────────────────────────────────────────────────────────────────

public fun owner(account: &BusinessAccount): address { account.owner }
public fun owners(account: &BusinessAccount): vector<address> { *account.owners.keys() }
public fun is_owner(account: &BusinessAccount, who: address): bool { account.owners.contains(&who) }
public fun is_frozen(account: &BusinessAccount): bool { account.frozen || account.admin_frozen }
public fun frozen_by_owner(account: &BusinessAccount): bool { account.frozen }
public fun frozen_by_admin(account: &BusinessAccount): bool { account.admin_frozen }
public fun authority_epoch(account: &BusinessAccount): u64 { account.authority_epoch }
public fun recovery_party(account: &BusinessAccount): Option<address> { account.recovery_party }
public fun has_pending_recovery(account: &BusinessAccount): bool {
    account.pending_recovery.is_some()
}
public fun recovery_effective_at_ms(account: &BusinessAccount): u64 {
    account.pending_recovery.borrow().effective_at_ms
}
public fun ssm_number(account: &BusinessAccount): &String { &account.ssm_number }
public fun kyb_cid(account: &BusinessAccount): &String { &account.kyb_cid }
public fun is_verified(account: &BusinessAccount): bool { account.is_verified }
public fun risk_score(account: &BusinessAccount): u8 { account.risk_score }
public fun tier(account: &BusinessAccount): u8 { account.tier }
public fun per_transfer_cap_minor(account: &BusinessAccount): u64 {
    account.per_transfer_cap_minor
}
public fun daily_cap_minor(account: &BusinessAccount): u64 {
    spend_window::cap_minor(&account.daily)
}
public fun daily_spent(account: &BusinessAccount, clock: &Clock): u64 {
    spend_window::spent(&account.daily, clock)
}
public fun daily_remaining(account: &BusinessAccount, clock: &Clock): u64 {
    spend_window::remaining(&account.daily, clock)
}
public fun monthly_cap_minor(account: &BusinessAccount): u64 {
    spend_window::cap_minor(&account.monthly)
}
public fun monthly_spent(account: &BusinessAccount, clock: &Clock): u64 {
    spend_window::spent(&account.monthly, clock)
}
public fun monthly_remaining(account: &BusinessAccount, clock: &Clock): u64 {
    spend_window::remaining(&account.monthly, clock)
}
public fun min_transfer_minor(): u64 { MIN_TRANSFER_MINOR }
public fun starting_tier(): u8 { TIER_3 }
public fun max_members(): u64 { MAX_MEMBERS }
public fun recovery_delay_ms(): u64 { RECOVERY_DELAY_MS }

public fun has_wallet(account: &BusinessAccount): bool { account.wallet.is_some() }
/// The account's wallet. Aborts if none is registered.
/// The version stored in the BusinessAccount.
public fun version(account: &BusinessAccount): u64 { account.version }

/// Aborts unless the object is at this code's `VERSION`.
public(package) fun assert_version(account: &BusinessAccount) {
    assert!(account.version == VERSION, E_WRONG_VERSION);
}

public fun wallet(account: &BusinessAccount): address {
    assert!(account.wallet.is_some(), E_NO_WALLET);
    *account.wallet.borrow()
}
public fun wallet_threshold(account: &BusinessAccount): u16 { account.wallet_threshold }
public fun wallet_signers(account: &BusinessAccount): vector<address> { account.wallet_signers }
public fun is_wallet_signer(account: &BusinessAccount, who: address): bool {
    account.wallet_signers.contains(&who)
}
public fun backup_signers(account: &BusinessAccount): vector<address> { *account.backup_signers.keys() }
public fun is_backup_signer(account: &BusinessAccount, who: address): bool {
    account.backup_signers.contains(&who)
}
public fun max_backup_signers(): u64 { MAX_BACKUP_SIGNERS }
public fun is_single_signer_wallet(account: &BusinessAccount): bool { account.single_signer }
public fun wallet_epoch(account: &BusinessAccount): u64 { account.wallet_epoch }
public fun nominated_wallet(account: &BusinessAccount): Option<address> {
    if (account.nominated_wallet.is_some()) option::some(account.nominated_wallet.borrow().wallet)
    else option::none()
}
public fun nominated_single_signer(account: &BusinessAccount): bool {
    account.nominated_wallet.is_some() && account.nominated_wallet.borrow().single_signer
}
public fun has_pending_wallet(account: &BusinessAccount): bool { account.pending_wallet.is_some() }
public fun pending_wallet(account: &BusinessAccount): address {
    assert!(account.pending_wallet.is_some(), E_NO_PENDING_ROTATION);
    account.pending_wallet.borrow().wallet
}

// ─── Test helpers ──────────────────────────────────────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx)
}

#[test_only]
public fun admin_cap_for_testing(ctx: &mut TxContext): AdminCap {
    AdminCap { id: object::new(ctx) }
}

#[test_only]
public fun treasury_cap_for_testing(ctx: &mut TxContext): TreasuryCap {
    TreasuryCap { id: object::new(ctx) }
}

#[test_only]
public fun destroy_treasury_cap_for_testing(cap: TreasuryCap) {
    let TreasuryCap { id } = cap;
    object::delete(id);
}

#[test_only]
public fun anchor_cap_for_testing(ctx: &mut TxContext): AnchorCap {
    AnchorCap { id: object::new(ctx), generation: cap_registry::genesis() }
}

#[test_only]
public fun anchor_cap_at_generation_for_testing(generation: u64, ctx: &mut TxContext): AnchorCap {
    AnchorCap { id: object::new(ctx), generation }
}

#[test_only]
public fun destroy_admin_cap_for_testing(cap: AdminCap) {
    let AdminCap { id } = cap;
    object::delete(id);
}

#[test_only]
/// Stands in for a later upgrade's `migrate`: tests that the gate holds.
public fun set_version_for_testing(account: &mut BusinessAccount, version: u64) { account.version = version; }
