/// Audit 21 Dec 2026, the smaller core notes: one PegState, a 30 bps ceiling
/// whatever the config allows, and an audit anchor that names its record.
#[test_only]
module splash_core::peg_and_anchor_tests;

use splash_core::audit_anchor;
use splash_core::business_account;
use splash_core::cap_registry::{Self, CapRegistry};
use splash_core::compliance_config::{Self, ComplianceConfig};
use splash_core::peg_monitor::{Self, PegState, PegTicket};
use splash_core::v2_harness as h;
use std::unit_test::assert_eq;
use sui::clock::{Self, Clock};
use sui::test_scenario::{Self as ts, Scenario};

const PUBLISHER: address = @0xA;

/// The publisher holds the one ticket and spends it on the one PegState; the
/// config is relaxed to 1% so the 30 bps ceiling is the peg monitor's own.
fun peg_at(s: &mut Scenario, usdc_ppm: u64) {
    s.next_tx(PUBLISHER);
    peg_monitor::init_for_testing(s.ctx());
    s.next_tx(PUBLISHER);
    {
        let ticket = s.take_from_sender<PegTicket>();
        let admin = business_account::admin_cap_for_testing(s.ctx());
        let mut config = s.take_shared<ComplianceConfig>();
        let staleness = compliance_config::max_staleness_ms(&config);
        let slippage = compliance_config::max_slippage_bps(&config);
        let depth = compliance_config::min_depth_base_units(&config);
        let floor = compliance_config::min_settlement_amount(&config);
        compliance_config::admin_set_parameters(&admin, &mut config, 10_000, staleness, slippage, depth, floor);
        let c = s.take_shared<Clock>();
        peg_monitor::init_peg_state(&admin, ticket, &c, s.ctx());
        business_account::destroy_admin_cap_for_testing(admin);
        ts::return_shared(c);
        ts::return_shared(config);
    };
    s.next_tx(PUBLISHER);
    let mut state = s.take_shared<PegState>();
    let registry = s.take_shared<CapRegistry>();
    let c = s.take_shared<Clock>();
    let anchor = business_account::anchor_cap_for_testing(s.ctx());
    peg_monitor::update_peg(&mut state, &anchor, &registry, usdc_ppm, 0, &c, s.ctx());
    business_account::destroy_anchor_cap(anchor);
    ts::return_shared(c);
    ts::return_shared(registry);
    ts::return_shared(state);
}

fun check_peg(s: &mut Scenario) {
    s.next_tx(PUBLISHER);
    let state = s.take_shared<PegState>();
    let config = s.take_shared<ComplianceConfig>();
    let c = s.take_shared<Clock>();
    peg_monitor::assert_pegged(&state, &config, &c);
    ts::return_shared(c);
    ts::return_shared(config);
    ts::return_shared(state);
}

#[test]
/// At exactly 30 bps the peg holds, and the publisher's ticket is spent.
fun thirty_bps_holds_and_the_ticket_is_spent() {
    let mut s = h::setup();
    peg_at(&mut s, 3_000);
    check_peg(&mut s);
    s.next_tx(PUBLISHER);
    assert!(!ts::has_most_recent_for_sender<PegTicket>(&s));
    s.next_tx(PUBLISHER);
    let config = s.take_shared<ComplianceConfig>();
    assert_eq!(peg_monitor::max_deviation_ppm(&config), 3_000);
    ts::return_shared(config);
    s.end();
}

#[test]
#[expected_failure(abort_code = 300, location = splash_core::peg_monitor)]
/// One ppm past 30 bps is broken, though the config allows 1%: the limit the
/// module documents is the one it enforces.
fun one_ppm_past_thirty_bps_is_broken_whatever_the_config_allows() {
    let mut s = h::setup();
    peg_at(&mut s, 3_001);
    check_peg(&mut s);
    s.end();
}

#[test]
#[expected_failure(abort_code = 502, location = splash_core::audit_anchor)]
/// An anchor names the record its hash stands for; an empty backing blob is
/// refused.
fun an_anchor_with_no_backing_blob_is_refused() {
    let mut s = ts::begin(PUBLISHER);
    let mut c = clock::create_for_testing(s.ctx());
    c.set_for_testing(1_000_000);
    let cap = business_account::anchor_cap_for_testing(s.ctx());
    let registry = cap_registry::new_for_testing(s.ctx());
    audit_anchor::anchor_audit_hash(
        &cap,
        &registry,
        b"audit-hash".to_string(),
        b"anchor-001".to_string(),
        b"".to_string(),
        @0x0,
        &c,
        s.ctx(),
    );
    abort 0
}
