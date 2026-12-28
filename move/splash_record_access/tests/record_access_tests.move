/// Who may open a sealed payment record.
///
/// The properties pinned here: only a multisig no single member can sign for
/// grants, and only with the cap; a grant names one record of this policy, one
/// auditor and at most seven days; nothing opens until the auditor has logged a
/// reason; an opening lasts ten minutes and never past the grant's end; one
/// grant never opens a second record or answers a second reader; a cancelled
/// grant answers nobody, in the middle of a window too.
///
/// Governance is the 2-of-3 passkey multisig from `v2_harness`. Move tests do
/// not check signatures, so a test acts as a multisig by sending as its
/// address. The spec's numbers are written out rather than read from the
/// module, so a change to a constant fails here.
#[test_only]
#[allow(implicit_const_copy)]
module splash_record_access::record_access_tests;

use splash_core::v2_harness as h;
use splash_record_access::record_access::{
    Self as ra,
    AccessPolicy,
    AccessCancelled,
    AccessGranted,
    Grant,
    GrantCap,
    RecordOpened,
};
use std::unit_test::assert_eq;
use sui::clock::{Self, Clock};
use sui::event;
use sui::test_scenario::{Self as ts, Scenario};

const PUBLISHER: address = @0xA;
const AUDITOR: address = @0xA0D1;
const OTHER_AUDITOR: address = @0xA0D2;
const STRANGER: address = @0xBAD;

/// weighted_single_signer_2_1_1 of splash_core's `multisig_tests`: reads as
/// 2-of-3, member one signs alone.
const WEIGHTED_SINGLE_SIGNER_2_1_1: address = @0xe461c942f4635e04fd72371ab24ff27c8eda59582f7a0f054cf2c14f2ad1d350;

const START: u64 = 1_000_000;
const MINUTE: u64 = 60_000;
const DAY: u64 = 86_400_000;
const WEEK: u64 = 604_800_000;

const REASON: vector<u8> = x"1111111111111111111111111111111111111111111111111111111111111111";
const WHY: vector<u8> = x"2222222222222222222222222222222222222222222222222222222222222222";
const SHORT_HASH: vector<u8> = x"11111111111111111111111111111111111111111111111111111111111111";
const RANDOM_A: vector<u8> = x"000102030405060708090a0b0c0d0e0f";
const RANDOM_B: vector<u8> = x"000102030405060708090a0b0c0d0e10";

/// Published, with the cap at the governance multisig.
fun begin(): (Scenario, Clock) {
    let mut s = ts::begin(PUBLISHER);
    ra::init_for_testing(s.ctx());
    let mut clock = clock::create_for_testing(s.ctx());
    clock.set_for_testing(START);
    s.next_tx(PUBLISHER);
    let cap = s.take_from_sender<GrantCap>();
    transfer::public_transfer(cap, h::wallet());
    (s, clock)
}

fun end(s: Scenario, clock: Clock) {
    clock.destroy_for_testing();
    s.end();
}

fun record_of(s: &mut Scenario, random: vector<u8>): vector<u8> {
    let policy = s.take_shared<AccessPolicy>();
    let mut id = object::id(&policy).to_bytes();
    id.append(random);
    ts::return_shared(policy);
    id
}

fun grant_with(
    s: &mut Scenario,
    clock: &Clock,
    sender: address,
    weights: vector<u8>,
    record: vector<u8>,
    auditor: address,
    for_ms: u64,
    reason: vector<u8>,
) {
    s.next_tx(sender);
    let cap = s.take_from_sender<GrantCap>();
    let policy = s.take_shared<AccessPolicy>();
    ra::grant(&cap, &policy, h::keys(), weights, h::threshold(), record, auditor, for_ms, reason, clock, s.ctx());
    ts::return_shared(policy);
    s.return_to_sender(cap);
}

/// Governance grants record A to the auditor for `for_ms`.
fun granted(for_ms: u64): (Scenario, Clock, vector<u8>) {
    let (mut s, clock) = begin();
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, RANDOM_A);
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, AUDITOR, for_ms, REASON);
    (s, clock, record)
}

fun open_as(s: &mut Scenario, clock: &Clock, who: address, why: vector<u8>) {
    s.next_tx(who);
    let mut grant = s.take_shared<Grant>();
    ra::open(&mut grant, why, clock, s.ctx());
    ts::return_shared(grant);
}

/// What a key server asks: this id, for this reader, now.
fun ask(s: &mut Scenario, clock: &Clock, who: address, id: vector<u8>) {
    s.next_tx(who);
    let grant = s.take_shared<Grant>();
    ra::seal_approve_for_testing(id, &grant, clock, s.ctx());
    ts::return_shared(grant);
}

