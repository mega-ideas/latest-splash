/// Backup keys: members of the business wallet who are not owners.
///
/// An owner's recovery words, or a key the company's lawyer, CFO or custodian
/// holds. The rules that matter, in the order they are tested:
///
///   * a backup key never pays alone, and the owners never need one to pay;
///   * only the owners' side adds or removes one, under the owner rules;
///   * the same address is never a backup key and an owner, or a backup key
///     and the recovery party, whichever comes first;
///   * a backup key in a wallet cannot be taken off the account under it;
///   * a backup key holds no other power: it cannot freeze the account.
#[test_only]
#[allow(implicit_const_copy)]
module splash_core::backup_signer_tests;

use splash_core::address_registry::{Self, Registry};
use splash_core::business_account::{Self, BusinessAccount};
use splash_core::multisig;
use splash_core::v2_harness as h;
use std::unit_test::assert_eq;
use sui::clock::Clock;
use sui::test_scenario::{Self as ts, Scenario};

// From `multisig_tests.move`. The words are an Ed25519 key, which is what a
// recovery phrase makes; the holder has a key of their own.
const WORDS: vector<u8> = x"00d04ab232742bb4ab3a1368bd4615e4e6d0224ab71a016baf8520a332c9778737";
const WORDS_ADDRESS: address = @0x0881c07520943bbf13989b92892093c1b50672156fa5f873c22892701cb2e207;
const WORDS_2: vector<u8> = x"0102466d7fcae563e5cb09a0d1870bb580344804617879a14949cf22285f1bae3f27";
const WORDS_2_ADDRESS: address = @0xe059fa59fda3d2f6942a7434b7f4fbe1478d6409e858a02e07ebb0e204d14627;
const HOLDER: vector<u8> = x"020351a7580833898ea1b183cbd7350a4099078c6ef1c1e18e970cd7683035f25e7d";
const HOLDER_ADDRESS: address = @0x5122557a84a87cb35116817c2172c7b1e93c56fa7cb6b71d9d6133e9ce6a06f2;

const RESCUER: address = @0xEC0;
const NEWCOMER: address = @0xBEE;
const OBSERVER: address = @0x0B5;

// ─── Helpers ───────────────────────────────────────────────────────────────

macro fun act($s: &mut Scenario, $by: address, $f: |&mut BusinessAccount, &mut TxContext|) {
    let s = $s;
    s.next_tx($by);
    let mut account = s.take_shared<BusinessAccount>();
    $f(&mut account, s.ctx());
    ts::return_shared(account);
}

fun read(s: &mut Scenario): BusinessAccount {
    s.next_tx(OBSERVER);
    s.take_shared<BusinessAccount>()
}

fun add(s: &mut Scenario, by: address, who: address) {
    act!(s, by, |a, ctx| business_account::add_backup_signer(a, who, ctx));
}

fun remove(s: &mut Scenario, by: address, who: address) {
    act!(s, by, |a, ctx| business_account::remove_backup_signer(a, who, ctx));
}

/// The founder nominates the wallet these members make, and it registers.
fun register(s: &mut Scenario, keys: vector<vector<u8>>, weights: vector<u8>, threshold: u16) {
    let wallet = multisig::derive_address(&keys, &weights, threshold);
    let alone = multisig::is_single_signer(&weights, threshold);
    act!(s, h::founder(), |a, ctx| business_account::nominate_wallet(a, wallet, alone, ctx));
    s.next_tx(wallet);
    let mut account = s.take_shared<BusinessAccount>();
    let mut reg = s.take_shared<Registry>();
    business_account::register_wallet(&mut account, &mut reg, keys, weights, threshold, alone, s.ctx());
    ts::return_shared(reg);
    ts::return_shared(account);
}

/// One owner, their words and a holder: 2 + 1 + 1, threshold 2.
fun one_owner_keys(): vector<vector<u8>> { vector[h::passkey(0), WORDS, HOLDER] }
fun one_owner_wallet(): address { multisig::derive_address(&one_owner_keys(), &vector[2, 1, 1], 2) }

fun setup_one_owner(): Scenario {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), WORDS_ADDRESS);
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    register(&mut s, one_owner_keys(), vector[2, 1, 1], 2);
    s
}

