#[test_only]
/// Test clocks for Sui 1.86.1 and later.
///
/// From 1.86.1 every test Clock follows one framework-wide time that only moves
/// forward and gains 1 ms on every `next_tx`. `sui::clock::increment_for_testing`
/// now adds to that shared time, not to the clock it is given, so an advance of
/// `n` overshoots by the transactions since the last change, and a clock cannot
/// be set earlier than the shared time. These helpers keep the meaning the tests
/// were written for.
module splash_upgrade_delay::test_clock;

use sui::clock::{Self, Clock};

/// Moves `c` forward by exactly `ms` from its own time.
#[allow(deprecated_usage)]
public fun advance_ms(c: &mut Clock, ms: u64) {
    let now = c.timestamp_ms();
    c.set_for_testing(now + ms);
}

/// A new clock at `ms`, or at the shared time if that is already later (a few
/// ms after `ms` when an earlier transaction of the same test used `ms`).
#[allow(deprecated_usage)]
public fun new_at(ms: u64, ctx: &mut TxContext): Clock {
    let mut c = clock::create_for_testing(ctx);
    if (c.timestamp_ms() < ms) c.set_for_testing(ms);
    c
}
