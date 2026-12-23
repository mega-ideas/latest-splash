# Commitments: what an event carries instead of the payment

`splash_core` publishes immutable. An event struct's fields freeze at publish,
and until WS5 six of them carried the payment in cleartext: who paid whom, how
much, in what currency, at what rate, against which beneficiary reference.
Every one of those events now carries a 32-byte commitment instead.

This document is the specification. `lib/evidence/commitment.ts` implements
it, `tests/event-privacy.test.mjs` reproduces the vectors at the bottom, and
`scripts/verify-commitment.mjs` checks a settlement against its events.

## The rule

```
commitment = blake2b256( DOMAIN_TAG || bcs(payload) || salt )
```

- `blake2b256` is BLAKE2b with a 32-byte digest and no key, the same function
  as `sui::hash::blake2b256`.
- `DOMAIN_TAG` is the ASCII bytes of the tag, with no length prefix. No tag is
  a prefix of another; the test asserts this over the tag table.
- `bcs(payload)` is the BCS encoding of the payload struct below, in exactly
  the field order listed. A `String` and a `vector<u8>` encode identically
  (ULEB128 length, then bytes).
- `salt` is 32 bytes from the operating system's CSPRNG, drawn once per
  payment. It is mandatory: amounts are small numbers and addresses are
  public, so without it a commitment over them is a lookup table.
- The result is always 32 bytes. Move asserts the length
  (`payment_intent::E_BAD_COMMITMENT` = 420, `receipt_v2::E_BAD_COMMITMENT` = 804)
  and otherwise treats the bytes as opaque.

Move never sees the payload or the salt. Both live only inside the Seal
bundle (`splash.settlement-evidence.v2`, field `settlement.commitment`), and
the salt is never logged or emitted anywhere. Whoever the Seal policy admits
to the bundle can recompute the commitment and check it against the chain;
nobody else learns anything from the 32 bytes.

## Domain tags

| Tag | Family | Carried by |
|---|---|---|
| `splash:payment:v1` | one payment intent | `IntentCreated`, `IntentConfirmed`, `IntentCanceled`, `SettlementAnchored`, and `splash_spend`'s `SpendApproved` |
| `splash:receipt:v1` | one minted receipt | `ReceiptIssued` |
| `splash:rail:v1` | the rail and partner reference of one payment (v2) | `IntentCreated`, `IntentConfirmed`, `IntentCanceled` (as `rail_commitment`) |
| `splash:beneficiary:v1` | one bank beneficiary, stable across payments (v2) | the intent's `beneficiary_ref`; `SpendPolicy` beneficiaries |
| `splash:payment-ref:v1` | the business's own id for one payment, stable across retries (v2) | the intent's `payment_ref`, from which its UID is derived |
| `splash:registration:v1` | which company an account belongs to (v2) | `BusinessAccount.ssm_number`, as `splash-registration:<hex>` |

The tag is per commitment family, not per event. Every lifecycle event of one
payment carries the same 32 bytes, for two reasons. An intent can be expired
by anyone after its window, and a stranger holds no salt, so the event can
only carry what the intent already stores. And a second hash over a value
that is already salted and unpredictable hides nothing more: the events of
one payment are linked by `intent_id` regardless. Master Prompt v3 asked for
a per-event tag; this is the deliberate deviation, and it is Sebastian's to
overrule. Deriving `blake2b256(EVENT_TAG || commitment)` on chain per event is
a small change if he prefers it.

## Payload: `splash:payment:v1`

BCS struct `PaymentCommitmentPayload`, fields in this order:

| # | Field | BCS type | Meaning |
|---|---|---|---|
| 1 | `sender` | `address` | the intent's maker: the address that opens it (v2: the business wallet, or the staff member a spending rule vouches for) |
| 2 | `recipient` | `address` | the on-chain recipient of the settlement coin |
| 3 | `beneficiary_ref` | `vector<u8>` | the verified counterparty reference, UTF-8; empty on the simple path |
| 4 | `amount` | `u64` | minor units of the settlement asset, as the intent stores it |
| 5 | `currency` | `String` | the settlement asset, e.g. `0x2::sui::SUI`; empty when the path carries none |
| 6 | `corridor` | `String` | the corridor tag, e.g. `MY-PH`; empty when the path carries none |
| 7 | `target_currency` | `String` | the payout currency, e.g. `PHP` |
| 8 | `fx_rate_usd_local` | `u64` | USD to local rate scaled by 1e6, as the intent stores it |