fun cancel(s: &mut Scenario, clock: &Clock) {
    s.next_tx(h::wallet());
    let cap = s.take_from_sender<GrantCap>();
    let mut grant = s.take_shared<Grant>();
    ra::cancel(&cap, &mut grant, clock);
    ts::return_shared(grant);
    s.return_to_sender(cap);
}

// ─── The path that works ───────────────────────────────────────────────────

#[test]
fun granted_opened_with_a_reason_then_answered() {
    let (mut s, clock, record) = granted(WEEK);
    assert_eq!(event::events_by_type<AccessGranted>().length(), 1);
    s.next_tx(AUDITOR);
    let grant = s.take_shared<Grant>();
    assert_eq!(grant.record(), record);
    assert_eq!(grant.auditor(), AUDITOR);
    assert_eq!(grant.expires_at_ms(), START + WEEK);
    assert_eq!(grant.open_until_ms(), 0);
    assert_eq!(grant.times_opened(), 0);
    assert!(!grant.is_cancelled());
    ts::return_shared(grant);

    s.next_tx(AUDITOR);
    let mut grant = s.take_shared<Grant>();
    ra::open(&mut grant, WHY, &clock, s.ctx());
    assert_eq!(event::events_by_type<RecordOpened>().length(), 1);
    assert_eq!(grant.open_until_ms(), START + 10 * MINUTE);
    assert_eq!(grant.times_opened(), 1);
    ts::return_shared(grant);

    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test]
fun answers_to_the_last_millisecond_of_the_ten_minutes() {
    let (mut s, mut clock, record) = granted(WEEK);
    open_as(&mut s, &clock, AUDITOR, WHY);
    clock.set_for_testing(START + 10 * MINUTE - 1);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test]
fun every_opening_is_its_own_log_entry() {
    let (mut s, mut clock, record) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    clock.set_for_testing(START + 5 * MINUTE);
    s.next_tx(AUDITOR);
    let mut grant = s.take_shared<Grant>();
    ra::open(&mut grant, REASON, &clock, s.ctx());
    assert_eq!(event::events_by_type<RecordOpened>().length(), 1);
    assert_eq!(grant.times_opened(), 2);
    assert_eq!(grant.open_until_ms(), START + 15 * MINUTE);
    ts::return_shared(grant);
    clock.set_for_testing(START + 14 * MINUTE);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test]
fun an_opening_never_outlasts_the_grant() {
    let (mut s, clock, _) = granted(4 * MINUTE);
    open_as(&mut s, &clock, AUDITOR, WHY);
    s.next_tx(AUDITOR);
    let grant = s.take_shared<Grant>();
    assert_eq!(grant.open_until_ms(), START + 4 * MINUTE);
    ts::return_shared(grant);
    end(s, clock);
}

// ─── Granting: what is refused ─────────────────────────────────────────────

/// The publisher's one key holds the cap until it is transferred. It cannot
/// use it: the sender is not the multisig the keys derive.
#[test, expected_failure(abort_code = splash_core::multisig::E_NOT_THIS_MULTISIG)]
fun the_publisher_alone_cannot_grant() {
    let mut s = ts::begin(PUBLISHER);
    ra::init_for_testing(s.ctx());
    let clock = clock::create_for_testing(s.ctx());
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, RANDOM_A);
    grant_with(&mut s, &clock, PUBLISHER, h::weights(), record, AUDITOR, DAY, REASON);
    end(s, clock);
}

/// A multisig one member can sign for is not two people.
#[test, expected_failure(abort_code = splash_core::multisig::E_NOT_A_QUORUM)]
fun a_multisig_one_member_can_sign_for_cannot_grant() {
    let (mut s, clock) = begin();
    s.next_tx(h::wallet());
    let cap = s.take_from_sender<GrantCap>();
    transfer::public_transfer(cap, WEIGHTED_SINGLE_SIGNER_2_1_1);
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, RANDOM_A);
    grant_with(&mut s, &clock, WEIGHTED_SINGLE_SIGNER_2_1_1, vector[2, 1, 1], record, AUDITOR, DAY, REASON);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_DURATION)]
fun a_grant_of_no_time_is_refused() {
    let (s, clock, _) = granted(0);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_DURATION)]
fun a_grant_over_seven_days_is_refused() {
    let (s, clock, _) = granted(WEEK + 1);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_AUDITOR)]
fun the_zero_address_is_nobody() {
    let (mut s, clock) = begin();
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, RANDOM_A);
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, @0x0, DAY, REASON);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_REASON_HASH)]
fun a_grant_needs_a_whole_reason_hash() {
    let (mut s, clock) = begin();
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, RANDOM_A);
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, AUDITOR, DAY, SHORT_HASH);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_RECORD_ID)]
fun an_id_of_another_policy_is_refused() {
    let (mut s, clock) = begin();
    let mut record = object::id_from_address(@0xC0DE).to_bytes();
    record.append(RANDOM_A);
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, AUDITOR, DAY, REASON);
    end(s, clock);
}