fun freeze_by_compliance(s: &mut Scenario) {
    s.next_tx(h::finance_multisig());
    let mut account = s.take_shared<BusinessAccount>();
    let mut reg = s.take_shared<address_registry::Registry>();
    let admin = business_account::admin_cap_for_testing(s.ctx());
    business_account::admin_freeze(&admin, &mut account, &mut reg, h::keys(), h::weights(), 3, s.ctx());
    business_account::destroy_admin_cap_for_testing(admin);
    ts::return_shared(reg);
    ts::return_shared(account);
}

fun recovery_asked_for(s: &mut Scenario, new_owner: address) {
    act!(s, h::founder(), |a, ctx| business_account::set_recovery_party(a, RESCUER, ctx));
    s.next_tx(RESCUER);
    let mut account = s.take_shared<BusinessAccount>();
    let clock = s.take_shared<Clock>();
    business_account::request_recovery(&mut account, new_owner, &clock, s.ctx());
    ts::return_shared(clock);
    ts::return_shared(account);
}

// ═══ What a wallet with backup keys looks like ═════════════════════════════

#[test]
/// One owner pays alone; the words and the holder's key are members.
fun one_owner_with_words_and_a_holder_registers() {
    let mut s = setup_one_owner();
    let account = read(&mut s);
    assert_eq!(business_account::wallet(&account), one_owner_wallet());
    assert_eq!(business_account::wallet_threshold(&account), 2);
    assert!(business_account::is_single_signer_wallet(&account));
    assert!(business_account::is_wallet_signer(&account, HOLDER_ADDRESS));
    assert!(business_account::is_backup_signer(&account, HOLDER_ADDRESS));
    // A backup key is a member of the wallet and not an owner of the account.
    assert!(!business_account::is_owner(&account, HOLDER_ADDRESS));
    assert!(!business_account::is_owner(&account, WORDS_ADDRESS));
    assert_eq!(business_account::backup_signers(&account), vector[WORDS_ADDRESS, HOLDER_ADDRESS]);
    ts::return_shared(account);
    s.end();
}

#[test]
/// Two owners, both their words and a holder: 2 + 2 + 2 + 1 + 1, threshold 4.
/// Nobody signs alone.
fun two_owners_with_words_and_a_holder_register() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    add(&mut s, h::owner_2(), WORDS_ADDRESS);
    add(&mut s, h::owner_2(), WORDS_2_ADDRESS);
    let keys = vector[h::passkey(0), h::passkey(1), HOLDER, WORDS, WORDS_2];
    register(&mut s, keys, vector[2, 2, 2, 1, 1], 4);
    let account = read(&mut s);
    assert!(!business_account::is_single_signer_wallet(&account));
    assert_eq!(business_account::wallet_signers(&account).length(), 5);
    ts::return_shared(account);
    s.end();
}

#[test]
/// An account starts with no backup key, and a wallet needs none.
fun a_new_account_has_no_backup_key() {
    let mut s = h::setup();
    let account = read(&mut s);
    assert!(business_account::backup_signers(&account).is_empty());
    ts::return_shared(account);
    s.end();
}

// ═══ A backup key never pays alone, and is never needed to pay ═════════════

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_SIGNS_ALONE)]
fun a_backup_key_that_could_pay_alone_is_refused_at_registration() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    register(&mut s, vector[h::passkey(0), HOLDER], vector[2, 2], 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_SIGNS_ALONE)]
/// The weight can be past the threshold as well as at it.
fun a_backup_key_heavier_than_the_threshold_is_refused() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    register(&mut s, vector[h::passkey(0), HOLDER], vector[2, 255], 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_OWNERS_NEED_A_BACKUP)]
/// 1 + 1 with threshold 2: the owner could never pay without the holder.
fun a_wallet_whose_owner_needs_the_holder_is_refused() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    register(&mut s, vector[h::passkey(0), HOLDER], vector[1, 1], 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_OWNERS_NEED_A_BACKUP)]
/// A wallet made of backup keys only.
fun a_wallet_with_no_owner_in_it_is_refused() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), WORDS_ADDRESS);
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    register(&mut s, vector[WORDS, HOLDER], vector[1, 1], 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_SIGNER_NOT_AN_OWNER)]
/// A key the owners never named is still nobody.
fun a_key_the_owners_never_named_is_refused() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), WORDS_ADDRESS);
    register(&mut s, one_owner_keys(), vector[2, 1, 1], 2);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_SIGNS_ALONE)]
