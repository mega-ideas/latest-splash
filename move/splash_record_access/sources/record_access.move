/// Who may open a sealed payment record, and the log of every opening.
///
/// A record is encrypted with Seal under this package and an id of its own:
/// the bytes of `AccessPolicy`'s object id, then a random part the server
/// makes. The key servers run `seal_approve` with the reader as the sender and
/// release the key only if it returns.
///
/// ─── The path ───────────────────────────────────────────────────────────────
///
///   1. `grant` — the holder of `GrantCap`, proved to be a multisig that no
///      single member can sign for, names one record, one auditor address and
///      how long, seven days at most. Emits `AccessGranted`.
///   2. `open` — the auditor signs this, with the hash of the reason. It emits
///      `RecordOpened` and starts a ten-minute window. The reason's text stays
///      off chain.
///   3. `seal_approve` — answers for that record, that auditor, inside that
///      window, and for nothing else.
///
/// `cancel` ends a grant at once, in the middle of a window too.
///
/// ─── What it does not promise ───────────────────────────────────────────────
///
/// An end time stops new openings. It cannot take back what an auditor already
/// read or saved. Enough key servers acting together could release a key
/// without asking this package; which servers are used is chosen when a record
/// is sealed (`config/seal.production.json`). And anyone can see that a record
/// was opened, by which address and when, though not what is in it.
module splash_record_access::record_access;

use splash_core::multisig;
use sui::clock::Clock;
use sui::event;

// ─── Abort codes ───────────────────────────────────────────────────────────
/// The id is not one of this policy's: it must start with the policy's own
/// object id and carry a random part after it.
const E_BAD_RECORD_ID: u64 = 1500;
/// A grant lasts more than zero and at most seven days.
const E_BAD_DURATION: u64 = 1501;
/// A reason is given as its 32-byte hash.
const E_BAD_REASON_HASH: u64 = 1502;
/// The zero address cannot be an auditor.
const E_BAD_AUDITOR: u64 = 1503;
/// The sender is not the auditor this grant names.
const E_NOT_THE_AUDITOR: u64 = 1504;
/// The grant's time has run out.
const E_GRANT_ENDED: u64 = 1505;
/// The grant was cancelled.
const E_GRANT_CANCELLED: u64 = 1506;
/// The grant is for another record.
const E_WRONG_RECORD: u64 = 1507;
/// The record has not been opened with a reason, or its ten minutes are over.
const E_NOT_OPEN: u64 = 1508;

// ─── Constants ─────────────────────────────────────────────────────────────
/// Seven days, in milliseconds: the longest a grant can last.
const MAX_GRANT_MS: u64 = 604_800_000;
/// Ten minutes, in milliseconds: how long one opening lasts.
const OPEN_MS: u64 = 600_000;
const HASH_BYTES: u64 = 32;
const POLICY_ID_BYTES: u64 = 32;
/// The random part is at least 16 bytes, so two records never share an id.
const MIN_RANDOM_BYTES: u64 = 16;
/// A longer id than this is a mistake, not a record.
const MAX_RECORD_ID_BYTES: u64 = 64;

// ─── Objects ───────────────────────────────────────────────────────────────

/// The one shared policy. Its object id is the start of every record's id, so
/// an id from another network or another package cannot be granted by mistake.
public struct AccessPolicy has key {
    id: UID,
}

/// The right to grant and to cancel. Made once, for the publisher, who
/// transfers it to the governance multisig. The publisher's single key cannot
/// use it: `grant` proves the sender is a quorum.
public struct GrantCap has key, store {
    id: UID,
}

/// One record, one auditor, until one moment. Shared, so the auditor can open
/// it and governance can cancel it. It is never deleted: it is part of the log.
public struct Grant has key {
    id: UID,
    record: vector<u8>,
    auditor: address,
    expires_at_ms: u64,
    /// The end of the current ten minutes; 0 until it is opened.
    open_until_ms: u64,
    times_opened: u64,
    cancelled: bool,
}

// ─── Events ────────────────────────────────────────────────────────────────

public struct AccessGranted has copy, drop {
    grant_id: ID,
    record: vector<u8>,
    auditor: address,
    granted_by: address,
    reason_hash: vector<u8>,
    granted_at_ms: u64,
    expires_at_ms: u64,
}

/// The log entry an auditor cannot avoid: without it the keys stay shut.
public struct RecordOpened has copy, drop {
    grant_id: ID,
    record: vector<u8>,
    auditor: address,
    reason_hash: vector<u8>,
    opened_at_ms: u64,
    open_until_ms: u64,
}

public struct AccessCancelled has copy, drop {
    grant_id: ID,
    record: vector<u8>,
    auditor: address,
    cancelled_at_ms: u64,
}

fun init(ctx: &mut TxContext) {
    transfer::share_object(AccessPolicy { id: object::new(ctx) });
    transfer::transfer(GrantCap { id: object::new(ctx) }, ctx.sender());
}

// ─── Granting ──────────────────────────────────────────────────────────────

