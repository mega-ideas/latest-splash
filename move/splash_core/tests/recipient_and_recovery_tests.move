#[test_only]
/// Audit 21 Dec 2026, items 6 and 7.
///
/// Item 6: Splash can stop money reaching one payee (a sanctions or fraud
/// hit) without pausing every business. The compliance key adds a payee to
/// the denied list at once; only the cold multisig, proven a quorum, takes
/// one off. The list is checked when an intent opens and again when it
/// settles.
///
/// Item 7: recovery. The recovery party cannot name itself; the business
/// wallet can cancel a recovery and replace the recovery party in one step;
/// a recovery cannot complete while compliance has the account frozen.
module splash_core::recipient_and_recovery_tests;

use splash_core::test_clock::advance_ms;
use fun advance_ms as sui::clock::Clock.advance_ms;

use splash_core::address_registry::Registry;
use splash_core::audit_anchor;
use splash_core::business_account::{Self, BusinessAccount};
use splash_core::cap_registry::CapRegistry;
use splash_core::compliance_config::{Self, ComplianceConfig, ComplianceCap};
use splash_core::multisig;
use splash_core::payment_intent;
use splash_core::v2_harness as h;
use std::unit_test::assert_eq;
use sui::clock::Clock;
use sui::test_scenario::{Self as ts, Scenario};

const HASH: vector<u8> = b"0123456789abcdef0123456789abcdef";
const BLOB: vector<u8> = b"walrus-blob-id";
const RESCUER: address = @0xCAFE;
const RESCUER_2: address = @0xCAFF;
const NEW_KEY: address = @0x5EED;

// ─── Helpers ───────────────────────────────────────────────────────────────

/// The compliance key (held by the founder in the harness) denies `who`.
fun deny(s: &mut Scenario, who: address) {
    s.next_tx(h::founder());
    let mut config = s.take_shared<ComplianceConfig>();
    let cap = s.take_from_sender<ComplianceCap>();
    let caps = s.take_shared<CapRegistry>();
    compliance_config::deny_recipient(&mut config, &cap, &caps, who);
    ts::return_shared(caps);
    s.return_to_sender(cap);
    ts::return_shared(config);
}

/// The cold multisig, sent by `sender` presenting the harness quorum, allows
/// `who` again.
fun allow(s: &mut Scenario, sender: address, who: address) {
    s.next_tx(sender);
    let mut config = s.take_shared<ComplianceConfig>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    compliance_config::admin_allow_recipient(
        &admin, &mut config, who, h::keys(), h::weights(), h::threshold(), s.ctx(),
    );
    business_account::destroy_admin_cap_for_testing(admin);
    ts::return_shared(config);
}

/// The wallet opens a bank payout to `h::recipient()` and shares it.
fun wallet_opens(s: &mut Scenario, n: u8): ID {
    s.next_tx(h::wallet());
    let mut account = s.take_shared<BusinessAccount>();
    let config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let intent = h::wallet_intent(&mut account, &config, n, h::amount(), &c, s.ctx());
    let id = object::id(&intent);
    payment_intent::share_intent(intent);
    ts::return_shared(c);
    ts::return_shared(config);
    ts::return_shared(account);
    id
}

/// The wallet pays the shared intent `id` and anchors it.
fun wallet_pays(s: &mut Scenario, id: ID) {
    s.next_tx(h::wallet());
    let mut account = s.take_shared<BusinessAccount>();
    let config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    let mut intent = s.take_shared_by_id<payment_intent::PaymentIntent>(id);
    let payment = h::usdc(h::amount(), s.ctx());
    let receipt = h::confirm(&mut intent, &mut account, &config, payment, h::settle_by(&c), &c, s.ctx());
    audit_anchor::anchor(receipt, HASH, BLOB, &c, s.ctx());
    ts::return_shared(intent);
    ts::return_shared(c);
    ts::return_shared(config);
    ts::return_shared(account);
}

fun advance(s: &mut Scenario, by_ms: u64) {
    s.next_tx(h::founder());
    let mut c = s.take_shared<Clock>();
    c.advance_ms(by_ms);
    ts::return_shared(c);
}

/// The wallet (the membership authority once registered) names `who`.
fun name_rescuer(s: &mut Scenario, who: address) {
    s.next_tx(h::wallet());
    let mut account = s.take_shared<BusinessAccount>();
    business_account::set_recovery_party(&mut account, who, s.ctx());
    ts::return_shared(account);
}

fun request(s: &mut Scenario, by: address, new_owner: address) {
    s.next_tx(by);
    let mut account = s.take_shared<BusinessAccount>();
    let c = s.take_shared<Clock>();
    business_account::request_recovery(&mut account, new_owner, &c, s.ctx());
    ts::return_shared(c);
    ts::return_shared(account);
}

fun execute(s: &mut Scenario, by: address) {
    s.next_tx(by);
    let mut account = s.take_shared<BusinessAccount>();
    let c = s.take_shared<Clock>();
    business_account::execute_recovery(&mut account, &c, s.ctx());
    ts::return_shared(c);
    ts::return_shared(account);
}

fun pending(s: &mut Scenario): bool {
    s.next_tx(h::founder());
    let account = s.take_shared<BusinessAccount>();
    let p = business_account::has_pending_recovery(&account);
    ts::return_shared(account);
    p
}

// ─── Item 6: denied recipients ─────────────────────────────────────────────

#[test]
#[expected_failure(abort_code = compliance_config::E_RECIPIENT_DENIED)]
/// No intent opens to a denied payee.
fun no_intent_opens_to_a_denied_recipient() {
    let mut s = h::setup();
    deny(&mut s, h::recipient());
    wallet_opens(&mut s, 1);
    s.end();
}

