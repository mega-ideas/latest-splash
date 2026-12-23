#[test_only]
/// Audit 21 Dec 2026, item 9: the three fee findings.
///
/// - A known exchange deposit address is charged as an exchange payment, so
///   declaring it a wallet no longer buys the lower fee.
/// - A new fee recipient is proposed only by the governance quorum, not by
///   whoever holds `FeeAdminCap`.
/// - An accepted asset must have the 6 decimals every fee schedule and floor
///   is written in.
module splash_core::fee_hardening_tests;

use splash_core::test_clock::advance_ms;
use fun advance_ms as sui::clock::Clock.advance_ms;

use splash_core::address_registry::{Self, Registry};
use splash_core::audit_anchor;
use splash_core::business_account::{Self, BusinessAccount};
use splash_core::compliance_config::{Self, ComplianceConfig};
use splash_core::fee_config::{Self, FeeConfig};
use splash_core::multisig;
use splash_core::payment_intent;
use splash_core::v2_harness as h;
use std::unit_test::assert_eq;
use sui::clock::Clock;
use sui::test_scenario as ts;

const EXCHANGE: address = @0xE8C4;

public struct EIGHTEEN has drop {}
public struct SIX has drop {}

fun scratch_with_exchange(ctx: &mut TxContext): Registry {
    let mut reg = address_registry::new_for_testing(ctx);
    let cap = address_registry::ops_cap_for_testing(ctx);
    address_registry::add_exchange_address(&cap, &mut reg, EXCHANGE);
    address_registry::destroy_ops_cap_for_testing(cap);
    reg
}

// ─── A known exchange address ──────────────────────────────────────────────

#[test]
/// Declared a wallet or an exchange, a payment to a listed exchange address
/// is an exchange payment; to any other address, what was declared.
fun a_listed_exchange_address_is_charged_as_an_exchange() {
    let mut ctx = tx_context::dummy();
    let reg = scratch_with_exchange(&mut ctx);
    let wallet = fee_config::kind_wallet();
    let exchange = fee_config::kind_exchange();
    assert_eq!(address_registry::derive_kind(&reg, EXCHANGE, wallet, false), exchange);
    assert_eq!(address_registry::derive_kind(&reg, EXCHANGE, exchange, false), exchange);
    assert_eq!(address_registry::derive_kind(&reg, @0xF00, wallet, false), wallet);
    assert_eq!(address_registry::is_exchange_address(&reg, EXCHANGE), true);
    address_registry::destroy_for_testing(reg);
}

#[test]
#[expected_failure(abort_code = address_registry::E_KIND_MISMATCH)]
/// So a payment to it declared as a wallet does not settle.
fun a_wallet_payment_to_a_listed_exchange_does_not_settle() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    let mut account = s.take_shared<BusinessAccount>();
    let config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let mut intent = h::wallet_intent_of_kind(
        &mut account, &config, 1, payment_intent::kind_wallet(), EXCHANGE, h::amount(), &c, s.ctx(),
    );
    let fees = fee_config::zero_for_testing(@0xFEE, s.ctx());
    let reg = scratch_with_exchange(s.ctx());
    let payment = h::usdc(h::amount(), s.ctx());
    let receipt = payment_intent::confirm_from_business_wallet(
        &mut intent, &mut account, &config, &fees, &reg, payment, 0, h::settle_by(&c), &c, s.ctx(),
    );
    audit_anchor::anchor(receipt, b"0123456789abcdef0123456789abcdef", b"blob", &c, s.ctx());
    abort 0
}

#[test]
#[expected_failure(abort_code = address_registry::E_ALREADY_AN_EXCHANGE_ADDRESS)]
fun listing_an_exchange_address_twice_aborts() {
    let mut ctx = tx_context::dummy();
    let mut reg = scratch_with_exchange(&mut ctx);
    let cap = address_registry::ops_cap_for_testing(&mut ctx);
    address_registry::add_exchange_address(&cap, &mut reg, EXCHANGE);
    abort 0
}

#[test]
/// Taking an address off the list makes it whatever is declared again.
fun an_exchange_address_can_be_taken_off_the_list() {
    let mut ctx = tx_context::dummy();
    let mut reg = scratch_with_exchange(&mut ctx);
    let cap = address_registry::ops_cap_for_testing(&mut ctx);
    address_registry::remove_exchange_address(&cap, &mut reg, EXCHANGE);
    assert_eq!(address_registry::derive_kind(&reg, EXCHANGE, fee_config::kind_wallet(), false), fee_config::kind_wallet());
    address_registry::destroy_ops_cap_for_testing(cap);
    address_registry::destroy_for_testing(reg);
}

#[test]
#[expected_failure(abort_code = address_registry::E_NOT_AN_EXCHANGE_ADDRESS)]
fun removing_an_unlisted_exchange_address_aborts() {
    let mut ctx = tx_context::dummy();
    let mut reg = address_registry::new_for_testing(&mut ctx);
    let cap = address_registry::ops_cap_for_testing(&mut ctx);
    address_registry::remove_exchange_address(&cap, &mut reg, EXCHANGE);
    abort 0
}

// ─── Who proposes a fee recipient ──────────────────────────────────────────