## Payload: `splash:receipt:v1`

BCS struct `ReceiptCommitmentPayload`, fields in this order:

| # | Field | BCS type |
|---|---|---|
| 1 | `receipt_id` | `String` |
| 2 | `sender` | `address` |
| 3 | `recipient` | `address` |
| 4 | `amount_usd` | `u64` |
| 5 | `target_currency` | `String` |
| 6 | `target_amount` | `u64` |
| 7 | `fx_rate_usd_local` | `u64` |
| 8 | `tx_digest` | `String` |

## Payload: `splash:rail:v1` (v2)

BCS struct `RailCommitmentPayload`, fields in this order. Salted with the
payment's own salt, like `splash:payment:v1`; the tag keeps the two apart.

| # | Field | BCS type | Meaning |
|---|---|---|---|
| 1 | `rail` | `String` | the rail, e.g. `pdax`, `durianpay`, `sui`, `cctp-v2` |
| 2 | `partner_reference` | `String` | the partner's quote or payout reference; empty when the rail has none |

## Payload: `splash:beneficiary:v1` (v2)

BCS struct `BeneficiaryCommitmentPayload`, fields in this order.

| # | Field | BCS type |
|---|---|---|
| 1 | `partner` | `String` |
| 2 | `country` | `String` |
| 3 | `bank_code` | `String` |
| 4 | `account_number` | `String` |
| 5 | `holder_name` | `String` |

**The salt is stable, not per payment.** It is a 32-byte secret drawn once per
beneficiary and kept in the recipient record. A business's `SpendPolicy`
verifies a beneficiary once, by these 32 bytes, bound to one partner deposit
address, and every later payout to it must produce the same bytes. The payout
adapter recomputes the commitment from the record it sends the partner and
refuses to send on a mismatch. The trade-off is that every intent paying the
same beneficiary carries the same `beneficiary_ref`, which links those intents
to each other publicly. It does not reveal the bank details.

## Payload: `splash:payment-ref:v1` (v2)

BCS struct `PaymentRefCommitmentPayload`, fields in this order.

| # | Field | BCS type |
|---|---|---|
| 1 | `business_account_id` | `address` |
| 2 | `payment_id` | `String` |

**The salt is stable, not per payment:** a 32-byte secret per business. A
retried or double-submitted create for the same invoice derives the same
`payment_ref`, and the chain refuses the second intent, because the intent's
UID is derived from it (`derived_object::claim` under the account).

## Payload: `splash:registration:v1` (v2)

BCS struct `RegistrationCommitmentPayload`, fields in this order.

| # | Field | BCS type |
|---|---|---|
| 1 | `org_id` | `String` |
| 2 | `registration_number` | `String` |
| 3 | `kyb_record` | `String` |

A `BusinessAccount` shows the business's wallet address to anyone. A
registration number beside it named the company behind every payment of that
wallet. The account now carries `splash-registration:` and these 32 bytes in
`ssm_number`, and `splash-ref:` with 16 random bytes in `kyb_cid`.

**The salt is per account.** Registration numbers are short and public
registers list them, so without the salt the hash could be looked up. The
salt, the number and the KYB record stay in `business_account_references`
(migration 0099). Accounts opened before this keep the number they were opened
with: no Move function changes either field.

What it does not hide: the wallet address, the amounts, and the fact that
several payments come from the same business. Someone who learns the company
another way can still link it to the wallet.

## What an event carries now