#[test]
#[expected_failure(abort_code = compliance_config::E_RECIPIENT_DENIED)]
/// A payee denied after the intent opened is not paid: settlement checks
/// the list again.
fun an_open_intent_to_a_newly_denied_recipient_does_not_settle() {
    let mut s = h::setup();
    let id = wallet_opens(&mut s, 1);
    deny(&mut s, h::recipient());
    wallet_pays(&mut s, id);
    s.end();
}

#[test]
/// The quorum takes a payee off the list and it can be paid again.
fun the_quorum_allows_a_recipient_again() {
    let mut s = h::setup();
    deny(&mut s, h::recipient());
    allow(&mut s, h::wallet(), h::recipient());
    let id = wallet_opens(&mut s, 1);
    wallet_pays(&mut s, id);
    s.next_tx(h::founder());
    let config = s.take_shared<ComplianceConfig>();
    assert_eq!(compliance_config::is_recipient_denied(&config, h::recipient()), false);
    ts::return_shared(config);
    s.end();
}

#[test]
#[expected_failure(abort_code = multisig::E_NOT_THIS_MULTISIG)]
/// One key holding AdminCap cannot take a payee off: a loosening needs the
/// quorum.
fun one_key_cannot_allow_a_denied_recipient() {
    let mut s = h::setup();
    deny(&mut s, h::recipient());
    allow(&mut s, h::owner_2(), h::recipient());
    s.end();
}

#[test]
#[expected_failure(abort_code = compliance_config::E_ALREADY_DENIED)]
fun denying_twice_aborts() {
    let mut s = h::setup();
    deny(&mut s, h::recipient());
    deny(&mut s, h::recipient());
    s.end();
}

#[test]
#[expected_failure(abort_code = compliance_config::E_NOT_DENIED)]
fun allowing_an_address_never_denied_aborts() {
    let mut s = h::setup();
    allow(&mut s, h::wallet(), h::recipient());
    s.end();
}

#[test]
/// Denying one payee leaves the others alone.
fun denying_one_recipient_does_not_stop_another() {
    let mut s = h::setup();
    deny(&mut s, @0xD0D0);
    let id = wallet_opens(&mut s, 1);
    wallet_pays(&mut s, id);
    s.end();
}

// ─── Item 7: recovery ──────────────────────────────────────────────────────

#[test]
#[expected_failure(abort_code = business_account::E_RECOVERY_IS_INSIDER)]
/// The recovery party cannot recover itself into an owner.
fun the_recovery_party_cannot_name_itself() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, RESCUER);
    s.end();
}

#[test]
/// The business wallet, which is not itself an owner, cancels a recovery.
fun the_wallet_cancels_a_recovery() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    assert_eq!(pending(&mut s), true);
    s.next_tx(h::wallet());
    {
        let mut account = s.take_shared<BusinessAccount>();
        business_account::cancel_recovery(&mut account, s.ctx());
        ts::return_shared(account);
    };
    assert_eq!(pending(&mut s), false);
    s.end();
}

#[test]
/// Naming a new recovery party cancels the running recovery in the same
/// step, so a hostile party cannot keep re-requesting faster than the
/// quorum can replace it.
fun naming_a_new_recovery_party_cancels_the_running_recovery() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    name_rescuer(&mut s, RESCUER_2);
    assert_eq!(pending(&mut s), false);
    s.next_tx(h::founder());
    let account = s.take_shared<BusinessAccount>();
    assert_eq!(business_account::recovery_party(&account), option::some(RESCUER_2));
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_RECOVERY_PARTY)]
/// The replaced party's request is gone and it can no longer execute.
fun the_replaced_recovery_party_cannot_execute() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    name_rescuer(&mut s, RESCUER_2);
    advance(&mut s, business_account::recovery_delay_ms());
    execute(&mut s, RESCUER);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_RECOVERY_NOT_DUE)]
/// The new party starts the full 72 hours afresh.
fun the_new_recovery_party_waits_the_full_notice() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    // A second before the first request is due (Sui 1.86.1 test transactions
    // each move the clock 1 ms, so the steps between need room), then the
    // instant the first request would have been due.
    advance(&mut s, business_account::recovery_delay_ms() - 1_000);
    name_rescuer(&mut s, RESCUER_2);
    request(&mut s, RESCUER_2, NEW_KEY);
    advance(&mut s, 1_000);
    execute(&mut s, RESCUER_2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_FROZEN)]
/// A matured recovery cannot complete while compliance has the account
/// frozen.
fun recovery_does_not_complete_under_a_compliance_freeze() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    advance(&mut s, business_account::recovery_delay_ms());
    s.next_tx(h::wallet());
    {
        let mut account = s.take_shared<BusinessAccount>();
        let mut reg = s.take_shared<Registry>();
        let admin = business_account::admin_cap_for_testing(s.ctx());
        business_account::admin_freeze(&admin, &mut account, &mut reg, h::keys(), h::weights(), h::threshold(), s.ctx());
        business_account::destroy_admin_cap_for_testing(admin);
        ts::return_shared(reg);
        ts::return_shared(account);
    };
    execute(&mut s, RESCUER);
    s.end();
}

#[test]
/// Without a freeze the same matured recovery adds the new key.
fun a_matured_recovery_adds_the_new_key() {
    let mut s = h::setup();
    name_rescuer(&mut s, RESCUER);
    request(&mut s, RESCUER, NEW_KEY);
    advance(&mut s, business_account::recovery_delay_ms());
    execute(&mut s, RESCUER);
    s.next_tx(h::founder());
    let account = s.take_shared<BusinessAccount>();
    assert_eq!(business_account::is_owner(&account, NEW_KEY), true);
    ts::return_shared(account);
    s.end();
}
