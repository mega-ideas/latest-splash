#[test_only]
/// Audit 21 Dec 2026, items 2 and 3.
///
/// Item 2: the shared objects carry a version, and every function that
/// changes one, or decides who may act on it, checks it. Upgrades are
/// additive only, so this is the only way a bug in published code can ever be
/// retired: a later upgrade adds a quorum-run `migrate` that raises the
/// stored version, and the old functions abort. `set_version_for_testing`
/// stands in for that `migrate` here.
///
/// Item 3: the compliance freeze, both directions, is proven on chain to come
/// from a multisig no single member can sign for. `AdminCap` alone is not
/// enough.
module splash_core::version_gate_tests;

use splash_core::address_registry::{Self, Registry};
use splash_core::business_account::{Self, BusinessAccount};
use splash_core::cap_registry::{Self, CapRegistry};
use splash_core::compliance_config::ComplianceConfig;
use splash_core::multisig;
use splash_core::payment_intent;
use splash_core::v2_harness as h;
use std::unit_test::assert_eq;
use sui::clock::Clock;
use sui::test_scenario::{Self as ts, Scenario};

const MIGRATED: u64 = 2;

// ─── Helpers ───────────────────────────────────────────────────────────────

/// The compliance freeze (`unfreeze` false) or its release, sent by `sender`
/// presenting `keys`/`weights`/`threshold` as the governance quorum.
fun compliance_freeze(
    s: &mut Scenario,
    unfreeze: bool,
    sender: address,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
) {
    s.next_tx(sender);
    let mut account = s.take_shared<BusinessAccount>();
    let mut reg = s.take_shared<Registry>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    if (unfreeze) {
        business_account::admin_unfreeze(&admin, &mut account, &mut reg, keys, weights, threshold, s.ctx());
    } else {
        business_account::admin_freeze(&admin, &mut account, &mut reg, keys, weights, threshold, s.ctx());
    };
    business_account::destroy_admin_cap_for_testing(admin);
    ts::return_shared(reg);
    ts::return_shared(account);
}

fun quorum_freeze(s: &mut Scenario, unfreeze: bool) {
    compliance_freeze(s, unfreeze, h::wallet(), h::keys(), h::weights(), h::threshold());
}

fun migrate_account(s: &mut Scenario) {
    s.next_tx(h::founder());
    let mut account = s.take_shared<BusinessAccount>();
    business_account::set_version_for_testing(&mut account, MIGRATED);
    ts::return_shared(account);
}

fun migrate_registry(s: &mut Scenario) {
    s.next_tx(h::founder());
    let mut reg = s.take_shared<Registry>();
    address_registry::set_version_for_testing(&mut reg, MIGRATED);
    ts::return_shared(reg);
}

// ─── Item 3: the compliance freeze needs a quorum ──────────────────────────

