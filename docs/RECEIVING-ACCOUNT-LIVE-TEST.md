# Receiving account: the first small live test

The first real run of the receiving account, with a small amount. Sky runs it on his own machine. Claude never handles a key, a passkey or real money, and sends no mainnet transaction.

None of this has run for real yet:
- signing in to the NEAR Intents route;
- getting the Tron and Solana addresses;
- a passkey-approved move;
- a key change sent by the gas account.

Each step below is the first time for one of them. Stop at the first step that does not match "What you should see".

## Before you start

### Settings in `.env.local`

Put the values in yourself, and never in chat.

| Setting | Now | Needed |
|---|---|---|
| `SUI_NETWORK` | testnet | `mainnet`. The receiving account works on mainnet only, because NEAR Intents has no testnet. |
| The Splash contract ids on mainnet (`SPLASH_PACKAGE_ID`, `SPLASH_CORE_PACKAGE_ID`, `SPLASH_FEE_CONFIG_ID`, `SPLASH_ADDRESS_REGISTRY_ID` and the others in `.env.example`) | testnet values, some missing | The mainnet ones. **Question for Sky:** is the Splash wallet contract published on mainnet yet, and does the test business have a mainnet Splash Wallet? If not, the move cannot be tested end to end: the account can be opened and receive money, but there is nowhere on Sui to move it to. |
| `NEAR_INTENTS_API_KEY` | set | keep |
| `TRONGRID_API_KEY` | set | keep |
| `FUNDING_RECEIVING_ACCOUNT_ENABLED` | missing | `true` |
| `OFAC_SANCTIONS_LIST_ENABLED` | missing | `true`, then run the list refresh once (step 0) |
| `NEAR_RELAYER_ACCOUNT_ID`, `NEAR_RELAYER_PRIVATE_KEY` | missing | only for step 5 (adding a second owner's passkey) |

### The gas account (step 5 only)

The gas account is Splash's own NEAR account. It pays the gas when an owner adds or removes a passkey. It cannot move a business's money.

You make it yourself:
1. Create a NEAR account, for example in a NEAR wallet.
2. Put a little NEAR in it: about 0.5 NEAR covers many key changes.
3. Give it an access key that can only call `intents.near` → `execute_intents`, not a full-access key. Splash checks this and refuses any other key.
4. Put that key's private key in `NEAR_RELAYER_PRIVATE_KEY`, and the account name in `NEAR_RELAYER_ACCOUNT_ID`.

### What to send

- A small amount of USDT on Tron, from your own wallet: one whose address you have proven to Splash as a funding source.
- Start with about 5 USDT. NEAR Intents has a minimum per swap that I have not confirmed for Tron USDT. If the quote says the amount is too small, use the smallest amount it accepts.
- Keep some TRX in that wallet for the Tron fee.

## Steps

**0. Refresh the sanctions list.** With the app running, call the list refresh once:

```
POST http://localhost:3001/api/cron/sanctions-list
Authorization: Bearer <your CRON_SECRET>
```

- **What you should see:** `success: true`, a `published_on` date and about 1,065 addresses.

**1. Open the receiving account.** Go to Wallet → Add money → Other coins → Receiving account → **Open with your passkey**.
- **What you should see:**
  - Your passkey prompt appears once. Signing moves no money.
  - The screen then shows one Tron address, and a Solana address if the route gives one.
  - "Who can move this money" lists you as the only passkey, with a warning that only one passkey can move the money.
- **If it fails:** copy the error text. The sign-in to the route has never run for real, so this is the most likely place to fail.

**2. Send the USDT** from your proven Tron wallet to the Tron address shown. Copy the Tron transaction id.

**3. Move it to your Splash Wallet.**
1. Choose **Move to Splash Wallet**.
2. Paste the Tron transaction id and get the quote.
3. Fill in the source-of-funds declaration.
4. Choose **Approve with your passkey**.
- **What you should see:**
  - Before the passkey prompt, the quote shows the amount coming out in USDC.
  - After approving, the steps move on and USDC arrives in your Splash Wallet on Sui, usually within a few minutes.
  - The arrival is recorded and cleared, because the sender is your proven wallet and the sanctions list says it is not listed.
- **If USDC does not arrive within 30 minutes:** do not try again. Send me the move's status as the screen shows it.

**4. Check the record.** On Wallet, the top-up shows as arrived, with the amount matching what NEAR Intents delivered.

**5. Optional: a second owner's passkey** (needs the gas account).
1. A second owner signs in on their own device, sets up a passkey and chooses **Add my passkey**.
2. You choose **Approve with your passkey**.
- **What you should see:**
  - The second owner's key shows "Being added…" and then "Can move this money".
  - Removing it again works the same way.
  - Removing the last passkey is refused.

## Stop and tell me if

- the passkey prompt asks to sign without the screen having shown what it is for;
- any amount on the screen does not match what you sent;
- an error mentions a key, or a "refused" from NEAR, that you did not expect.
