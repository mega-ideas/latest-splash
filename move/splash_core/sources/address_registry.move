/// The address registries, and the kind a payment is charged as (Amendment
/// A1 §2.3).
///
/// A payment's kind decides its fee (`fee_config`), so the kind is DERIVED
/// from where the money goes, not taken from what the intent declares. Two
/// registries classify addresses:
///
///   * business wallets: the current business wallet of every account that
///     is inside the network, meaning Splash has verified it (KYB) and
///     compliance has not frozen it. Written only by `business_account`:
///     `register_wallet` and a confirmed rotation (`confirm_wallet_rotation`,
///     which clears the old wallet) for a verified account;
///     `verify_business` and `admin_unfreeze`, which enter an existing
///     wallet; `revoke_verification` and `admin_freeze`, which clear it. An
///     unverified account's wallet is an ordinary address. A payment to a
///     business wallet declared a Splash business, a wallet or an exchange
///     is a Splash-business payment, free inside the network; a declared
///     bank payout to one is refused at settlement.
///   * partner deposit addresses: the payout partners' fixed deposit
///     addresses, managed by Splash's ops capability (`OpsCap`). A change
///     takes effect at once and emits an event. `derive_kind` classifies a
///     payment to one as a bank payout whatever it declared, so the bank fee
///     cannot be dodged by declaring a wallet; and every settle path refuses
///     such a payment unless it was declared a bank payout
///     (`assert_kind_fits`), so it cannot skip the bank floor and the
///     beneficiary either.
///
/// The registries only classify. They hold no address any payment is sent
/// to: every settle path pays the intent's own recipient, so the worst a
/// stolen OpsCap can do is make payments abort: a declared bank payout to an
/// address it removed, or a wallet or exchange payment to an address it
/// added, which `assert_kind_fits` then refuses rather than charging it the
/// bank fee. Whatever it does, no payment pays more than the payer's
/// `max_fee` and the 100 bps ceiling. It can never redirect funds.
///
/// One `Registry`, shared at publish. Settlement reads it (`&`), so payments
/// do not contend on it; only registrations, rotations and ops changes write.
module splash_core::address_registry;

use splash_core::fee_config;
use sui::event;
use sui::table::{Self, Table};

// ─── Abort codes (1400-block) ──────────────────────────────────────────────
/// The kind the payment declares does not fit where it goes: a CCTP payment
/// that is not cross-chain, a bank payout to an address that is not a partner
/// deposit address, a Splash-business payment to an address that is not a
/// business wallet, or a cross-chain kind outside CCTP; or, at settlement,
/// the derived kind differs from the declared one other than a wallet or
/// exchange payment to a business wallet (`assert_kind_fits`): a wallet or
/// exchange payment to a partner deposit address, a bank payout to a
/// business wallet, a Splash-business payment to a partner deposit address.
const E_KIND_MISMATCH: u64 = 1400;
/// The address is already a partner deposit address.
const E_ALREADY_A_PARTNER_ADDRESS: u64 = 1401;
/// The address is not a partner deposit address.
const E_NOT_A_PARTNER_ADDRESS: u64 = 1402;
/// The zero address is never a partner deposit address.
const E_INVALID_ADDRESS: u64 = 1403;
/// This object was migrated past the code being called (see `VERSION`).
const E_WRONG_VERSION: u64 = 1404;
/// The address is already a known exchange deposit address.
const E_ALREADY_AN_EXCHANGE_ADDRESS: u64 = 1405;
/// The address is not a known exchange deposit address.
const E_NOT_AN_EXCHANGE_ADDRESS: u64 = 1406;

/// The code version this registry was written by. `derive_kind` and every
/// writer check it equals `VERSION`. Upgrades are additive only, so a bug in
/// published code cannot be edited out; a later upgrade retires it instead
/// by adding a quorum-run `migrate` that raises the stored version, after
/// which the old functions abort. Plain reads are not gated.
const VERSION: u64 = 1;

public struct Registry has key {
    id: UID,
    /// Each address that is the current business wallet of some account
    /// inside the network, with the number of such accounts (one, in
    /// practice).
    business_wallets: Table<address, u64>,
    /// The payout partners' deposit addresses.
    partner_addresses: Table<address, bool>,
    /// Audit 21 Dec 2026, item 9. Deposit addresses Splash knows belong to
    /// an exchange. A payment to one is charged as an exchange payment, so
    /// the lower wallet fee cannot be had by declaring it a wallet. Kept by
    /// Splash ops like the partner addresses: immediate and evented.
    exchange_addresses: Table<address, bool>,
    /// See `VERSION`.
    version: u64,
}