| Event | Fields |
|---|---|
| `IntentCreated` | `intent_id: ID`, `commitment`, `rail_commitment`, `settlement_asset: String`, `kind: u8`, `status: u8`, `expires_at_ms`, `timestamp_ms` |
| `IntentConfirmed` | the same first six, plus `path: u8` (1 business wallet, 2 spending rule) and `timestamp_ms`. There is no path 3: the legacy approval path is not in v2 core |
| `IntentCanceled` | the same first six, plus `timestamp_ms` |
| `SettlementAnchored` | `intent_id`, `commitment`, `status`, `timestamp_ms`, plus `content_hash` and `walrus_blob_id`: a ciphertext hash and a Walrus blob id, which bind the settlement to its evidence |
| `SpendApproved` (`splash_spend`) | `approval_id`, `policy_id`, `intent_id`, `approver`, `payer`, `commitment` |
| `ReceiptIssued` | `receipt_object`, `receipt_id`, `commitment`, `settled_at`, `tx_digest`, `business_account_id`, `minter` |

`status` is the intent's status constant: pending 0, confirmed 1, expired 2,
canceled 3. A canceled event's status is its reason.

**v2 additions, decided once because the schema freezes at publish.**
`settlement_asset` is the coin's type name, e.g. `…::usdc::USDC`. It is the
one deliberate exception to "no currency": the brief (§3.1) requires it, and
it is the coin type the base-layer transfer already shows. `kind` is the kind
the intent declares, in Amendment A1's numbering: 0 Splash business, 1
wallet, 2 exchange, 3 cross-chain, 4 bank payout. (Before A1 the numbers were
1 bank payout, 2 Splash business, 3 wallet, 4 cross-chain; none of those
packages is on the mainnet path.) The kind Splash's fee is charged as is
derived at settlement and is on `FeeCharged` and `RuleSpend` as
`derived_kind`. On a cross-chain
intent, CONFIRMED means burned for CCTP; the mint completes on the other
chain. None of the v2 fields of the intent events is an amount, an address or
the account.

Three more events lost a field for the same reason, found by the meta-test
rather than named in the prompt: `ApplicationReceived` no longer carries the
company registration number or the KYB pointer, `BusinessVerified` no longer
carries the risk score, and `DailyCapChanged` no longer carries the ceiling.
All three values stay on the object. `DailyCapChanged` has since been
replaced by `TierChanged`, which does carry the tier's three ceilings. They
are the fixed values `business_account::tier_limits(tier)` returns for that
tier, so they say nothing the tier number does not.

## Every event in `splash_core`, `splash_spend` and `splash_upgrade_delay`

All three packages' events freeze at publish: `splash_spend` and
`splash_upgrade_delay` publish immutable, and an additive upgrade of
`splash_core` cannot change an existing struct. The table lists every event
struct in their sources, and which of its fields are of type `address`. An
`ID` field names an object; some IDs link to an account through another event
(a `policy_id` links to `business_account_id` through `PolicyCreated`). The
addresses here are also visible in transaction inputs and object ownership,
so the events add little; they are listed so that a reviewer can check the
specification against the code.

`tests/event-privacy.test.mjs` refuses a field by exact name (`sender`,
`recipient`, `amount`, `cap_minor` and the rest of its list). It does not
match name classes, so `TierChanged`'s `*_cap_minor` fields and
`LimitIncreaseRequested.justification` pass it. `justification` is free
text an owner supplies, and it is published as given.

**`splash_core`**