/// The policy's id alone, or with a short random part, is not a record.
#[test, expected_failure(abort_code = ra::E_BAD_RECORD_ID)]
fun an_id_with_too_little_random_is_refused() {
    let (mut s, clock) = begin();
    s.next_tx(PUBLISHER);
    let record = record_of(&mut s, x"000102030405060708090a0b0c0d0e");
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, AUDITOR, DAY, REASON);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_RECORD_ID)]
fun an_id_that_is_too_long_is_refused() {
    let (mut s, clock) = begin();
    s.next_tx(PUBLISHER);
    let mut random = REASON;
    random.push_back(0);
    let record = record_of(&mut s, random);
    grant_with(&mut s, &clock, h::wallet(), h::weights(), record, AUDITOR, DAY, REASON);
    end(s, clock);
}

// ─── Opening: what is refused ──────────────────────────────────────────────

#[test, expected_failure(abort_code = ra::E_NOT_THE_AUDITOR)]
fun nobody_else_can_open_it() {
    let (mut s, clock, _) = granted(DAY);
    open_as(&mut s, &clock, STRANGER, WHY);
    end(s, clock);
}

/// The people who grant are not readers either.
#[test, expected_failure(abort_code = ra::E_NOT_THE_AUDITOR)]
fun governance_cannot_open_what_it_granted() {
    let (mut s, clock, _) = granted(DAY);
    open_as(&mut s, &clock, h::wallet(), WHY);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_BAD_REASON_HASH)]
fun opening_without_a_reason_is_refused() {
    let (mut s, clock, _) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, vector[]);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_GRANT_ENDED)]
fun opening_at_the_end_time_is_too_late() {
    let (mut s, mut clock, _) = granted(DAY);
    clock.set_for_testing(START + DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_GRANT_CANCELLED)]
fun a_cancelled_grant_cannot_be_opened() {
    let (mut s, clock, _) = granted(DAY);
    cancel(&mut s, &clock);
    open_as(&mut s, &clock, AUDITOR, WHY);
    end(s, clock);
}

// ─── The key servers' question: what is refused ────────────────────────────

/// No log entry, no key.
#[test, expected_failure(abort_code = ra::E_NOT_OPEN)]
fun a_grant_alone_answers_nobody() {
    let (mut s, clock, record) = granted(DAY);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_NOT_OPEN)]
fun the_ten_minutes_end() {
    let (mut s, mut clock, record) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    clock.set_for_testing(START + 10 * MINUTE);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_GRANT_ENDED)]
fun the_grant_ends_in_the_middle_of_a_window() {
    let (mut s, mut clock, record) = granted(4 * MINUTE);
    open_as(&mut s, &clock, AUDITOR, WHY);
    clock.set_for_testing(START + 4 * MINUTE);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_NOT_THE_AUDITOR)]
fun an_open_window_answers_only_its_auditor() {
    let (mut s, clock, record) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    ask(&mut s, &clock, OTHER_AUDITOR, record);
    end(s, clock);
}

/// One grant never opens a second payment, however close the ids are.
#[test, expected_failure(abort_code = ra::E_WRONG_RECORD)]
fun an_open_window_answers_only_its_record() {
    let (mut s, clock, _) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    s.next_tx(PUBLISHER);
    let other = record_of(&mut s, RANDOM_B);
    ask(&mut s, &clock, AUDITOR, other);
    end(s, clock);
}

/// A longer or shorter id is another id: Seal derives a different key for it.
#[test, expected_failure(abort_code = ra::E_WRONG_RECORD)]
fun a_prefix_of_the_record_is_not_the_record() {
    let (mut s, clock, mut record) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    record.pop_back();
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test, expected_failure(abort_code = ra::E_GRANT_CANCELLED)]
fun cancelling_shuts_an_open_window() {
    let (mut s, clock, record) = granted(DAY);
    open_as(&mut s, &clock, AUDITOR, WHY);
    cancel(&mut s, &clock);
    ask(&mut s, &clock, AUDITOR, record);
    end(s, clock);
}

#[test]
fun cancelling_is_logged_once() {
    let (mut s, clock, _) = granted(DAY);
    cancel(&mut s, &clock);
    s.next_tx(h::wallet());
    let cap = s.take_from_sender<GrantCap>();
    let mut grant = s.take_shared<Grant>();
    assert!(grant.is_cancelled());
    ra::cancel(&cap, &mut grant, &clock);
    assert_eq!(event::events_by_type<AccessCancelled>().length(), 0);
    ts::return_shared(grant);
    s.return_to_sender(cap);
    end(s, clock);
}