/// Splash's ops authority over the partner deposit-address registry. Minted
/// once, at publish; `store` so it can be transferred to the ops multisig.
public struct OpsCap has key, store {
    id: UID,
}

public struct PartnerAddressAdded has copy, drop {
    partner_address: address,
}

public struct PartnerAddressRemoved has copy, drop {
    partner_address: address,
}

public struct ExchangeAddressAdded has copy, drop {
    exchange_address: address,
}

public struct ExchangeAddressRemoved has copy, drop {
    exchange_address: address,
}

fun init(ctx: &mut TxContext) {
    transfer::share_object(new(ctx));
    transfer::transfer(OpsCap { id: object::new(ctx) }, ctx.sender());
}

fun new(ctx: &mut TxContext): Registry {
    Registry {
        id: object::new(ctx),
        business_wallets: table::new(ctx),
        partner_addresses: table::new(ctx),
        exchange_addresses: table::new(ctx),
        version: VERSION,
    }
}

/// The version stored in the registry.
public fun version(reg: &Registry): u64 { reg.version }

/// Aborts unless the registry is at this code's `VERSION`.
public(package) fun assert_version(reg: &Registry) {
    assert!(reg.version == VERSION, E_WRONG_VERSION);
}

// ─── The kind (A1 §2.3) ────────────────────────────────────────────────────

/// The kind a payment to `recipient` is charged as.
///
/// `declared` is what the payer says it is: on the owners' own path the
/// intent's kind; under a spending rule the recipient's tag in the
/// `SpendPolicy`. `via_cctp` is true on the cross-chain path.
public fun derive_kind(reg: &Registry, recipient: address, declared: u8, via_cctp: bool): u8 {
    assert_version(reg);
    if (via_cctp) {
        assert!(declared == fee_config::kind_cross_chain(), E_KIND_MISMATCH);
        return fee_config::kind_cross_chain()
    };
    // Free inside the network.
    if (is_business_wallet(reg, recipient)) return fee_config::kind_splash_business();
    // Cannot be dodged by declaring a wallet.
    if (is_partner_address(reg, recipient)) return fee_config::kind_bank_payout();
    assert!(declared == fee_config::kind_wallet() || declared == fee_config::kind_exchange(), E_KIND_MISMATCH);
    // A known exchange address is an exchange payment whatever was declared.
    // Declared a wallet, `assert_kind_fits` then refuses it: the payer
    // declares it an exchange and pays that fee.
    if (is_exchange_address(reg, recipient)) return fee_config::kind_exchange();
    declared
}

/// A settle path charges only a kind that fits what was declared (Sky, 24
/// Oct): the derived kind must be the declared kind, with one documented
/// exception, a declared wallet or exchange payment to a registered business
/// wallet, which `derive_kind` makes a free Splash-business payment.
/// Anything else aborts E_KIND_MISMATCH. In particular a declared wallet or
/// exchange payment to a partner deposit address, which `derive_kind`
/// classifies as a bank payout, is refused rather than settled, so it can
/// never skip the bank payout's floor and beneficiary, which go with the
/// declared kind. splash_spend refuses the same cases with its own codes.
public(package) fun assert_kind_fits(declared: u8, derived: u8) {
    if (derived == declared) return;
    let to_business = derived == fee_config::kind_splash_business();
    let wallet_or_exchange = declared == fee_config::kind_wallet() || declared == fee_config::kind_exchange();
    assert!(to_business && wallet_or_exchange, E_KIND_MISMATCH);
}

// ─── Partner deposit addresses: Splash ops, immediate, evented ─────────────

public fun add_partner_address(_: &OpsCap, reg: &mut Registry, partner_address: address) {
    assert_version(reg);
    assert!(partner_address != @0x0, E_INVALID_ADDRESS);
    assert!(!reg.partner_addresses.contains(partner_address), E_ALREADY_A_PARTNER_ADDRESS);
    reg.partner_addresses.add(partner_address, true);
    event::emit(PartnerAddressAdded { partner_address });
}

public fun remove_partner_address(_: &OpsCap, reg: &mut Registry, partner_address: address) {
    assert_version(reg);
    assert!(reg.partner_addresses.contains(partner_address), E_NOT_A_PARTNER_ADDRESS);
    let _ = reg.partner_addresses.remove(partner_address);
    event::emit(PartnerAddressRemoved { partner_address });
}