fun a_rotation_cannot_give_a_backup_key_the_wallet() {
    let mut s = setup_one_owner();
    act!(&mut s, one_owner_wallet(), |a, ctx| {
        business_account::rotate_wallet(a, one_owner_keys(), vector[2, 1, 2], 2, true, ctx);
    });
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_OWNERS_NEED_A_BACKUP)]
fun a_rotation_cannot_make_the_holder_necessary() {
    let mut s = setup_one_owner();
    act!(&mut s, one_owner_wallet(), |a, ctx| {
        business_account::rotate_wallet(a, one_owner_keys(), vector[2, 1, 1], 3, false, ctx);
    });
    s.end();
}

// ═══ Adding one later, and taking one out ══════════════════════════════════

#[test]
/// A business that started without one adds a holder: the wallet names the
/// key and rotates to the wallet that has it, in one transaction.
fun a_wallet_adds_a_holder_later() {
    let mut s = h::setup();
    let keys = vector[h::passkey(0), h::passkey(1), HOLDER];
    let weights = vector[1, 1, 1];
    act!(&mut s, h::wallet(), |a, ctx| {
        business_account::add_backup_signer(a, HOLDER_ADDRESS, ctx);
        business_account::rotate_wallet(a, keys, weights, 2, false, ctx);
    });
    let next = multisig::derive_address(&keys, &weights, 2);
    h::confirm_rotation(&mut s, next);
    let account = read(&mut s);
    assert_eq!(business_account::wallet(&account), next);
    assert!(business_account::is_wallet_signer(&account, HOLDER_ADDRESS));
    ts::return_shared(account);
    s.end();
}

#[test]
/// The holder leaves: out of the wallet first, then off the account.
fun a_holder_is_rotated_out_and_then_removed() {
    let mut s = setup_one_owner();
    let keys = vector[h::passkey(0), WORDS];
    act!(&mut s, one_owner_wallet(), |a, ctx| {
        business_account::rotate_wallet(a, keys, vector[2, 1], 2, true, ctx);
    });
    let next = multisig::derive_address(&keys, &vector[2, 1], 2);
    h::confirm_rotation(&mut s, next);
    remove(&mut s, next, HOLDER_ADDRESS);
    let account = read(&mut s);
    assert!(!business_account::is_backup_signer(&account, HOLDER_ADDRESS));
    assert_eq!(business_account::backup_signers(&account), vector[WORDS_ADDRESS]);
    ts::return_shared(account);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_A_SIGNER)]
fun a_backup_key_in_the_wallet_cannot_be_removed() {
    let mut s = setup_one_owner();
    remove(&mut s, one_owner_wallet(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_A_SIGNER)]
/// Nor one that a rotation still waiting for its confirmation names.
fun a_backup_key_in_a_pending_rotation_cannot_be_removed() {
    let mut s = h::setup();
    act!(&mut s, h::wallet(), |a, ctx| {
        business_account::add_backup_signer(a, HOLDER_ADDRESS, ctx);
        business_account::rotate_wallet(a, vector[h::passkey(0), h::passkey(1), HOLDER], vector[1, 1, 1], 2, false, ctx);
    });
    remove(&mut s, h::wallet(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_A_BACKUP)]
fun an_owner_is_not_removed_as_a_backup_key() {
    let mut s = h::setup_without_wallet();
    remove(&mut s, h::founder(), h::owner_2());
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_ALREADY_A_BACKUP)]
fun a_backup_key_is_added_once() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_INVALID_ADDRESS)]
fun the_zero_address_is_no_backup_key() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), @0x0);
    s.end();
}

#[test]
fun nine_backup_keys_fit() {
    let mut s = h::setup_without_wallet();
    act!(&mut s, h::founder(), |a, ctx| {
        business_account::max_backup_signers().do!(|i| {
            business_account::add_backup_signer(a, sui::address::from_u256(0xB000 + (i as u256)), ctx);
        });
    });
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_TOO_MANY_MEMBERS)]
fun a_tenth_backup_key_does_not() {
    let mut s = h::setup_without_wallet();
    act!(&mut s, h::founder(), |a, ctx| {
        (business_account::max_backup_signers() + 1).do!(|i| {
            business_account::add_backup_signer(a, sui::address::from_u256(0xB000 + (i as u256)), ctx);
        });
    });
    s.end();
}

// ═══ Only the owners' side changes them ════════════════════════════════════

#[test]
#[expected_failure(abort_code = business_account::E_NOT_AN_OWNER)]
fun a_stranger_cannot_add_a_backup_key() {
    let mut s = h::setup_without_wallet();
    add(&mut s, NEWCOMER, NEWCOMER);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_AN_OWNER)]
