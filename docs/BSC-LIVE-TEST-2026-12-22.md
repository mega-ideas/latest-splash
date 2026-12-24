# BNB Chain live test, 22 Dec 2026

Real money on mainnet, small amounts, Sky's own wallets (addresses shortened here). Run outside the app, because Splash's Sui packages are not yet published to mainnet: the quotes were made by hand with Splash's settings, and Splash's own readers were run on the real transactions. Sky signed and sent every transfer; no key was used by anyone else.

Settings for both quotes: `EXACT_INPUT`, slippage 1% (100 bps), `depositType ORIGIN_CHAIN`, `refundType ORIGIN_CHAIN` (refund to the sending wallet), `recipientType DESTINATION_CHAIN`, deadline asked one hour ahead, partner API key used.

## Before sending

| Check | Result |
|---|---|
| Address format (BNB Chain `0xbd55…ae4d`, Sui `0x7402…e268`) | Both valid; BNB Chain address all lowercase (accepted), not a contract |
| OFAC SDN list (1,065 addresses, published 2026-12-18) | Neither on it |
| NEAR token list check (`checkBscTokenList`) | Passed for BSC USDT and USDC |
| BNB Chain node | Chain id 56; gas 0.05 gwei (a USDT transfer costs about 0.000003 BNB) |
| Tron, for comparison | Every route refused: "Temporary swap limits: minimum swap amount is $100", with and without the partner key |

## Money in: 2 USDT on BNB Chain to USDC on Sui

| Step | Result |
|---|---|
| Quote | 2 USDT in, 1.977465 USDC out, minimum 1.957690, estimate 52 s. Deposit address `0x796a…d650`. Deadline asked 01:53 UTC 22 Dec; NEAR returned 01:53 UTC 25 Dec (3 days later) |
| Send (BNB Chain) | 00:55:28 UTC, tx `0x4f465b5b6bdf7934670cf451b14c5c817ab4e2a1a84324aed11244d7c1f5b743` |
| Splash origin reader (`originReaderFromEnv`, `BSC_USDT`) | `confirmed`: sender `0xbd55…ae4d`, 2.000000000000000000 USDT, transfer key (tx, log index 0), 15 blocks met |
| NEAR status | SUCCESS, 1.977452 out |
| Arrival (Sui) | 00:56:26 UTC, tx `8BphmDYiRVMuPzcz7yw8tkVDkgh6ShhqodHvpinPCzfS`, +1.977452 native USDC (`0xdba3…::usdc::USDC`) to `0x7402…e268` |
| Time, send to arrival | 58 s |

## Money out: 1 USDC on Sui to USDT on BNB Chain

| Step | Result |
|---|---|
| Quote | 1 USDC in, 0.990387 USDT out, minimum 0.980483091302928213, estimate 30 s. Deposit address `0x1f18…5328`. Deadline asked 01:57 UTC 22 Dec; NEAR returned 01:57 UTC 25 Dec |
| Send (Sui) | 01:00:35 UTC, tx `DZ7dCfByQ3uDkNcj3HntFdVPYzifqg9RFmtx7jSEH3pK` |
| NEAR status | SUCCESS, destination tx `0x8723bc8d3750b67660ce7f792445ce2543637e180f2d97ceb2a9ab3f4032412e` |
| Delivery (BNB Chain) | 01:01:23 UTC, block 140741262 |
| Splash payout check (`bscReaderFromEnv().delivery`) | `confirmed`: 0.990376954654527334 USDT to `0xbd55…ae4d`, at least the minimum, 35 blocks deep |
| Same transaction, wrong supplier / wrong token / minimum too high | `mismatch` each time (as it must) |
| Time, send to delivery | 47 s |

## Findings

1. Both BNB Chain lanes work end to end at $1 to $2, in under a minute.
2. The route cost is roughly a flat 2 cents (2 USDT gave 1.977 USDC; 1 USDC gave 0.990 USDT). Dry quotes put it at about 20% on $0.10, so the app should show the fee plainly on small amounts.
3. NEAR returns a deadline about 3 days after the one asked for. Splash keeps its own deadline (built in Phase 2); question 5 to NEAR asks why.
4. Tron is unusable under $100 for now (question 1 to NEAR).
5. Not tested: the app screens, the Splash Wallet, the database records. They need Splash's packages on Sui mainnet first.
