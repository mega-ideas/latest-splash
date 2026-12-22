# Confidential check result

- Started: 2026-12-22T22:50:07.220Z
- Passkey account: 0x75a5...31b7
- Money in: 3 USDT on BNB Chain
- Money out: 2 USDC, then the rest
- Stopped at: did not stop

| Step | What | Result | NEAR status | Time |
|---|---|---|---|---|
| R1 | Show the passkey account | PASS |  | 0 s |
| S1 | Dry quote: BNB Chain USDT into the Confidential balance | PASS |  | 1 s |
| S2 | Dry quote: Confidential USDC out to BNB Chain USDT | PASS |  | 1 s |
| P1 | Practice for R3: read the balance while it is empty | PASS |  | 0 s |
| P2 | Practice for R4: sign and submit a payout while the balance is empty | PASS |  | 16 s |
| R2 | Money in: send USDT on BNB Chain to the address NEAR gives | PASS | SUCCESS | 1288 s (0 s after NEAR saw the money) |
| R3 | Read the private balance with the passkey | PASS |  | 8 s |
| R4 | Pay out from the Confidential balance to BNB Chain | PASS | SUCCESS | 54 s (29 s after NEAR saw the money) |
| R5 | Send the rest to your Sui address | PASS | SUCCESS | 25 s (10 s after NEAR saw the money) |

## NEAR’s exact words on each failure

No step failed.

## Transactions

- R2, your deposit, BNB Chain: `0xf3d1d33086ed24cd8ceab10a81ea17371ff815615b40a4b2ca1534b54d072609`
- R4, delivery to you, BNB Chain: `0xaa29b8ffe6ff28e4e20aab1babb0ea86664035a2c1c1f77b560a8400afed50bd`
- R5, delivery to you, Sui: `FVXykJQPVCx3y38TRUzA5taripDksPUtX4UHW3ZA9eNw`

- R4 checked on the explorer by eye: yes
- R5 checked on the explorer by eye: yes

## Answers

- P2. Does submit-intent take a passkey signature? Yes. R4 was signed by the passkey and paid.
- U1. Can a passkey account hold a private balance? Yes. R2 delivered to it and R3 read it.
- U2. Can the passkey read the private balance? Yes.
- U3. Can the private balance pay out to BNB Chain? Yes, by NEAR’s status and the transaction above. Check that transaction on the explorer.
- U4. What is the minimum? BNB Chain USDT into Confidential: 0.02 USDT was quoted, and nothing smaller was refused. Confidential USDC to BNB Chain USDT: 0.02 USDC was quoted, and nothing smaller was refused.

## Notes

- R1: The account is 0x75a5...31b7, made from your passkey for localhost. Only that passkey can move what is in it.
- S1: Both asset ids are on NEAR’s live token list, and not marked deprecated.
- S1: Dry quote: 3 USDT in, about 2.996395 USDC out, at least 2.966431 USDC, about 37 s. Nothing moved.
- S1: A quote returned.
- S2: Dry quote: 2 USDC in, about 1.991132983529575168 USDT out, at least 1.971221653694279416 USDT, about 15 s. Nothing moved.
- S2: A quote returned.
- P1: NEAR gave the balance: 0 USDC.
- P2: Dry quote: 2 USDC in, about 1.991133411225749465 USDT out, at least 1.97122207711349197 USDT, about 15 s. Nothing moved.
- P2: NEAR took the signed message, so it takes a passkey signature. There was no money to move. If NEAR runs it later, after R2, it pays the same amount to your own BNB Chain address, and R4 will show a smaller balance.
- R2: Dry quote: 3 USDT in, about 2.99634 USDC out, at least 2.966376 USDC, about 37 s. Nothing moved.
- R2: NEAR gave a deposit address. Send from your own BNB Chain wallet.
- R2: SUCCESS. NEAR delivered 2.996342 USDC to the Confidential balance.
- R3: The private balance reads 2.996342 USDC. R2 delivered 2.996342 USDC.
- R4: Dry quote: 2 USDC in, about 1.990965794011152957 USDT out, at least 1.971056136071041427 USDT, about 15 s. Nothing moved.
- R4: NEAR took the signed message. Waiting for it to finish.
- R4: SUCCESS, 1.990971742415503973 USDT. Check it on the explorer: your address, token contract 0x55d398326f99059ff775485246999027b3197955, and the amount.
- R5: Dry quote: 0.996342 USDC in, about 0.956342 USDC out, at least 0.946778 USDC, about 25 s. Nothing moved.
- R5: NEAR took the signed message. Waiting for it to finish.
- R5: SUCCESS, 0.956342 USDC. The private balance now reads 0 USDC.

One payment in and one payment out are easy to pair by amount and time. A pass shows the plumbing works. It does not show privacy at volume.

## Added after the run

- R2's 1288 s is not NEAR's speed. NEAR collected the deposit 7 s after it was sent and had quoted about 37 s. The page asked for the status without the NEAR sign-in, so NEAR answered "not found" until the page was fixed during the run.
- The deposit collected at R2 and the payout at R4 went through the same address on BNB Chain, `0x073c8a225c8cf9d3f9157f5c1a1dbe02407f5720`, so the two are easy to link.
- 3 USDT went in; 1.990972 USDT and 0.956342 USDC came out. R5 took exactly 0.04 USDC. One payment does not show whether that is a flat fee.
- U4 comes from dry quotes. 0.02 is the smallest amount the page tries, and no payment that small was made. Payouts to Sui were not part of it.