| Module | Event | Address fields | Other fields |
|---|---|---|---|
| `address_registry` | `PartnerAddressAdded` | `partner_address` | none |
| `address_registry` | `PartnerAddressRemoved` | `partner_address` | none |
| `audit_anchor` | `AuditAnchored` | `anchor_object`, `anchorer`, `business_account_id` | `audit_hash`, `anchor_id`, `backing_blob`, `anchored_at` |
| `audit_anchor` | `VerificationChecked` | `anchor_object`, `checker` | `matched`, `timestamp_ms` |
| `audit_anchor` | `SettlementAnchored` | none | `intent_id`, `commitment`, `status`, `timestamp_ms`, `content_hash`, `walrus_blob_id` |
| `business_account` | `ApplicationReceived` | `business_account_id`, `owner` | none |
| `business_account` | `BusinessUnverified` | `business_account_id`, `owner` | none |
| `business_account` | `BusinessVerified` | `business_account_id`, `owner` | none |
| `business_account` | `AuthorityChanged` | `business_account_id`, `subject`, `by` | `change`, `authority_epoch` |
| `business_account` | `RecoveryRequested` | `business_account_id`, `new_owner`, `requested_by` | `effective_at_ms` |
| `business_account` | `RecoveryCancelled` | `business_account_id`, `cancelled_by` | none |
| `business_account` | `TierChanged` | `business_account_id`, `by` | `tier`, `per_transfer_cap_minor`, `daily_cap_minor`, `monthly_cap_minor` |
| `business_account` | `LimitIncreaseRequested` | `business_account_id`, `requested_by` | `current_tier`, `requested_tier`, `justification` (free text) |
| `business_account` | `AnchorCapRotated` | `retired_cap_id`, `new_cap_id`, `holder` | none |
| `business_account` | `AnchorCapDestroyed` | `anchor_cap_id` | none |
| `business_account` | `WalletNominated` | `business_account_id`, `wallet`, `by` | none |
| `business_account` | `WalletRegistered` | `business_account_id`, `wallet` | `threshold`, `signer_count`, `single_signer`, `authority_epoch` |
| `business_account` | `WalletRotationProposed` | `business_account_id`, `wallet`, `new_wallet` | `threshold`, `signer_count`, `single_signer` |
| `business_account` | `WalletRotated` | `business_account_id`, `old_wallet`, `new_wallet` | `authority_epoch` |
| `business_account` | `WalletRotationCancelled` | `business_account_id`, `cancelled_wallet` | none |
| `cap_registry` | `BreakGlassArmed` | `registry_id`, `holder`, `armed_by` | `kind`, `reason`, `expires_at_ms` |
| `cap_registry` | `BreakGlassCleared` | `registry_id`, `armed_by` | `kind`, `expired` |
| `cap_registry` | `CapabilityRevoked` | `registry_id`, `holder`, `revoked_by` | `kind`, `previous_generation`, `generation`, `reason` |
| `compliance_config` | `ComplianceConfigUpdated` | `config_id` | `max_deviation_ppm`, `max_staleness_ms`, `max_slippage_bps`, `min_depth_base_units`, `min_settlement_amount`, `allowed_deepbook_pools`, `paused` |
| `compliance_config` | `DeepbookPoolAllowed` | `config_id` | `pool_id` |
| `compliance_config` | `DeepbookPoolDisallowed` | `config_id` | `pool_id` |
| `compliance_config` | `RegistryAdditionProposed` | `config_id` | `registry`, `type_name`, `proposed_at_ms`, `eta_ms` |
| `compliance_config` | `RegistryAdditionActivated` | `config_id` | `registry`, `type_name` |
| `compliance_config` | `RegistryAdditionCancelled` | `config_id` | `registry`, `type_name` |
| `compliance_config` | `RegistryEntryRemoved` | `config_id` | `registry`, `type_name` |
| `fee_config` | `FeeCharged` | `fee_recipient` | `intent_id`, `business` (an `ID`), `derived_kind`, `fee` |
| `fee_config` | `FeeScheduleProposed` | none | `kind`, `tiers` (each `upper_minor`, `bps`), `min_minor`, `max_minor`, `eta` |
| `fee_config` | `FeeScheduleApplied` | none | `kind` |
| `fee_config` | `FeeScheduleProposalCancelled` | none | `kind`, `eta` |
| `fee_config` | `FeeRecipientProposed` | `recipient` | `eta` |
| `fee_config` | `FeeRecipientApplied` | `recipient` | none |
| `fee_config` | `FeeRecipientProposalCancelled` | none | `eta` |
| `fee_config` | `FeeDiscountSet` | none | `business` (an `ID`), `discount_bps` |
| `payment_intent` | `IntentCreated` | none | `intent_id`, `commitment`, `rail_commitment`, `settlement_asset`, `kind`, `status`, `expires_at_ms`, `timestamp_ms` |
| `payment_intent` | `IntentConfirmed` | none | `intent_id`, `commitment`, `rail_commitment`, `settlement_asset`, `kind`, `status`, `path`, `timestamp_ms` |
| `payment_intent` | `IntentCanceled` | none | `intent_id`, `commitment`, `rail_commitment`, `settlement_asset`, `kind`, `status`, `timestamp_ms` |
| `peg_monitor` | `PegUpdated` | `state_id` | `sequence`, `usdc_deviation_ppm`, `usdt_deviation_ppm`, `timestamp_ms` |
| `receipt_v2` | `ReceiptIssued` | `receipt_object`, `business_account_id`, `minter` | `receipt_id`, `commitment`, `settled_at`, `tx_digest` |
| `receipt_v2` | `ReceiptVerificationChecked` | `receipt_object`, `checker` | `matched`, `timestamp_ms` |