/// Let `auditor` open `record` for the next `for_ms`. Signed by at least two
/// people: `keys`, `weights` and `threshold` are the sender's own members, and
/// a multisig one member can sign for is refused (1209).
public fun grant(
    _: &GrantCap,
    policy: &AccessPolicy,
    keys: vector<vector<u8>>,
    weights: vector<u8>,
    threshold: u16,
    record: vector<u8>,
    auditor: address,
    for_ms: u64,
    reason_hash: vector<u8>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    multisig::assert_quorum_sender(&keys, &weights, threshold, ctx);
    assert_record_of(policy, &record);
    assert!(auditor != @0x0, E_BAD_AUDITOR);
    assert!(for_ms > 0 && for_ms <= MAX_GRANT_MS, E_BAD_DURATION);
    assert!(reason_hash.length() == HASH_BYTES, E_BAD_REASON_HASH);

    let now = clock.timestamp_ms();
    let expires_at_ms = now + for_ms;
    let id = object::new(ctx);
    event::emit(AccessGranted {
        grant_id: id.to_inner(),
        record,
        auditor,
        granted_by: ctx.sender(),
        reason_hash,
        granted_at_ms: now,
        expires_at_ms,
    });
    transfer::share_object(Grant {
        id,
        record,
        auditor,
        expires_at_ms,
        open_until_ms: 0,
        times_opened: 0,
        cancelled: false,
    });
}

/// End a grant now. Taking access away needs no second proof of the quorum:
/// only the holder of the cap can call it, and it opens nothing. Cancelling a
/// cancelled grant changes nothing and logs nothing.
public fun cancel(_: &GrantCap, grant: &mut Grant, clock: &Clock) {
    if (grant.cancelled) return;
    grant.cancelled = true;
    grant.open_until_ms = 0;
    event::emit(AccessCancelled {
        grant_id: object::id(grant),
        record: grant.record,
        auditor: grant.auditor,
        cancelled_at_ms: clock.timestamp_ms(),
    });
}

// ─── Opening ───────────────────────────────────────────────────────────────

/// The auditor says why, and gets ten minutes, never past the grant's end.
/// Each opening, a second one inside the window too, is its own log entry.
public fun open(grant: &mut Grant, reason_hash: vector<u8>, clock: &Clock, ctx: &TxContext) {
    let now = clock.timestamp_ms();
    assert!(ctx.sender() == grant.auditor, E_NOT_THE_AUDITOR);
    assert!(!grant.cancelled, E_GRANT_CANCELLED);
    assert!(now < grant.expires_at_ms, E_GRANT_ENDED);
    assert!(reason_hash.length() == HASH_BYTES, E_BAD_REASON_HASH);

    grant.open_until_ms = (now + OPEN_MS).min(grant.expires_at_ms);
    grant.times_opened = grant.times_opened + 1;
    event::emit(RecordOpened {
        grant_id: object::id(grant),
        record: grant.record,
        auditor: grant.auditor,
        reason_hash,
        opened_at_ms: now,
        open_until_ms: grant.open_until_ms,
    });
}

/// What the key servers ask. It changes nothing and returns nothing; it aborts
/// unless this exact record is open to this exact reader right now.
entry fun seal_approve(id: vector<u8>, grant: &Grant, clock: &Clock, ctx: &TxContext) {
    let now = clock.timestamp_ms();
    assert!(id == grant.record, E_WRONG_RECORD);
    assert!(ctx.sender() == grant.auditor, E_NOT_THE_AUDITOR);
    assert!(!grant.cancelled, E_GRANT_CANCELLED);
    assert!(now < grant.expires_at_ms, E_GRANT_ENDED);
    assert!(now < grant.open_until_ms, E_NOT_OPEN);
}

// ─── Reading ───────────────────────────────────────────────────────────────

/// Abort unless `record` is an id under `policy`: its 32 bytes, then a random
/// part of 16 to 32 bytes.
public fun assert_record_of(policy: &AccessPolicy, record: &vector<u8>) {
    let n = record.length();
    assert!(n >= POLICY_ID_BYTES + MIN_RANDOM_BYTES && n <= MAX_RECORD_ID_BYTES, E_BAD_RECORD_ID);
    let prefix = policy.id.to_bytes();
    let mut i = 0;
    while (i < POLICY_ID_BYTES) {
        assert!(record[i] == prefix[i], E_BAD_RECORD_ID);
        i = i + 1;
    };
}

public fun record(grant: &Grant): vector<u8> { grant.record }
public fun auditor(grant: &Grant): address { grant.auditor }
public fun expires_at_ms(grant: &Grant): u64 { grant.expires_at_ms }
public fun open_until_ms(grant: &Grant): u64 { grant.open_until_ms }
public fun times_opened(grant: &Grant): u64 { grant.times_opened }
public fun is_cancelled(grant: &Grant): bool { grant.cancelled }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }

#[test_only]
public fun seal_approve_for_testing(id: vector<u8>, grant: &Grant, clock: &Clock, ctx: &TxContext) {
    seal_approve(id, grant, clock, ctx)
}