// ─── Exchange deposit addresses: Splash ops, immediate, evented ────────────
//
// A stolen OpsCap can add an address here: payments to it declared as a
// wallet then abort until declared an exchange. It cannot move money, and
// the fee is still bounded by the payer's `max_fee` and the ceiling.

public fun add_exchange_address(_: &OpsCap, reg: &mut Registry, exchange_address: address) {
    assert_version(reg);
    assert!(exchange_address != @0x0, E_INVALID_ADDRESS);
    assert!(!reg.exchange_addresses.contains(exchange_address), E_ALREADY_AN_EXCHANGE_ADDRESS);
    reg.exchange_addresses.add(exchange_address, true);
    event::emit(ExchangeAddressAdded { exchange_address });
}

public fun remove_exchange_address(_: &OpsCap, reg: &mut Registry, exchange_address: address) {
    assert_version(reg);
    assert!(reg.exchange_addresses.contains(exchange_address), E_NOT_AN_EXCHANGE_ADDRESS);
    let _ = reg.exchange_addresses.remove(exchange_address);
    event::emit(ExchangeAddressRemoved { exchange_address });
}

// ─── Business wallets: written only by business_account ────────────────────

/// `wallet` became the business wallet of an account inside the network.
public(package) fun add_business_wallet(reg: &mut Registry, wallet: address) {
    assert_version(reg);
    if (reg.business_wallets.contains(wallet)) {
        let n = reg.business_wallets.borrow_mut(wallet);
        *n = *n + 1;
    } else {
        reg.business_wallets.add(wallet, 1);
    }
}

/// `wallet` stopped being the business wallet of an account inside the
/// network. An address not in the registry is left alone rather than
/// aborting, so a rotation, a revocation or a freeze can never be blocked
/// here.
public(package) fun remove_business_wallet(reg: &mut Registry, wallet: address) {
    assert_version(reg);
    if (!reg.business_wallets.contains(wallet)) return;
    let n = *reg.business_wallets.borrow(wallet);
    if (n <= 1) {
        let _ = reg.business_wallets.remove(wallet);
    } else {
        *reg.business_wallets.borrow_mut(wallet) = n - 1;
    }
}

// ─── Views ─────────────────────────────────────────────────────────────────

public fun is_business_wallet(reg: &Registry, addr: address): bool { reg.business_wallets.contains(addr) }
public fun is_partner_address(reg: &Registry, addr: address): bool { reg.partner_addresses.contains(addr) }
public fun is_exchange_address(reg: &Registry, addr: address): bool { reg.exchange_addresses.contains(addr) }

// ─── Test-only ─────────────────────────────────────────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }

#[test_only]
public fun new_for_testing(ctx: &mut TxContext): Registry { new(ctx) }

#[test_only]
public fun share_for_testing(reg: Registry) { transfer::share_object(reg) }

#[test_only]
public fun destroy_for_testing(reg: Registry) {
    let Registry { id, business_wallets, partner_addresses, exchange_addresses, version: _ } = reg;
    business_wallets.drop();
    partner_addresses.drop();
    exchange_addresses.drop();
    id.delete();
}

#[test_only]
public fun ops_cap_for_testing(ctx: &mut TxContext): OpsCap { OpsCap { id: object::new(ctx) } }

#[test_only]
public fun destroy_ops_cap_for_testing(cap: OpsCap) {
    let OpsCap { id } = cap;
    id.delete();
}

/// For tests, in this package and in splash_spend, that need an address to
/// be a business wallet without registering an account's wallet.
#[test_only]
public fun add_business_wallet_for_testing(reg: &mut Registry, wallet: address) { add_business_wallet(reg, wallet) }

#[test_only]
public fun remove_business_wallet_for_testing(reg: &mut Registry, wallet: address) {
    remove_business_wallet(reg, wallet)
}

#[test_only]
public fun unpack_partner_address_added_for_testing(e: PartnerAddressAdded): address {
    let PartnerAddressAdded { partner_address } = e;
    partner_address
}

#[test_only]
public fun unpack_partner_address_removed_for_testing(e: PartnerAddressRemoved): address {
    let PartnerAddressRemoved { partner_address } = e;
    partner_address
}

#[test_only]
/// Stands in for a later upgrade's `migrate`: tests that the gate holds.
public fun set_version_for_testing(reg: &mut Registry, version: u64) { reg.version = version; }