**`splash_spend`**

| Module | Event | Address fields | Other fields |
|---|---|---|---|
| `spend_policy` | `PolicyCreated` | `wallet` | `policy_id`, `business_account_id` (an `ID`), `wallet_epoch`, `owner_count` |
| `spend_policy` | `PolicyChanged` | none | `policy_id`, `change` (which kind of change; the entry is read off the object) |
| `splash_spend` | `SpendingRuleAccepted` | `funder`, `spender` | `policy_id` |
| `splash_spend` | `SpendApproved` | `approver`, `payer` | `approval_id`, `policy_id`, `intent_id`, `commitment` |
| `splash_spend` | `SpendApprovalConsumed` | `approver` | `approval_id`, `policy_id`, `intent_id` |
| `splash_spend` | `SpendApprovalDiscarded` | `approver` | `approval_id`, `policy_id`, `intent_id` |
| `splash_spend` | `RuleSpend` | `spender`, `recipient` | `policy_id`, `intent_id`, `allowance_id`, `approval_id` (optional), `derived_kind`, `fee` |

**`splash_upgrade_delay`**

| Module | Event | Address fields | Other fields |
|---|---|---|---|
| `upgrade_delay` | `UpgradeProposed` | none | `wrapper_id`, `package`, `digest`, `proposed_at_ms`, `eta_ms`, `policy` |
| `upgrade_delay` | `UpgradeCancelled` | none | `wrapper_id`, `package`, `digest` |
| `upgrade_delay` | `UpgradeAuthorized` | none | `wrapper_id`, `package`, `digest`, `policy` |
| `upgrade_delay` | `UpgradeCommitted` | none | `wrapper_id`, `package`, `latest_package`, `version` |
| `upgrade_delay` | `CapWrapped` | `owner` | `wrapper_id`, `package`, `policy` |
| `upgrade_delay` | `OwnerChangeProposed` | `new_owner` | `wrapper_id`, `eta_ms` |
| `upgrade_delay` | `OwnerChangeCancelled` | `new_owner` | `wrapper_id` |
| `upgrade_delay` | `OwnerChanged` | `new_owner` | `wrapper_id` |
| `upgrade_delay` | `MadeImmutable` | none | `wrapper_id`, `package` |

No event carries a payment's principal. Two carry Splash's fee on a payment,
for the reasons below. The governance alert monitor does not read these
events; it reads the wrapper's and the config's state
(`docs/v2/phase1-move-design.md` §7). The legacy approval events
(`PayoutApproved`, `PayoutApprovalConsumed`) and `LegacyDisabled` are gone
with the legacy path, and `PaidUnderPolicy` is replaced by `RuleSpend`.

## The fee events (Amendment A1 §2.9), and why a fee may be on one

`tests/event-privacy.test.mjs` forbids `fee` and `principal` on every event,
like `amount`: a fee is computed from the principal by a public schedule, so
a fee says roughly how much was paid, and a principal says it exactly. The
test allows exactly these exceptions, by file, event and field:

- **`FeeCharged.fee`.** The fee is Splash's revenue, Splash's own money, not a
  client's payment, and the Phase 2 revenue and reconciliation listeners read
  it from the event. The principal is not on it; it follows the commitment
  rule above. `FeeCharged` is emitted only when a fee leg is paid: never for a
  fee of 0, and never while `FeeConfig` has no fee recipient.
- **`FeeCharged.fee_recipient`, `FeeRecipientProposed.recipient`,
  `FeeRecipientApplied.recipient`.** Splash's own finance multisig, not a
  client's counterparty. The two `recipient` fields are allowed by name;
  `fee_recipient` is not on the forbidden list, and is listed here so a
  reviewer sees it. The recipient is announced 24 hours ahead, so owners can
  be alerted to a change (Phase 2), and the address has to be on the event
  for that.
