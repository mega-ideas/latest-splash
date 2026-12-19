# Post-quantum signatures on Sui: plan for Splash

For Sebastian. Written 19 Dec 2026 at Sky's request. **Nothing here is built.** The Splash wallet contract is not on Sui mainnet yet, and this plan is for after it is.

## 1. What is true today (checked 19 Dec 2026)

| Fact | Source |
|---|---|
| ML-DSA-65 (FIPS 204) account signatures are live on Sui mainnet: release `mainnet-v1.85.3` (7 Dec 2026), protocol version 145, alone or as a member of a multisig in the current format. The legacy multisig format refuses an ML-DSA-65 member. | [Release notes](https://github.com/MystenLabs/sui/releases/tag/mainnet-v1.85.3), [Sui blog, 9 Dec](https://www.sui.io/blog/post-quantum-signatures-mainnet) |
| Signature flag `0x07`. Public key 1,952 bytes, signature 3,309 bytes, 5,262 bytes serialized. A one-key transfer is about 5.5 KB. | [Sui docs: post-quantum signatures](https://docs.sui.io/develop/transactions/transaction-auth/post-quantum-signatures) |
| TypeScript SDK: `MLDSA65Keypair` from `@mysten/sui/keypairs/mldsa65`, added in `@mysten/sui` 2.36.0. Derivation from a recovery phrase arrived in 2.38.0 (path `m/94'/784'/0'/0'/0'`). 3.0.2 pins `@noble/post-quantum` 0.7.1. | [ts-sdks changelog](https://raw.githubusercontent.com/MystenLabs/ts-sdks/main/packages/sui/CHANGELOG.md) |
| Verification cost is close to Ed25519, so gas per signature does not rise. The cost is size. | [Sui blog: making Sui quantum-ready](https://www.sui.io/blog/making-sui-quantum-ready) |
| Gasless stablecoin transfers (USDC with zero gas) work with a post-quantum key, but a gasless transaction must fit in **16 KB** (`gasless_max_tx_size_bytes`). One ML-DSA-65 signature fits. A 2-of-3 all-ML-DSA multisig (about 12.5 KB) fits. A 3-of-5 does not. Gasless means zero gas price and no gas payment, so it cannot also be a sponsored transaction. | [Sui docs: post-quantum signatures](https://docs.sui.io/develop/transactions/transaction-auth/post-quantum-signatures), [gasless transfers](https://docs.sui.io/develop/transaction-payment/gasless-stablecoin-transfers), [Sui on X, 13 Dec](https://x.com/SuiNetwork/status/2132228124222083441) |
| Sponsored transactions: both signatures count toward the 128 KB limit and the sponsor pays the gas. No page says outright that an ML-DSA sender with an Ed25519 sponsor works, but Aftermath runs it. | [Sui docs: sponsored transactions](https://docs.sui.io/learn/sponsored-transactions) |
| Aftermath (15 Dec 2026): traders sign perpetual orders and sponsored-gas swaps with ML-DSA-65 through its API. It offers two ways to move: a new ML-DSA address plus a transfer, or keep the address and make the new key its only signer through Sui address aliases. | [Aftermath announcement](https://aftermath.finance/announcements/2026-12-post-quantum-keys) |
| **Passkeys:** no ML-DSA path on Sui. Sui's passkey scheme (flag `0x06`) is secp256r1. 1Password makes ML-DSA passkeys, but Sui does not accept them. | Sui docs, ts-sdks source |
| **zkLogin:** does not accept an ML-DSA-65 ephemeral key. Quantum-safe zkLogin is planned for Q1 2027. | Sui docs, Sui blog 9 Dec |
| **Wallets:** Slush has post-quantum addresses in developer mode now, with public release in January 2027. **Hardware:** the Sui Ledger app and YubiKey do not sign ML-DSA-65 yet. Sui's blog and docs disagree on Ledger, so treat it as not ready. | Sui blog 9 Dec, Sui docs |
| An existing address can become post-quantum through `0x2::address_alias::add`. It is only post-quantum once every classical key is removed from its alias set, and the SDK blocks alias calls by default. | Sui docs |

## 2. Where Splash stands

- **The business wallet is a Sui multisig of the owners' passkeys** (`lib/wallet/business-multisig.ts`, `PasskeyPublicKey` + `MultiSigPublicKey`). Passkeys are secp256r1, so **no owner key can be post-quantum today**. Rebuilding on passkeys is not the way; adding a post-quantum member is.
- **The multisig is already in the current format** (the SDK's bitmap format, the one protocol 145 accepts with an ML-DSA member). No format change is needed.
- **Our SDK is too old:** `@mysten/sui` 2.31.3. It has no `MLDSA65Keypair`, and its multisig address code sizes each member key at 65 bytes or less, while an ML-DSA-65 key is 1,952 bytes. **2.36.0 or later is required, and 2.38.0 or later for wallets.**
- **A multisig's address comes from its members.** Adding a post-quantum member as a plain change gives a new address. Section 3 covers how to keep the address, or how to move the money if a new address is used.
- **Size:** today a 2-of-3 owner passkey multisig is small. With ML-DSA members, the signatures needed to reach the threshold set the size:
  - one ML-DSA member signing plus passkeys: about 5.6 KB plus the passkeys, so it fits gasless;
  - 2-of-3 all-ML-DSA: about 12.5 KB, which fits gasless;
  - 3-of-5 all-ML-DSA: does not fit the 16 KB gasless limit, so it must pay gas (sponsored) or the threshold must be smaller.
- **Splash's own Sui keys** (the gas sponsor, and any key that signs for Splash) are classical. Moving them is Splash-side work only: no customer migration, but it is key operations. Per the handoff rules, an agent never creates or handles them; the operator does.
- **NEAR Intents receiving accounts** are not affected by this Sui change. They use NEAR's own keys (owners' passkeys, p256). NEAR's post-quantum work is separate.

## 3. Proposed order (after the wallet contract is on mainnet)

1. **Upgrade `@mysten/sui` to 3.x** (at least 2.38.0) in its own PR. Run `npm test`, the wallet and multisig tests, and a testnet rehearsal of a passkey multisig transfer and a gasless USDC transfer. Nothing post-quantum ships in this step.
2. **Accept an ML-DSA-65 member in the business multisig.** Allow `MLDSA65PublicKey` in `business-multisig.ts` parsing and in the owner-signer flow, with testnet tests. Signing would come from the owner's own wallet (Slush with a post-quantum address, from January 2027), never from a key Splash makes or holds. Splash never sees a private key.
3. **A size check before signing.** Work out the transaction size from the members who will sign. If it is over 16 KB, do not offer the gasless path; use the sponsored path and say so to the user. Refuse thresholds whose signatures cannot fit in 128 KB.
4. **"Add a post-quantum key"** to the business wallet. An owner adds their post-quantum wallet as a member, and the owners approve the change with their passkeys. Keep the passkeys as members for daily use, so post-quantum is an extra key, not a replacement, until hardware wallets and passkeys support ML-DSA.
5. **Move Splash's gas sponsor key to ML-DSA-65.** Operator work, with a short runbook. Do it when the sponsor service runs on an SDK that supports it.
6. **Later, depending on others:** owner logins (zkLogin) once quantum-safe zkLogin ships (planned Q1 2027); hardware signing once Ledger's Sui app supports ML-DSA (2027 roadmap); and passkeys only if Sui adds an ML-DSA passkey scheme.

### Keeping the address, or moving the money (Sky's question, 19 Dec 2026)

- **Same address (preferred, once reviewed):** Sui address aliases let the existing wallet address be signed for by the new post-quantum multisig. The address customers already use does not change, and no money moves. This is the route Aftermath offers its traders.
- **New address:** if a new multisig address is needed, move the money **Sui to Sui in one transaction**: old wallet to new wallet, approved by the owners at the old wallet's threshold, as the existing Migration flow does. It is all-or-nothing, stays on one chain, and costs only Sui gas (none for supported stablecoins under the gasless limit).
- **Considered and not recommended: parking the money in the NEAR Intents receiving account in between.**
  - The money would cross chains twice, paying route fees each way and waiting for each leg.
  - While parked, the money sits outside the wallet's approval rules: any one owner's passkey moves the receiving account, while the wallet needs its threshold.
  - The receiving account's keys are not post-quantum either.
  - Splash has no outbound route from the Sui wallet to the receiving account. Building one only for this adds a money path to review.
  - The money would be screened again on the way back.
  - The direct Sui move does the same job with none of these costs.

## 4. What not to do

- Don't generate or store ML-DSA private keys in the browser or on Splash's servers for customers. That would be weaker than a passkey and would make Splash hold keys.
- Don't use address aliases on customer wallets until they have their own security review.
- Don't promise "free post-quantum transfers" for every wallet. It depends on the 16 KB gasless limit and the threshold.
- No Move contract change is needed for steps 1–4. The multisig is a transaction-signing matter. If one turns out to be needed, it goes through the normal contract review and audit.

## 5. Open questions for Sebastian

1. Do the owner-signing and Migration flows rebuild the multisig from stored member keys only, or do they assume every member is a passkey anywhere (UI, the signer table, `register_wallet`)?
2. Does the gas sponsor service share `@mysten/sui` with the app, or pin its own version?
3. Aliases (same address) or a one-transaction move to a new address? Aliases keep the address customers already shared and move no money. The move matches the existing Migration flow and is easier to review. Either way, not through the NEAR receiving account (section 3).
