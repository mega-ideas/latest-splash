# The stablecoin lane and step-up approvals

Splash sends **USDC on Sui mainnet** to wallet recipients a business has saved.
It is the one lane open to a business that has not finished verification. This
document covers how it works, what must be configured, and what is still open.

## The rules (lib/payments/stablecoin-lane.ts)

| | Unverified business (REGISTERED → KYB_ADMIN_APPROVED) | Verified business (ACTIVE) |
|---|---|---|
| USDC on Sui to a saved wallet | up to **5,000 USDC in any 30 days** | 20,000 per transfer, 500,000 in any 30 days (Tier 3 defaults, mirrored from `business_account.move`) |
| x402 payments | count toward the same allowance | same |
| USD in, local-currency payouts, USD→local conversion | locked | open (sandbox partners in dev) |
| Treasury | locked | open (custody-gated in Phase 0) |

Suspended and rejected businesses get nothing, not even the unverified allowance.

- **Mainnet only.** There is no stablecoin sandbox; the sandbox covers USD in and local-currency out.
- **Asset:** Circle native USDC on Sui (`0xdba3…::usdc::USDC`). There is no native USDT on Sui, only bridge-wrapped versions, so USDT isn't settled.
- **Fee: free today** (decision of 2026-09-26, `lib/payments/stablecoin-lane.ts`; Amendment A1 for what applies once switched on).
  - **To a Splash user's wallet** (the Sui address of any Splash user's passkey): free, always.
  - **To a wallet outside Splash:** Splash's **wallet fee**, the WALLET kind of the fee schedule (`docs/v2/fees.md`): the schedule's rate rounded down, raised to its minimum, lowered to its maximum and last to the 1% ceiling, which beats the minimum. With the price list Splash switches on that is 0.25 USDC at any size, for the proof (`docs/v2/fees.md`). It is built but **off** until `STABLECOIN_ANCHOR_FEE=on`, so today these transfers are free too and the screens say so. Even when on, nothing is charged while the mainnet `FeeConfig` has no fee recipient (fees are off until governance applies one).
  - When the fee is on, it is charged **on top**. The recipient receives exactly what was entered, and the fee goes, in the same transaction, to the mainnet `FeeConfig`'s fee recipient, the Splash finance multisig (`lib/server/stablecoin-fee.ts`). The schedule and the recipient are read from `FeeConfig` (`SPLASH_FEE_CONFIG_ID`), never from a single address in the environment. If the fee is on and `FeeConfig` cannot be read, transfers out of Splash stay closed.
  - Open for Sky: "free" on this desk and A1's wallet fee are two different answers for a transfer out of Splash. The code keeps the desk free until `STABLECOIN_ANCHOR_FEE=on`.
  - **x402:** no Splash fee.
  - **Network gas: none** on a wallet transfer. See *Gas* below.
- **Local-currency payouts** (outside this lane): Splash's bank-payout fee from the same schedule, computed on chain from the amount and charged on top: at launch 0.05–0.30%, lower for larger payments (`lib/fees/`, `docs/v2/fees.md`). The payout partner's own fee is its own line, from its quote. There is no flat rate, fixed fee or funding discount any more.
- **Minimum:** 1 USDC per transfer. x402 payments are exempt.
- **The window rolls:** each transfer counts for 30 days from when it was quoted, so the calendar-month reset trick does not work.

## Recipients

A wallet recipient must be saved first. Splash, and Zeke, only send to saved recipients.

- Saved wallets are **Slush** or **MetaMask with the Sui Snap**. Phantom ended Sui support on 24 September 2026.
- An Ethereum address is refused rather than padded. A padded address is a valid-looking Sui address nobody holds.
- Addresses are screened against Chainalysis's sanctions API when saved:
  - A listed address is refused outright.
  - Without an API key, a wallet can reach a send only if an admin attests to it when saving (recorded with who and when).
- The database enforces the address shape as well as the route (`suppliers_wallet_shape_check`).

## Sending (lib/server/stablecoin-send.ts)