- **`RuleSpend.recipient` and `RuleSpend.fee`.** `splash_spend`'s record of a
  payment under a spending rule. Phase 2's near-threshold alerts add up what
  one spender paid one recipient, and the fee reconciles with `FeeCharged`.
  The principal is still not on it. What the recipient adds is little: the
  base-layer transfer of the same payment already shows it.

The other fee events carry no client data. `FeeScheduleProposed` carries the
proposed schedule itself (public prices) and its `eta`;
`FeeScheduleApplied`, the two `…ProposalCancelled` events and
`FeeDiscountSet` carry a kind, an eta, or a business account's `ID` and its
discount. `derived_kind` on `FeeCharged` and `RuleSpend` is the kind the
chain charged, which with the fee bounds the principal to a band of the
schedule; that is the accepted cost of putting Splash's revenue on chain.
`PartnerAddressAdded` and `PartnerAddressRemoved` carry a payout partner's
deposit address, a Splash classification that is public by design, since
every payment to it is a bank payout.

## Where the salt lives

1. `lib/server/composed-payment.ts` draws the salt, builds the payload, computes
   the commitment, and opens the intent with the 32 bytes.
2. The salt and the payload go into the evidence bundle beside the commitment,
   the bundle is sealed, and the ciphertext hash is anchored.
3. Nothing between those two steps writes the salt anywhere else. The
   settlement layer (`lib/server/sui-settlement.ts`) does not have the word in
   it, and the test checks that.

## Verifying a settlement

```bash
node --experimental-strip-types scripts/verify-commitment.mjs --bundle decrypted-bundle.json --digest <tx digest> --rpc https://fullnode.testnet.sui.io:443
```

The script recomputes the commitment from the bundle's payload and salt,
checks it against the commitment the bundle claims, and then against every
lifecycle event in the transaction. It exits 0 only when every event
matches, and it never prints the salt. `--events <file>` takes the events as
a JSON array instead of fetching them.

## What this does not hide

The base-layer coin transfer still shows sender, recipient and amount. This
removes Splash's business metadata from the event stream, not the transfer.
Confidential transfers stay quarantined under the four-gate decision in
SECURITY.md. And the `PaymentIntent`, `ReceiptV2` and `SettleReceipt`
objects still store the same fields in cleartext; reducing what the objects
hold is a separate decision, recorded in SECURITY.md for Sebastian.

## Test vectors

`tests/event-privacy.test.mjs` recomputes every vector below from its
payload and salt and compares it to `commitmentHex`. The salts here are
fixed for reproducibility; a real salt never is.