#[test]
/// The governance quorum freezes and releases.
fun the_quorum_freezes_and_unfreezes() {
    let mut s = h::setup();
    quorum_freeze(&mut s, false);
    s.next_tx(h::founder());
    {
        let account = s.take_shared<BusinessAccount>();
        assert_eq!(business_account::is_frozen(&account), true);
        ts::return_shared(account);
    };
    quorum_freeze(&mut s, true);
    s.next_tx(h::founder());
    {
        let account = s.take_shared<BusinessAccount>();
        assert_eq!(business_account::is_frozen(&account), false);
        ts::return_shared(account);
    };
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// One officer holding `AdminCap` and presenting the quorum's keys is not the
/// quorum: only the sender address proves the members signed.
fun one_key_holding_admin_cap_cannot_freeze() {
    let mut s = h::setup();
    compliance_freeze(&mut s, false, h::owner_2(), h::keys(), h::weights(), h::threshold());
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// Nor release a freeze the quorum set: the case the brake exists for.
fun one_key_holding_admin_cap_cannot_unfreeze() {
    let mut s = h::setup();
    quorum_freeze(&mut s, false);
    compliance_freeze(&mut s, true, h::owner_2(), h::keys(), h::weights(), h::threshold());
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_A_QUORUM)]
/// Weights [2,1,1] under threshold 2 read as two-person, but member one
/// signs alone. Refused.
fun a_disguised_single_signer_cannot_freeze() {
    let mut s = h::setup();
    let weights = vector[2, 1, 1];
    let sender = multisig::derive_address(&h::keys(), &weights, 2);
    compliance_freeze(&mut s, false, sender, h::keys(), weights, 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_A_QUORUM)]
/// A 1-of-1 multisig is one key. Refused.
fun a_1_of_1_cannot_unfreeze() {
    let mut s = h::setup();
    quorum_freeze(&mut s, false);
    let keys = vector[h::passkey(0)];
    let sender = multisig::derive_address(&keys, &vector[1], 1);
    compliance_freeze(&mut s, true, sender, keys, vector[1], 1);
    s.end();
}

// ─── Item 2: the version gate ──────────────────────────────────────────────

#[test]
/// Every shared object starts at version 1.
fun every_shared_object_starts_at_version_1() {
    let mut s = h::setup();
    s.next_tx(h::founder());
    let account = s.take_shared<BusinessAccount>();
    let reg = s.take_shared<Registry>();
    let caps = s.take_shared<CapRegistry>();
    assert_eq!(business_account::version(&account), 1);
    assert_eq!(address_registry::version(&reg), 1);
    assert_eq!(cap_registry::version(&caps), 1);
    ts::return_shared(caps);
    ts::return_shared(reg);
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_WRONG_VERSION)]
/// After a migration the old owner path aborts.
fun a_migrated_account_refuses_the_old_owner_freeze() {
    let mut s = h::setup();
    migrate_account(&mut s);
    s.next_tx(h::owner_1());
    let mut account = s.take_shared<BusinessAccount>();
    business_account::freeze_account(&mut account, s.ctx());
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_WRONG_VERSION)]
/// And the old payment path: opening an intent is refused.
fun a_migrated_account_refuses_the_old_payment_path() {
    let mut s = h::setup();
    migrate_account(&mut s);
    s.next_tx(h::wallet());
    let mut account = s.take_shared<BusinessAccount>();
    let config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let intent = h::wallet_intent(&mut account, &config, 1, h::amount(), &c, s.ctx());
    payment_intent::share_intent(intent);
    ts::return_shared(c);
    ts::return_shared(config);
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_WRONG_VERSION)]
/// And the old authority check other packages call.
fun a_migrated_account_refuses_the_old_wallet_check() {
    let mut s = h::setup();
    migrate_account(&mut s);
    s.next_tx(h::wallet());
    let account = s.take_shared<BusinessAccount>();
    business_account::assert_wallet(&account, s.ctx());
    ts::return_shared(account);
    s.end();
}

#[test]
/// Plain reads still work on a migrated account, so indexers and clients
/// can read it.
fun a_migrated_account_can_still_be_read() {
    let mut s = h::setup();
    migrate_account(&mut s);
    s.next_tx(h::founder());
    let account = s.take_shared<BusinessAccount>();
    assert_eq!(business_account::version(&account), MIGRATED);
    assert_eq!(business_account::wallet(&account), h::wallet());
    assert_eq!(business_account::is_frozen(&account), false);
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = address_registry::E_WRONG_VERSION)]
/// A migrated address registry refuses the old writers, here reached through
/// the compliance freeze taking the wallet out of the network.
fun a_migrated_registry_refuses_the_old_writers() {
    let mut s = h::setup();
    migrate_registry(&mut s);
    quorum_freeze(&mut s, false);
    s.end();
}

#[test]
#[expected_failure(abort_code = address_registry::E_WRONG_VERSION)]
/// And the old fee-kind derivation.
fun a_migrated_registry_refuses_the_old_kind_derivation() {
    let mut s = h::setup();
    migrate_registry(&mut s);
    s.next_tx(h::founder());
    let reg = s.take_shared<Registry>();
    address_registry::derive_kind(&reg, h::recipient(), payment_intent::kind_wallet(), false);
    ts::return_shared(reg);
    s.end();
}

#[test]
#[expected_failure(abort_code = cap_registry::E_WRONG_VERSION)]
/// A migrated capability registry refuses the old capability check.
fun a_migrated_cap_registry_refuses_the_old_capability_check() {
    let mut s = h::setup();
    s.next_tx(h::founder());
    let mut caps = s.take_shared<CapRegistry>();
    cap_registry::set_version_for_testing(&mut caps, MIGRATED);
    cap_registry::assert_current(&caps, cap_registry::kind_anchor(), 0);
    ts::return_shared(caps);
    s.end();
}