1. **Quote:** validate the recipient, screening and allowance; work out whether the recipient is a Splash user (always free) and, if the wallet fee is on, the fee and its recipient (`FeeConfig`'s); then **reserve** the principal under an org row lock, so two quotes can't jointly breach the cap. The reservation lasts 15 minutes. Splash then builds the exact transaction from the sender's own USDC, gasless where Sui takes it (*Gas*, below), and the quote says how its gas is paid.
2. **Approve:** in the workspace's approval style (next section).
3. **Sign:** with the **Splash wallet** (the Sui address of the admin's own passkey) or with Slush / MetaMask (Sui Snap). Wallets sign; they never broadcast.
4. **Submit:** Splash dry-runs the signed bytes and checks the balance changes:
   - the recipient's USDC goes up by exactly the principal;
   - when there is a fee, the fee address's goes up by exactly the fee;
   - the sender's goes down by exactly the sum;
   - nobody else's USDC moves.

   Only then does it execute, and it checks the same things on the executed transaction.
5. **Record:** a match is recorded as CONFIRMED with a sha256 audit hash, and the table refuses CONFIRMED without one.
   - A mismatch is recorded as MISMATCH, with the digest.
   - A failure releases the allowance.
   - Each quote is bound to the first signed transaction that leaves Splash. A retry resends that same transaction (one digest, on chain at most once), and a differently-signed second one is refused while the first may still land.

**Audit anchor:** records are kept now with `anchor_status = PENDING_MAINNET_PUBLISH`. They get anchored once Splash's contracts are published on mainnet (not done; that's Sebastian's ceremony).

## Gas (decided 2026-09-26)

A wallet transfer carries **no network fee**, and nobody pays one for it: not the sender, not Splash. Sui runs a transfer of an allowlisted stablecoin without gas when the transaction does nothing but move that coin (docs.sui.io, *Gasless Stablecoin Transfers*). Native USDC has been on that list since mainnet release `v1.72.2` (2026-05-20). So the sending wallet needs **no SUI**, and there is **no sponsor wallet and no key** on the server.

This replaced the plan for a Splash-run sponsor wallet (chosen over Enoki's $120/month plan). That plan was made on the premise that every transfer costs gas, which stopped being true for USDC.

**How it works** (`lib/server/stablecoin-chain.ts`, `buildTransferBytes`):
- Each leg is `0x2::balance::send_funds<USDC>`, with the funds from `tx.balance()`.
- Gas price 0, budget 0, no gas coins, and a `ValidDuring` window (this epoch and the next) with a nonce, all set by Splash rather than left to the node.
- Building dry-runs it, so a transfer Sui would not take gasless fails before anyone signs.
- A wallet holding coin objects has them merged, and its change goes to its **address balance**. The recipient's USDC also lands in its address balance.

**Where the money lands.** An address balance is part of the wallet's USDC alongside its coin objects: Sui's balance queries (gRPC `balance`, GraphQL `totalBalance`), Suiscan and suisnap.com all count it. So does Splash (balance and activity read `balanceChanges`, never coin objects).
- Sui warns that a wallet with no address-balance support "cannot see or access the funds" (they are not lost).
- Slush's own store listing (2026-09-24) says its stablecoin sends are free and need no SUI, so Slush itself sends this way.
- The MetaMask window shows no Sui balances at all; suisnap.com does, including address balances.
- No exchange has published support; Fireblocks, a custodian, is the only named supporter. Recipients here are Slush or Sui Snap wallets, not exchange deposit addresses.

**When the wallet pays gas instead** (a coin transfer; the quote and the screen say so before anything is signed):
- **x402**, always: the seller's facilitator broadcasts it, and the x402 Sui scheme is written against a coin transfer.
- **Send it as a coin**, the sender's choice on Send USDC, for a recipient whose wallet does not show address balances.
- **A wallet that would not sign the gasless version.** Send USDC then offers *Pay the network fee in SUI*: a new quote that releases the first (never one already sent) and is approved again.
- **Sui would not take it gasless.** The quote falls back automatically. One case to know: a gasless transfer must leave the wallet with no USDC or with at least 0.01 (checked on mainnet). With no SUI to fall back on, the sender is told to change the amount by a cent or send everything. A node that is only busy (`Too Many Requests`) is not a refusal: the quote asks to try again rather than switching to paid gas.
- **`STABLECOIN_GASLESS=off`**, the switch for a protocol change, without a deploy.

**Limits.**
- Sui's minimum is 0.01 USDC per leg, far under Splash's 1 USDC minimum. No fee leg is smaller either: on a 1 USDC transfer the launch wallet fee is 0.01 USDC, because the 1% ceiling beats the 0.25 USDC minimum.
- The whole network takes about 300 gasless transactions a second. Over that, or under congestion, a gasless transfer is refused uncharged and retried, and paid transactions go first. Send USDC's *Send again* resends the same signed transaction.
- A failed gasless transfer costs nothing; the failure message reads the gas charged from the chain.
- The wallet can change between quote and send (say, other USDC arrives or leaves and the change would now be dust). The check before sending then refuses the signed transaction: nothing is sent, the approval goes back, and the message says why. A node that does not answer is reported as busy, also with the approval handed back.
- *Change amount or recipient* releases the old quote's allowance with the next quote, provided the old one was never signed and sent.

## Rehearse before the first real transfer (`npm run rehearse:usdc`)

`scripts/rehearse-usdc-send.mjs` runs the lane's real code against Sui **mainnet** and moves nothing:

1. `buildTransferBytes` builds the transaction Send USDC would hand a wallet.
2. `simulateTransfer` dry-runs it, which needs no signature.
3. `verifyStablecoinTransfer` checks the result: the recipient gets exactly the amount, the fee leg exactly the fee, the sender pays exactly both, and nobody else's USDC moves.

It also checks:

- that a quote one micro-USDC different is refused;
- that an empty wallet is told in plain words;
- with `--sender`, that your balances did not change.

Usage:

- `npm run rehearse:usdc` rehearses from a public USDC holder it finds.
- `npm run rehearse:usdc -- --sender 0x… --amount 25` rehearses from your own wallet, e.g. the main admin's passkey address.
- It rehearses, in order: the transfer as Send USDC quotes it today (gasless: gas price 0, no gas coins, and the sender's SUI does not move); the wallet fee leg (the WALLET schedule's fee); the sender-pays fallback (skipped for a wallet under 0.01 SUI, which only the fallback needs); and what an empty wallet is told.
- The recipient leg goes to a placeholder address. The fee leg goes to the mainnet `FeeConfig`'s fee recipient when it can be read (`SPLASH_FEE_CONFIG_ID` in `.env.local`), so the rehearsal proves the real recipient can be paid before the fee is switched on; otherwise to a placeholder. Nothing is sent.

First run, 2026-09-25: 8/8 on mainnet. It found that a dry run carries its digest only under `effects.transactionDigest`, and the chain reader now reads it from there. With gasless, 2026-09-26: 23/23.

## The Splash wallet as a wallet (lib/server/wallet-activity.ts)

- **Wallet activity** on Send USDC shows USDC moving in *and* out of the wallet on screen: the Splash wallet, or a connected Slush or MetaMask wallet.
  - It reads the chain through Sui GraphQL (mainnet): the transactions that touched the address, keeping the ones that changed its USDC. So deposits from Slush, an exchange or another chain show up, which Splash's own records cannot know about.
  - Each movement is named from Splash's records: "Sent with Splash to …", an x402 payment, or "Received from …" when the sender is a saved recipient.
  - An outgoing movement from the **Splash wallet** with no Splash record is flagged, because only Splash can sign for a passkey wallet. From a connected wallet it is just "Sent".
  - If the indexer doesn't answer, the panel says so. It never shows an empty wallet instead.
- **All records (CSV)** (`/api/stablecoin/export`) exports every USDC transfer the workspace quoted, including failed and expired ones. Each row has:
  - amount, fee and total, exact to six decimals;
  - who asked for the transfer, and who approved it and how (the approval actually spent);
  - the Sui transaction, and the audit hash.

  Text cells that could start a spreadsheet formula are neutralised.

## Getting paid in USDC (lib/server/usdc-invoice-payments.ts)

An invoice's pay link offers **Or pay in USDC on Sui**, straight to the issuer's own Splash wallet:

- **Where the money goes.** The receiving address is the Splash wallet of the issuer's main admin (their passkey's address, the same person who approves payments). Splash never holds the money, so this fits Phase 0: nothing is collected on anyone's behalf. If the main admin has no passkey yet, the option is not shown.
- **How a payment is matched.** A Sui transfer carries no memo, so the payer is asked for an exact amount: the invoice amount plus 1–997 millionths of a dollar, fixed per invoice (1,250.00 becomes something like 1,250.000417). **I've sent it — check** reads the issuer's wallet from chain and looks for money in of exactly that amount, which succeeded and did not arrive before the invoice existed.
- **Recorded once.** The matching transaction is stored on the invoice (migration 0024) with one conditional update, and a unique index means one transaction can pay only one invoice. The invoice becomes *paid*, and the issuer's list links to the transfer on Suiscan.
- A different amount is not matched automatically. The issuer reconciles it by hand, as with a bank transfer. The check is public, like the pay link, and limited per network.
- **The issuer doesn't have to wait for the payer.** **Check USDC payments** on the Invoices page matches every open invoice against one read of the wallet and records what it finds. Each transfer goes to at most one invoice, oldest invoice first, through the same conditional update. Invoices already marked paid by a bank report are left alone.
- **Wallet activity names them.** A deposit that paid an invoice shows as "Invoice …123456 paid by Cebu Traders".

## Zeke prepares, you send (lib/agent/usdc-handoff.ts)

Ask Zeke "send 500 USDC to Manila Parts" (or "pay Manila Parts 500 in USDC", "send USDC 500 to Manila Parts", "can you send 75 USDC to Acme?") and it prepares the transfer without sending it:

- Those phrasings are answered in fixed words, before any model runs, the same way the lane refusal does. Other wordings reach the model, which has one way to do it: the READ tool `prepareUsdcTransfer`. That tool runs the same preparation below, and only its Send USDC link becomes a card.
- Every Zeke tool acts for the signed-in workspace. The tool loop replaces whatever `orgId` the model wrote with the session's, and refuses an org-scoped tool when there is no session org (`scopeToolInputToOrg`).
- The recipient must be a **saved wallet recipient** that can be paid (screened or vouched for). A bank recipient, an unknown name or an ambiguous one gets an explanation instead.
- It checks the lane, the 1 USDC minimum, the per-transfer limit and the 30-day allowance with the lane's own functions, and prices the transfer the same way Send USDC does. The fee is free, or Splash's wallet fee when it is on and the recipient is outside Splash, which also needs `FeeConfig`'s fee recipient. The card shows the amount, the fee, what leaves the wallet, and the allowance left afterwards.
- **Review in Send USDC** opens the send screen with the recipient and amount filled in. The link carries only the saved recipient's id and an amount re-printed from integer minor units; nothing typed in the chat reaches it. Send USDC ignores anything that is not a saved wallet recipient of this workspace.
- Zeke never quotes (a quote reserves allowance), approves or signs. The person continues from the send screen: quote, approval (WhatsApp code + passkey, or a click), and a signature from their own wallet.

## x402 (lib/server/x402-pay.ts)

The Send USDC page also pays APIs that answer `402 Payment Required` over x402
v2, in native USDC on `sui:mainnet`. The flow is the same shape as a wallet
transfer, but the **seller's facilitator** broadcasts the payment, not Splash.

- **Probe:** Splash fetches the URL itself, behind a request-forgery guard
  (lib/server/safe-fetch.ts):
  - https only;
  - no private, loopback or link-local addresses;
  - no redirects;
  - timeouts and a size cap.

  A pasted price is never trusted.
- **Quote:** the seller's payee is screened; unscreened sellers need an admin
  attestation. The amount is reserved (kind X402, no Splash fee) against the
  shared allowance.
- **Pay:**
  1. Approve, sign, and dry-run the signed bytes.
  2. Splash re-reads the price; a changed price is refused.
  3. The quote is bound to the signed digest.
  4. `PAYMENT-SIGNATURE` goes only to the URL the price came from.
  5. The digest is confirmed on chain, and the seller's content is shown.
- **Demo seller:** `/api/x402/demo/corridor-fees` sells Splash's fee
  schedule as published (per kind: its tiers, minimum and maximum, and the
  pricing line) for 0.01 USDC to `X402_DEMO_PAY_TO`. It is off when that's
  unset.

## Funding a Splash wallet (lib/payments/cctp.ts)

The simplest route is also the recommended one: send **native USDC on Sui**
to the Splash wallet address. The planner (Send USDC → "Fund this wallet
from another chain") plans the rest over **CCTP V2**. It moves nothing.
Facts from Circle's developer docs, read 24 Oct 2026:
[Supported blockchains and domains](https://developers.circle.com/cctp/concepts/supported-chains-and-domains),
[Finality and block confirmations](https://developers.circle.com/cctp/concepts/finality-and-block-confirmations)
and [CCTP fees](https://developers.circle.com/cctp/concepts/fees).
The Sui package and state IDs are in `docs/mainnet-checks-2026-10.md`, section 5.

- **Sui is on CCTP V2, domain 8.** The legacy CCTP is not used anywhere in Splash (decision D13; Circle shuts it down 31 Oct → 1 Dec 2026). Circle's site still carries one line saying Sui needs the legacy version; the Sui packages page and the chain say V2.
- **29 USDC chains besides Sui are listed, and the planner plans 28.** Circle lists 31 CCTP V2 chains, all of them destinations. BNB Smart Chain carries USYC, not USDC, so it is left out. Sei is listed but not planned: its TokenMessengerV2 carries Circle's standard-transfer fee switch, so a burn reverts unless `maxFee` covers `getMinFeeAmount`, a minimum set on chain that the offline planner cannot read (`planFunding` returns the route as unavailable, with alternatives). The rest, Aptos included, can fund a Splash wallet. Noble is on the legacy version only and is not listed.
- **CCTP carries USDC only.** USDT is swapped to USDC on the source chain first, with a slippage floor. There is no native USDT on Sui.
- **Standard transfer** is the default. Circle attests after hard finality on the source chain: about 15–19 minutes from Ethereum and most of its rollups, 6–32 hours from Linea, 2–4 hours from Starknet, seconds from Sui, Aptos, Solana and most other chains. Circle's fee table lists **0 bps** for a standard transfer from every chain except Stellar, which it does not list. Sei is the exception in practice: its TokenMessengerV2 enforces an on-chain minimum standard fee, so no burn from Sei is planned. Fees can change, so the burn sets `maxFee` 0: a fee above it makes the burn revert, and nothing is burned.
- **Fast transfer** is offered from 15 chains (Ethereum, Arbitrum, Base, Solana and others), at **1–13 bps** by source, taken from the amount at mint, in seconds. Into Sui it appears available, because every chain is a destination; **confirm with Circle before relying on it.** The planner's fast fees are for planning only: fetch the live fee from Circle before a burn. Circle does not offer fast transfer where standard is already fast, Sui included.
- **Gas:** each side's gas is paid by the person, in that chain's native token. Claiming the mint on Sui needs SUI.

**Cross-chain recipients** (D5(c)) run the other way: burn USDC on Sui, mint it on the recipient's chain. `planCrossChainPayout` plans it, standard only (about 0.5 seconds from Sui, 0 bps listed). The 32-byte `mint_recipient` is:

- **EVM chains:** the 20-byte address left-padded with zeros. A mixed-case address must pass its checksum.
- **Solana:** the recipient's **USDC token account** (associated token account), never the wallet address. It must exist when the mint is submitted. The caller derives it and confirms it, because Splash cannot tell the two apart offline.
- **Aptos:** the 64-hex account address.
- **Starknet and Stellar:** not planned. Circle does not state Starknet's recipient encoding, and Stellar needs Circle's forwarder contract and hook data, where a wrong value strands the funds.

**Into Sui (19 Dec 2026): built for USDC from Ethereum, Arbitrum, Base, OP Mainnet, Polygon PoS and Avalanche.** `lib/funding/cctp-evm-burn.ts` builds the two transactions the business signs on the source chain (`approve`, then `depositForBurn`; the calldata reproduces a real Base burn byte for byte), `lib/funding/cctp-inbound.ts` reads Circle's attested message, and `lib/funding/cctp-sui-mint.ts` builds the Sui transaction that mints it (four calls, the same as real mainnet mints; mainnet only). `lib/server/funding-cctp.ts` and `/api/wallet/funding/intents/[id]/cctp` follow one top-up from burn to mint. The business's wallet signs the burn. The mint, which anyone may send and which pays only the wallet written in the burn, is sent by Splash with sponsored gas (`lib/server/funding-cctp-relay.ts`, `/cctp/mint`): its signer refuses anything that is not exactly Circle's four mint calls, and dry-runs first. The arrival is still read from Sui by the deposit route, which names the burner as the origin.

Not built: a CCTP burn from Solana or any other non-EVM chain, and CCTP out of Sui. For those the planner gives the exact parameters: domains, the 32-byte `mintRecipient`, `destinationCaller`, `maxFee` and `minFinalityThreshold`.

**Other coins by NEAR Intents (19 Dec 2026): USDT on Tron, USDC and USDT on Solana, delivered as USDC on Sui.** Solana USDC goes this way, not by a Solana CCTP burn (decided 19 Dec 2026). `lib/funding/near-intents.ts` is the wire format of the route's 1Click API, `lib/funding/near-intents-signature.ts` checks the route's Ed25519 signature on every quote, and `lib/server/funding-near.ts` with `/api/wallet/funding/intents/[id]/near` follows one top-up: a dry quote for the price, the top-up with its declaration, then one deposit address on the origin chain, shown only if the route signed it, it delivers to the business's own Sui wallet, and it promises no less than was accepted. Refunds go back to the wallet the business named on the origin chain. Off unless `FUNDING_NEAR_INTENTS_ENABLED=true`; production also needs `NEAR_INTENTS_API_KEY`; addresses are made on mainnet only. What the route delivers is recorded as a `swap` deposit, and whose money it was is read from the origin chain, not taken from the route (`lib/server/funding-near-origin.ts`): the route names the transaction that paid the deposit address, and Splash reads it from a Tron node's solidity endpoint (`lib/funding/tron.ts`) or a Solana node at commitment `finalized` (`lib/funding/solana-origin.ts`), requires it to be final, successful and a payment of the origin token to this top-up's own address, and takes the one wallet that paid. That wallet is screened and the deposit is decided as that wallet's: it **clears only when the business has proven the wallet is its own** (Funding sources; EVM and Tron wallets are proven by signature, ERC-191 and TIP-191, in `lib/funding/wallet-proof-secp.ts`) and screening passes. Any other payer (an exchange, an unproven wallet, two payers, a transaction not final yet, a node that does not answer) leaves it held, and it is looked at again on the next status read or when the wallet is proven. Settings: `TRON_API_URL`, `TRONGRID_API_KEY`, `SOLANA_RPC_URL`, each optional. Not verified: that the screening provider covers Tron addresses, and a TronLink signature from a real wallet. The permanent-address flow is the receiving account, below.

**Base by NEAR Intents (26 Dec 2026, off unless `FUNDING_NEAR_BASE_ENABLED=true` and `FUNDING_NEAR_INTENTS_ENABLED=true`): USDC, ETH and WETH on Base.** A lane of its own, like BNB Chain and Ethereum: the server confirms its three asset ids, decimals and contracts against the route's live token list before it is offered, and the payer is read from a Base node (`BASE_RPC_URL`, default Base's public node; it must answer chain id 8453) at or below its `finalized` block and `BASE_CONFIRMATIONS` (20) blocks deep. Base's finalized block was 16 to 22 minutes behind the newest on 26 Dec 2026, so what arrives is held about that long. USDC on Base by Circle's CCTP stays a separate lane with its own switch.

**IDRX on Base (26 Dec 2026, off unless `FUNDING_IDRX_ENABLED=true`, and only while the Base lane is open).** NEAR Intents does not take IDRX, and a swap across chains would make a router the payer, so the deposit could not be tied to the business. So it is two steps. First the business's own wallet on Base changes IDRX to USDC on Base through Li.Fi, and the USDC lands in that same wallet; then it is an ordinary USDC top-up from Base. `lib/funding/idrx-swap.ts` builds the request and refuses any answer that is not exactly that swap: the chain, both tokens, both addresses, the amount, Li.Fi's own contract as spender and target, no ETH attached, slippage of at most 1%, at most 1.5% of the value lost, and the recipient and the least amount read out of the transaction itself. `lib/server/funding-idrx.ts` with `/api/wallet/funding/idrx` prices it, only for a wallet the business has proven is its own. `lib/funding/idrx-wallet.ts` is the wallet's own steps (the proven wallet, on Base, with enough IDRX and ETH; a price that lapsed is asked again, and a lower one is shown first). The allowance is for the exact amount. Splash never holds the money, signs nothing and attaches no fee; Li.Fi's own fee (0.25%) is inside its price. `LIFI_API_KEY` is optional and stays on the server.

**MYRC on Arbitrum (27 Dec 2026, off unless `FUNDING_MYRC_ENABLED=true`, and only while NEAR Intents is on).** MYRC is the ringgit stablecoin by BLOX, one MYRC to a ringgit. It comes in the same two steps as IDRX, on the same code: the business's own wallet on Arbitrum changes it to USDC there through Li.Fi, then it is an ordinary USDC top-up from Arbitrum. That top-up has no switch of its own; `FUNDING_NEAR_INTENTS_ENABLED` opens it. The shared parts are `lib/funding/coin-swap.ts` (the rules and the reader), `lib/funding/coin-wallet.ts` (the wallet's steps) and `lib/server/funding-coin-swap.ts` (the price); a coin is a record, in `idrx-swap.ts` or `myrc-swap.ts`. Li.Fi prices MYRC from its one real pool, which is thin and stood about 1.5% under a ringgit on that day, so Li.Fi's figures alone hide most of the loss. The loss shown and checked for MYRC is therefore against Bank Negara Malaysia's selling rate for the dollar (`lib/server/bank-negara-rate.ts`: `api.bnm.gov.my`, public, no key, kept an hour, refused when it is more than 7 days old), and a change that loses more than 2.5% is refused. Li.Fi's own figures are still a second check, at the same 2.5%. It was 1% until 29 Dec 2026, when Li.Fi's price for a MYRC had moved nearer to the ringgit and that 1% refused every size, while the real loss was 1.98%. While Bank Negara's rate cannot be read there is no price. On 27 Dec 2026 a change of 1,000 MYRC lost 1.84%, 20,000 lost 2.11%, and 50,000 was refused.

**The receiving account (19 Dec 2026, off unless `FUNDING_RECEIVING_ACCOUNT_ENABLED=true`, mainnet only).** The business's own account at NEAR Intents with permanent Tron and Solana addresses. `lib/funding/intents-account.ts` holds the passkey rules (account id from the P-256 key, the versioned nonce, the empty-intents ownership message, the WebAuthn check, low-s); `lib/funding/receiving-account.ts` the wire format (reusable addresses, the move quote paid from the account, the one-transfer check on the move the route writes); `lib/server/funding-receiving.ts` the flow. An owner opens it with their Splash passkey: Splash checks the signature, then the route; only then are the addresses stored (`receiving_accounts`, migration 0089). No session, refresh token or private key is stored. To move money in, the business names the transaction(s) that paid its permanent address; Splash reads them from the chain, prices the move at no more than they paid and the account holds, and shows the passkey the route-written move only if it is exactly one transfer of that coin and amount to the account in the route's signed quote. Each paying transaction is moved once. What arrives in the Sui wallet goes through the same sender check (held until the paying wallet is proven). Money in the account is outside the approval rules: any one passkey on it moves it alone (NEAR Intents has no "two of three").

**Owners' passkeys on the receiving account (19 Dec 2026, Sky: options 1 and 4).** `lib/server/funding-receiving-keys.ts`, table `receiving_account_keys` (migration 0090). Every owner adds their own passkey: they ask, and an owner whose passkey is already on the account approves with it. An owner who loses theirs signs in, revokes it, sets up a new one and asks again; another owner adds the new one and removes the lost one. The account and its money do not change. A key whose holder is no longer an owner, has left, or has replaced that passkey is shown as one to remove, and Splash no longer lets them sign; until it is removed it can still move the money outside Splash. The contract lets the last key be removed (simulated: accepted), which would lock the money for good, so Splash never writes the removal of the last key an owner can use. A change counts as done only when the contract's `has_public_key` shows it. Key changes are sent to `intents.near` / `execute_intents` in a NEAR transaction paid by Splash's gas account (`lib/server/near-relay.ts`, `lib/funding/near-tx.ts`; `NEAR_RELAYER_ACCOUNT_ID`, `NEAR_RELAYER_PRIVATE_KEY`), because 1Click's submit takes swaps only and the message bus takes solver-quoted swaps only. One key change at a time per account (`receiving_accounts.key_change_key_id`): two removals in flight could each see "another key" and together remove every key. A removal is sent only if the contract shows another working key at that moment, and every write to a key row checks that its change is still the one that was read. The gas key must be a function-call key for `intents.near` / `execute_intents`; any other key is refused. Option 4: the screen asks owners to keep the passkey saved to their Apple or Google account. Simulated on the contract with throwaway keys: A adds B, B adds A's new key, B removes A's lost one, A's new key signs (accepted); the removed key, and a key never added, are refused. Not yet run for real: a key change sent by the gas account (the transaction encoding is tested against NEAR's spec, not against a live node), the sign-in to the route, address creation (Tron unconfirmed) and a submitted move.

**The free sanctions-list check (19 Dec 2026, off unless `OFAC_SANCTIONS_LIST_ENABLED=true`).** OFAC's SDN list from the US Treasury's own download (`lib/compliance/ofac-sdn.ts`), kept as Splash's own copy in `sanctioned_addresses` (migration 0091) and refreshed daily by `/api/cron/sanctions-list` (CRON_SECRET). The 18 Dec 2026 list holds 1,065 different addresses, 273 of them Tron and 94 USDT. Screening provider `ofac_sdn` (`lib/compliance/kyt.ts`): a listed address is BLOCK whatever any other provider says, and the block is sticky like Chainalysis's; alone it decides, and CLEAR means "not on OFAC's list", not a risk score. No address is sent anywhere to be checked. A download that does not read as a whole list (no date, a record count that does not match, no addresses) never replaces the copy, and a copy not refreshed for 48 hours answers nothing, which holds the money. Not covered: addresses one hop from a listed one, and lists other than OFAC's SDN (UN, EU, UK). The paid providers cover those.

## Treasury: Ondo USDY in the business's own wallet (lib/payments/treasury-usdy.ts)

- **What it is:** USDC on Sui → Ondo USDY on Sui (`0x960b…56bb::usdy::USDY`, 6 decimals, the same as USDC), held in the business's own Splash wallet. Splash holds neither.
- **Who can use it:** verified businesses only, never US persons.
- **Preview until `USDY_ONDO_ELIGIBILITY_CONFIRMED=true`:** numbers are shown, nothing is swapped.
- **The math:**
  - USDY out = USDC × 10⁶ ÷ price (µUSD), rounded down, with a slippage floor.
  - Projections compound daily at the modelled rate (`USDY_NET_APY_PCT`), rounded down each day.
  - They are labelled variable, not promised.
- **Price:** Ondo's own USDY oracle (`USDYOracleWrapper`, `0x87b1…DF90` on Ethereum), read free with one `eth_call` through a public node (`ETHEREUM_RPC_URL`, default publicnode). It read $1.14730001 on 2026-09-24, the price ondo.finance showed. If the oracle can't be read, the fallback is `USDY_REDEMPTION_USD` with its `USDY_REDEMPTION_AS_OF`. It fails closed.
  - No price: no quote.
  - Stale: flagged.
  - No observation time: no quote. An undated $1.00 is a placeholder; USDY trades above $1.
- **What Sui can actually fill:** every quote also asks the Cetus aggregator (read-only) what a swap of that size would return on Sui right now, and values it at the redemption rate. If that comes out more than 1% short (`MAX_MARKET_SHORTFALL_BPS`), or there is no route, the quote says so and calls the size unfillable. Projections then start from what the business would actually hold.
  - **Measured 2026-09-24:** Sui has very little USDY liquidity. 1 USDC filled within 1%. 100 USDC came back 14.5% short, 1,000 USDC 70.7% short, and 10,000 USDC had no route at all.
  - So a Sui DEX swap is not a treasury route at any real size today. Minting and redeeming with Ondo directly is the alternative, and it is not built:
    - On Sui it goes through Ondo support (support@ondo.finance) with a $5,000 minimum.
    - Ondo onboards institutions only for now, through KYC/KYB with document signing (about 3–4 business days).
    - US persons are excluded. In Malaysia, Singapore, the UK and the EEA only professional or qualified investors can buy.
    - Ondo's instant USDC mint and redeem runs on Ethereum and BNB Chain, not Sui.
    - Ondo publishes no fee schedule and no named program for platforms.
    - Checked 2026-09-25 against docs.ondo.finance.

## Prices: DeepBook and Ondo's oracle (lib/server/peg.ts, deepbook.ts, ondo-oracle.ts)

Splash reads prices only from free sources. Pyth's Hermes has required a paid key since 26 August 2026 (Starter is listed at $500 a month), and Splash chose not to buy one, so Pyth is gone.

- **The peg check reads DeepBook V3**, Sui's on-chain order book, through Mysten's public indexer. It needs no key.
  - It compares USDC with other dollar stablecoins, using a fixed list of pools: `USDSUI_USDC`, `SUIUSDE_USDC` and `USDT_USDC` (`DEEPBOOK_STABLE_PAIRS`).
  - A book counts only if its spread is within 1%. The most-traded one decides.
  - USDT_USDC alone was too thin. At one reading its best bid was 0.321, so payouts would have paused and resumed with it, and anyone could move it for a dollar or two.
  - No usable book means the peg is unverified: payouts pause with `peg_unverified` rather than passing.
  - It cannot see every dollar stablecoin leaving the dollar together. Nothing on Sui prices in dollars without an oracle.
  - A mock exists only under `USE_MOCK_APIS=true`.
- **The on-chain peg attestation** (`update_peg`) needs each coin's distance from the *dollar*. DeepBook prices USDT in USDC, and writing 0 for USDC would be a made-up reading. So nothing is pushed:
  - `PegState` stays stale, and `assert_pegged` refuses settlement.
  - Only splash_custody's settlement reads PegState, and that sits behind the custody gate.
  - Payouts check the peg off chain before they start. `confirm_payment_intent` doesn't read PegState.
- **USDY's price** comes from Ondo's oracle on Ethereum (see Treasury above).

## Step-up approvals (lib/server/step-up.ts)

> **2026-09-26: WhatsApp delivery is dropped for now** (the Twilio account was flagged inactive). Workspaces approve by click. In production, WhatsApp approvals cannot be switched on without Twilio configured (`whatsappDeliveryMissing()`), because a workspace in WhatsApp mode would need a code for every payment and every settings save. See docs/GO-LIVE-HANDOVER.md.

Each workspace picks a style in **Settings → Approve with a WhatsApp code and passkey**:

- **Off (default): click to approve.**
  - An admin or checker clicks Approve.
  - With *Dual approval above threshold* on, a transfer at or above the approval threshold must be approved by someone other than the person who quoted it (maker-checker), which is the same rule the fiat queue applies.
  - Settings saves need no code.
- **On: WhatsApp code + passkey.**
  - Payments send a code to the **main admin** (the workspace's first admin).
  - Settings and profile saves send it to the editor's own confirmed number, or to the main admin if they have none.
  - The approver enters the code in **their own** session, then signs the approval with their passkey.
  - Codes expire after 10 minutes and lock after 5 wrong attempts. Only an HMAC of each code is stored.
  - **Every single local-currency payout needs one** (the transfer wizard shows the approval before Send). It covers the recipient, their account, the amount, the currency and the payment source; the funding session, quote and screen state the wizard adds afterwards do not change it. If the payout is refused before it exists (travel-rule gap, ceiling, balance), the approval is given back.
  - Batch payouts accept the approval in place of the authenticator code.
  - A payout released from the approval queue was approved there. The queue's approval counts only for the payment it approved (the single payout, or the batch's payable rows and currency) and only once: the route spends it, and the replay closes it whatever the route did. Before, an approved proposal's id could be attached to a different payment, and could pay the same one again after it had executed.

Every approval is bound to the sha256 of exactly what it approves. It is spent where it is used, where the route recomputes that digest from what it is about to do, so changing one dial or one amount needs a new approval.

**Switching WhatsApp on** is refused until the main admin has a confirmed WhatsApp number **and** a passkey. **Switching it off** is itself a settings save, so it needs a WhatsApp + passkey approval.

**Passkeys can be restored.** WebAuthn hands over a passkey's public key only when the passkey is created. Settings → Security → *Restore a passkey on this device* recovers it from two signatures instead. The device asks twice, and the same passkey must be picked both times. A restored passkey has the same Sui address, so any USDC already sent to it is back in reach. Setting up a *new* passkey creates a new address.

## Before you send (Send USDC)

The page checks what a real mainnet transfer needs, and each open item links to its fix:

- the lane is open (with the wallet fee on, that includes `FeeConfig`'s fee recipient);
- an approver can approve (in WhatsApp style: the main admin still has a confirmed number and a passkey);
- a wallet to pay from;
- USDC in that wallet;
- the network fee: none for a wallet transfer; SUI only for x402, for a transfer sent as a coin, or with gasless switched off;
- a saved wallet recipient.

Recipient screening is shown as a note: Chainalysis if configured, otherwise the admin vouches for each recipient.

## Configuration

`npm run doctor` (and `GET /api/health`, staff-only in production) checks this setup; the checks live in `lib/server/go-live-checks.ts`. Each check reads one of three ways:

- **ok**: set up and working.
- **skipped**: not set up yet. The line says what stays closed until it is.
- **FAIL**: set but wrong (a rejected key, a passkey domain the browser will refuse), or a price source that didn't answer.

The checks are:

- the USDC lane's mainnet node;
- the DeepBook peg;
- Ondo's USDY price;
- the fee wallet (`Fee wallet` in `doctor`): when the wallet fee is on, `FeeConfig`'s fee recipient, checked to be a wallet on mainnet and not an object;
- Twilio (an account lookup; nothing is sent);
- the passkey domain against the app's host;
- the Chainalysis key.


| Variable | Needed for |
|---|---|
| `SPLASH_FEE_CONFIG_ID` | The mainnet `FeeConfig`: the wallet fee's schedule and its recipient (the finance multisig). Needed only when the wallet fee is on; stablecoin transfers are free without it. `SPLASH_FEE_ADDRESS_MAINNET` is retired: the fee address is never read from the environment. |
| `STABLECOIN_ANCHOR_FEE` | `on` charges Splash's wallet fee, from the WALLET schedule, on USDC sent out of Splash, and only once `FeeConfig` has a fee recipient. Blank or `off`: free. |
| `STABLECOIN_GASLESS` | Blank or `on`: wallet transfers carry no network fee. `off`: the sending wallet pays gas in SUI (a switch for a protocol change). |
| `LAUNCH_SCOPE` | `stablecoin` opens this lane and x402 only. Transfers, payout runs, treasury, funding, rate holds, bank recipients, bank-payment reports on pay links, invoice documents and the settling cron jobs answer 403 `not_in_launch_scope`; Zeke drafts none of them; the dashboard locks those pages with a link to Send USDC; an approval of one is recorded, not carried out. Production then starts with mocks off and without PDAX, Walrus, Stripe or Airwallex; it still needs the settlement signer, which records a business's verification on Sui. Blank = full. |
| `CHAINALYSIS_SANCTIONS_API_KEY` | Screening wallet recipients. Without it, only admin attestation makes a wallet sendable. |
| `SUI_MAINNET_RPC_URL` | Recommended in production: a dedicated gRPC-web fullnode. The default is Mysten's public one, which rate-limits (`Too Many Requests`) under bursts. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | Delivering codes. |
| `TWILIO_WHATSAPP_CODE_CONTENT_SID` | An approved "verification code" template (`Your {{1}} code is {{2}}`). Without it, codes go as free text, which WhatsApp delivers only within 24 hours of the recipient last messaging the sender. |
| `X402_DEMO_PAY_TO` | The demo x402 seller's payee (0.01 USDC per call). Unset: demo seller off. |
| `DEEPBOOK_STABLE_PAIRS` | Optional. The dollar-stablecoin/USDC pools the peg is read from. Default `USDSUI_USDC,SUIUSDE_USDC,USDT_USDC`. |
| `ETHEREUM_RPC_URL` | Optional. The Ethereum node Ondo's USDY oracle is read through. The default is publicnode; use one you trust before Treasury moves money. `USDY_ORACLE=off` skips the oracle. |
| `USDY_REDEMPTION_USD` + `USDY_REDEMPTION_AS_OF` | A hand-set USDY price, used only when the oracle can't be read. Without the timestamp, no quote. |
| `USDY_ONDO_ELIGIBILITY_CONFIRMED` | `true` only once Ondo confirms eligibility. Until then Treasury is a preview. |
| `FEATURE_KYB_GATE=true` | Locking fiat lanes for unverified businesses. In production it also needs the Sumsub keys. |

## Demo accounts (`npm run dev:db`, password `SplashDemo!2026`)

By default the dev database lives in memory. Set `DEV_DB_DIR=.dev-db` in `.env.local` to keep it on disk, so passkeys, recipients and transfers survive a restart:

- only migrations it has not seen are applied (tracked with a hash in `splash_dev_migrations`);
- the seed runs once;
- a lock file stops a second server opening the same directory.

Stop it with Ctrl+C, and delete `.dev-db/` to start over.

- `live@acme.test`: **unverified**. USDC on Sui mainnet only, 5,000 / 30 days. Fiat and Treasury locked. Zeke refuses local-currency payouts.
- `demo@acme.test`: **verified**. USD in and local-currency out through the sandbox partners; USDC on Sui mainnet is real.
- `fresh@acme.test`: a new business that walks onboarding.

## Known limits

- **The Splash wallet is the admin's passkey.** Lose the passkey and the funds at that address can't be signed for. Hold operating balances there, not reserves.
- **Local development:** the in-memory dev database forgets the passkey's record on restart (the key stays on the device). Restore it in Settings → Security, or run with `DEV_DB_DIR`. Don't leave real funds in a local-dev Splash wallet.
- **MetaMask** reaches Sui only through the Sui Snap, on desktop.
- **SUI is needed only for x402**, for a transfer sent as a coin, and if gasless is switched off. A wallet transfer needs none.
- **Gasless transfers land in address balances.** Wallets that read only coin objects don't show them (Sui's own warning). Recipients here are Slush or Sui Snap wallets; *Send it as a coin* covers the rest.
- **x402 on a slow facilitator:** a seller that accepts a payment which then never lands leaves the quote counting until it expires. Retrying resends the same signed payment, so it can't be paid twice.
- **USDY on Sui is thin:** see Treasury. Beyond pocket change, a Sui DEX swap loses heavily or finds no route.
- **Still to come:** executing CCTP (source burn + Sui claim); a USDY route that works at treasury size (Ondo mint/redeem), then executing it once Ondo eligibility is confirmed.