```json
{
  "vectors": [
    {
      "name": "payment, every field set",
      "tag": "splash:payment:v1",
      "payload": {
        "sender": "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
        "recipient": "0xb0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0",
        "beneficiaryRef": "counterparty:vendor-001",
        "amount": "1000",
        "currency": "0x2::sui::SUI",
        "corridor": "MY-PH",
        "targetCurrency": "PHP",
        "fxRateUsdLocal": "56000000"
      },
      "saltHex": "1111111111111111111111111111111111111111111111111111111111111111",
      "payloadBcsHex": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b017636f756e74657270617274793a76656e646f722d303031e8030000000000000d3078323a3a7375693a3a535549054d592d504803504850007e560300000000",
      "commitmentHex": "d81dc78043e94a3f49bb8a082e300942409291e78aecbe8596e20b3df26beda4"
    },
    {
      "name": "payment, the simple path (no beneficiary reference, no corridor)",
      "tag": "splash:payment:v1",
      "payload": {
        "sender": "0x0101010101010101010101010101010101010101010101010101010101010101",
        "recipient": "0x0202020202020202020202020202020202020202020202020202020202020202",
        "beneficiaryRef": "",
        "amount": "20000000",
        "currency": "0x2::sui::SUI",
        "corridor": "",
        "targetCurrency": "PHP",
        "fxRateUsdLocal": "56420000"
      },
      "saltHex": "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
      "payloadBcsHex": "0101010101010101010101010101010101010101010101010101010101010101020202020202020202020202020202020202020202020202020202020202020200002d3101000000000d3078323a3a7375693a3a5355490003504850a0e65c0300000000",
      "commitmentHex": "8bd9f379605699b6bfdb15ea7d954e5fd228899c411f1d12eec2129ce1e03193"
    },
    {
      "name": "payment, same payload as the first under a different salt",
      "tag": "splash:payment:v1",
      "payload": {
        "sender": "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
        "recipient": "0xb0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0",
        "beneficiaryRef": "counterparty:vendor-001",
        "amount": "1000",
        "currency": "0x2::sui::SUI",
        "corridor": "MY-PH",
        "targetCurrency": "PHP",
        "fxRateUsdLocal": "56000000"
      },
      "saltHex": "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
      "commitmentHex": "ff3f6627c204a1ebd55182a9b7f5d38444313b7a4925850f3189a42cadd1c2ee"
    },
    {
      "name": "receipt",
      "tag": "splash:receipt:v1",
      "payload": {
        "receiptId": "rcpt-001",
        "sender": "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
        "recipient": "0xb0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0",
        "amountUsd": "1000",
        "targetCurrency": "PHP",
        "targetAmount": "56000",
        "fxRateUsdLocal": "56000000",
        "txDigest": "digest"
      },
      "saltHex": "1111111111111111111111111111111111111111111111111111111111111111",
      "commitmentHex": "89ad271d1ed8ffd5a4f2dab6a773fae8f1375a389198d968c896d204b76a36aa"
    },
    {
      "name": "rail, a PDAX payout quote",
      "tag": "splash:rail:v1",
      "payload": {
        "rail": "pdax",
        "partnerReference": "q_7f3a9c21"
      },
      "saltHex": "1111111111111111111111111111111111111111111111111111111111111111",
      "payloadBcsHex": "04706461780a715f3766336139633231",
      "commitmentHex": "f3e7523f8fc94bf0a22ce8883ee21788564650fb7e26cc55d3fb884d6797bfc5"
    },
    {
      "name": "rail, a wallet transfer with no partner",
      "tag": "splash:rail:v1",
      "payload": {
        "rail": "sui",
        "partnerReference": ""
      },
      "saltHex": "2222222222222222222222222222222222222222222222222222222222222222",
      "payloadBcsHex": "0373756900",
      "commitmentHex": "3709f92f65543b773b1e8f35b96f34aa37a1ef0c27dc7baba25006e8aaefd9b0"
    },
    {
      "name": "beneficiary, a PH bank account through PDAX",
      "tag": "splash:beneficiary:v1",
      "payload": {
        "partner": "pdax",
        "country": "PH",
        "bankCode": "BDO",
        "accountNumber": "001234567890",
        "holderName": "Dela Cruz Trading Corp"
      },
      "saltHex": "3333333333333333333333333333333333333333333333333333333333333333",
      "payloadBcsHex": "04706461780250480342444f0c3030313233343536373839301644656c61204372757a2054726164696e6720436f7270",
      "commitmentHex": "e2b32a92811814f808083a8351c58bc34505f9bf0b92e7604500b3bfd6606267"
    },
    {
      "name": "payment reference, invoice INV-2026-0042",
      "tag": "splash:payment-ref:v1",
      "payload": {
        "businessAccountId": "0xc0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
        "paymentId": "INV-2026-0042"
      },
      "saltHex": "4444444444444444444444444444444444444444444444444444444444444444",
      "payloadBcsHex": "c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c00d494e562d323032362d30303432",
      "commitmentHex": "b8b07fa817a8783c7369e49db3590463bf0dc2d6177f9dfedcbc5a82ec2ae66a"
    },
    {
      "name": "registration, a company with an approved case",
      "tag": "splash:registration:v1",
      "payload": {
        "orgId": "org-example-com",
        "registrationNumber": "202301234567",
        "kybRecord": "kyb-case:case-0001"
      },
      "saltHex": "5555555555555555555555555555555555555555555555555555555555555555",
      "payloadBcsHex": "0f6f72672d6578616d706c652d636f6d0c323032333031323334353637126b79622d636173653a636173652d30303031",
      "commitmentHex": "000b9e8b2c9dcaf8b022e11e4226c0c9bf1cbc1c50bbe649f41885cd5b9fb94a"
    }
  ]
}
```