/// A backup key has no say in who else is one.
fun a_backup_key_cannot_add_another() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    add(&mut s, HOLDER_ADDRESS, NEWCOMER);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_THE_WALLET)]
/// Once there is a wallet, one owner alone cannot name a key either.
fun after_registration_an_owner_cannot_add_a_backup_key() {
    let mut s = h::setup();
    add(&mut s, h::owner_2(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_THE_WALLET)]
fun after_registration_an_owner_cannot_remove_a_backup_key() {
    let mut s = h::setup();
    add(&mut s, h::wallet(), HOLDER_ADDRESS);
    remove(&mut s, h::owner_2(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_FROZEN)]
fun no_backup_key_is_added_under_a_compliance_freeze() {
    let mut s = h::setup();
    freeze_by_compliance(&mut s);
    add(&mut s, h::wallet(), HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_FROZEN)]
fun before_registration_no_backup_key_is_added_under_an_owner_freeze() {
    let mut s = h::setup_without_wallet();
    act!(&mut s, h::owner_2(), |a, ctx| business_account::freeze_account(a, ctx));
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    s.end();
}

#[test]
/// Both changes are authority changes, so approvals in flight die.
fun adding_and_removing_a_backup_key_bumps_the_authority_epoch() {
    let mut s = h::setup();
    let account = read(&mut s);
    let before = business_account::authority_epoch(&account);
    ts::return_shared(account);
    add(&mut s, h::wallet(), HOLDER_ADDRESS);
    remove(&mut s, h::wallet(), HOLDER_ADDRESS);
    let account = read(&mut s);
    assert_eq!(business_account::authority_epoch(&account), before + 2);
    ts::return_shared(account);
    s.end();
}

// ═══ Never an insider too, whichever comes first ═══════════════════════════

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
fun an_owner_cannot_be_a_backup_key() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), h::owner_2());
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
fun a_backup_key_cannot_become_an_owner() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    act!(&mut s, h::founder(), |a, ctx| business_account::add_owner(a, HOLDER_ADDRESS, ctx));
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
fun the_recovery_party_cannot_be_a_backup_key() {
    let mut s = h::setup_without_wallet();
    act!(&mut s, h::founder(), |a, ctx| business_account::set_recovery_party(a, RESCUER, ctx));
    add(&mut s, h::founder(), RESCUER);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
fun a_backup_key_cannot_be_the_recovery_party() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    act!(&mut s, h::founder(), |a, ctx| business_account::set_recovery_party(a, HOLDER_ADDRESS, ctx));
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
/// The recovery party cannot turn a backup key into an owner.
fun a_recovery_cannot_be_asked_for_a_backup_key() {
    let mut s = h::setup_without_wallet();
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    recovery_asked_for(&mut s, HOLDER_ADDRESS);
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_BACKUP_IS_INSIDER)]
/// Nor by asking first and having the key named during the notice.
fun a_recovery_does_not_land_on_an_address_named_a_backup_key_meanwhile() {
    let mut s = h::setup_without_wallet();
    recovery_asked_for(&mut s, HOLDER_ADDRESS);
    add(&mut s, h::founder(), HOLDER_ADDRESS);
    s.next_tx(RESCUER);
    let mut account = s.take_shared<BusinessAccount>();
    let mut clock = s.take_shared<Clock>();
    clock.increment_for_testing(business_account::recovery_delay_ms());
    business_account::execute_recovery(&mut account, &clock, s.ctx());
    ts::return_shared(clock);
    ts::return_shared(account);
    s.end();
}

// ═══ No other power ════════════════════════════════════════════════════════

#[test]
#[expected_failure(abort_code = business_account::E_NOT_AN_OWNER)]
/// The emergency brake is the owners'.
fun a_backup_key_cannot_freeze_the_account() {
    let mut s = setup_one_owner();
    act!(&mut s, HOLDER_ADDRESS, |a, ctx| business_account::freeze_account(a, ctx));
    s.end();
}

#[test]
#[expected_failure(abort_code = business_account::E_NOT_THE_WALLET)]
/// Alone, a backup key's transaction does not come from the wallet.
fun a_backup_key_cannot_rotate_the_wallet() {
    let mut s = setup_one_owner();
    act!(&mut s, HOLDER_ADDRESS, |a, ctx| {
        business_account::rotate_wallet(a, vector[HOLDER], vector[1], 1, true, ctx);
    });
    s.end();
}