#[test]
/// The governance 2-of-3, proving itself, proposes the recipient.
fun the_governance_quorum_proposes_a_fee_recipient() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    let mut fees = s.take_shared<FeeConfig>();
    let c = s.take_shared<Clock>();
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::propose_fee_recipient(
        &cap, &mut fees, h::keys(), h::weights(), 3, h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    assert_eq!(fee_config::has_pending_recipient(&fees), true);
    fee_config::destroy_fee_admin_cap_for_testing(cap);
    ts::return_shared(c);
    ts::return_shared(fees);
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// One key holding FeeAdminCap cannot: it is not the multisig it names.
fun one_key_with_the_fee_cap_cannot_propose_a_fee_recipient() {
    let mut s = h::setup();
    s.next_tx(h::owner_2());
    let mut fees = s.take_shared<FeeConfig>();
    let c = s.take_shared<Clock>();
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::propose_fee_recipient(
        &cap, &mut fees, h::keys(), h::weights(), 3, h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    abort 0
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_A_QUORUM)]
/// Nor a "multisig" any one member signs for alone.
fun a_one_of_three_cannot_propose_a_fee_recipient() {
    let mut s = h::setup();
    let one_of_three = multisig::derive_address(&h::keys(), &h::weights(), 1);
    s.next_tx(one_of_three);
    let mut fees = s.take_shared<FeeConfig>();
    let c = s.take_shared<Clock>();
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::propose_fee_recipient(
        &cap, &mut fees, h::keys(), h::weights(), 3, h::keys(), h::weights(), 1, &c, s.ctx(),
    );
    abort 0
}

// ─── Asset decimals ────────────────────────────────────────────────────────

#[test]
#[expected_failure(abort_code = compliance_config::E_WRONG_DECIMALS)]
/// An 18-decimal coin is refused as an accepted asset.
fun an_asset_without_6_decimals_cannot_be_proposed() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    let mut config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    compliance_config::propose_asset_with_decimals_for_testing<EIGHTEEN>(
        &admin, &mut config, 18, h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    abort 0
}

#[test]
/// A 6-decimal coin is announced as before.
fun an_asset_with_6_decimals_is_proposed() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    let mut config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    compliance_config::propose_asset_with_decimals_for_testing<SIX>(
        &admin, &mut config, 6, h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    business_account::destroy_admin_cap_for_testing(admin);
    ts::return_shared(c);
    ts::return_shared(config);
    s.end();
}

#[test]
#[expected_failure(abort_code = compliance_config::E_ASSET_NEEDS_CURRENCY)]
/// The general proposal no longer takes assets, so decimals cannot be skipped.
fun an_asset_cannot_be_proposed_without_its_decimals() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    let mut config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    compliance_config::propose_addition<SIX>(
        &admin, &mut config, compliance_config::registry_asset(), h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    abort 0
}

// ─── Every fee change is the quorum's ──────────────────────────────────────

const U64_MAX: u64 = 18_446_744_073_709_551_615;

/// `sender` proposes a wallet schedule, proving `threshold` of the harness
/// keys.
fun propose_wallet_schedule(s: &mut ts::Scenario, sender: address, threshold: u16) {
    s.next_tx(sender);
    let mut fees = s.take_shared<FeeConfig>();
    let c = s.take_shared<Clock>();
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::propose_schedule(
        &cap, &mut fees, fee_config::kind_wallet(), vector[U64_MAX], vector[3], 250_000, 5_000_000,
        h::keys(), h::weights(), threshold, &c, s.ctx(),
    );
    fee_config::destroy_fee_admin_cap_for_testing(cap);
    ts::return_shared(c);
    ts::return_shared(fees);
}

#[test]
/// The quorum proposes a schedule and, 24 hours later, applies it.
fun the_governance_quorum_changes_a_schedule() {
    let mut s = h::setup();
    propose_wallet_schedule(&mut s, h::wallet(), h::threshold());
    s.next_tx(h::wallet());
    let mut fees = s.take_shared<FeeConfig>();
    let mut c = s.take_shared<Clock>();
    c.advance_ms(fee_config::fee_notice_ms());
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::apply_schedule(
        &cap, &mut fees, fee_config::kind_wallet(), h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    assert_eq!(fee_config::tier_bps(&fees, fee_config::kind_wallet(), 0), 3);
    fee_config::destroy_fee_admin_cap_for_testing(cap);
    ts::return_shared(c);
    ts::return_shared(fees);
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// One key holding FeeAdminCap cannot propose a schedule.
fun one_key_cannot_propose_a_schedule() {
    let mut s = h::setup();
    propose_wallet_schedule(&mut s, h::owner_2(), h::threshold());
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// Nor apply one the quorum proposed.
fun one_key_cannot_apply_a_schedule() {
    let mut s = h::setup();
    propose_wallet_schedule(&mut s, h::wallet(), h::threshold());
    s.next_tx(h::owner_2());
    let mut fees = s.take_shared<FeeConfig>();
    let mut c = s.take_shared<Clock>();
    c.advance_ms(fee_config::fee_notice_ms());
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::apply_schedule(
        &cap, &mut fees, fee_config::kind_wallet(), h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
    );
    abort 0
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// Nor apply a recipient change the quorum proposed.
fun one_key_cannot_apply_a_fee_recipient() {
    let mut s = h::setup();
    s.next_tx(h::wallet());
    {
        let mut fees = s.take_shared<FeeConfig>();
        let c = s.take_shared<Clock>();
        let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
        fee_config::propose_fee_recipient(
            &cap, &mut fees, h::keys(), h::weights(), 3, h::keys(), h::weights(), h::threshold(), &c, s.ctx(),
        );
        fee_config::destroy_fee_admin_cap_for_testing(cap);
        ts::return_shared(c);
        ts::return_shared(fees);
    };
    s.next_tx(h::owner_2());
    let mut fees = s.take_shared<FeeConfig>();
    let mut c = s.take_shared<Clock>();
    c.advance_ms(fee_config::fee_notice_ms());
    let cap = fee_config::fee_admin_cap_for_testing(s.ctx());
    fee_config::apply_fee_recipient(&cap, &mut fees, h::keys(), h::weights(), h::threshold(), &c, s.ctx());
    abort 0
}
