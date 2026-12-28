# Backup keys and lost keys

Sky's decision, 28 December 2026: every business wallet opens with a third key, and a lost key is replaced with a
request, never with a private key on a screen.

## The keys of a wallet

| Business | Owners' keys | Backup keys | Limit | Pays | Replaces a lost key |
| --- | --- | --- | --- | --- | --- |
| One owner | their own passkey, weight 2 | a spare on a second device (1) and one with a holder (1) | 2 | the owner alone | the spare and the holder's key together |
| Two owners or more | one each, weight 1 | one with a holder (1) | 2 by default | the owners | the owners left, with the holder's key when two are not left |

The holder is a person the owners trust: a lawyer, a CFO or a custodian. `lib/wallet/key-plan.ts` is the plan, and the
only place that decides weights.

What a backup key can do:

- **Alone, nothing.** The contract refuses a wallet where a backup key reaches the limit by itself
  (`E_BACKUP_SIGNS_ALONE`), and one where the owners need it to pay (`E_OWNERS_NEED_A_BACKUP`).
- **It never signs a payment here.** Splashz refuses its signature on everything except a change of the wallet's keys
  (`mayCount` in `lib/server/wallet-signing.ts`).
- **The honest limit.** At the level of the network, one owner of two together with the backup key does reach the limit.
  Splashz refuses that signature; the network would not. Say so when somebody asks.

A backup key is a passkey for Splashz, made on another phone or a security key. The browser refuses one on the same device,
the key signs once before it is saved, and only its public half is stored (`wallet_backup_keys`).

## Losing a key

`lib/server/lost-key.ts`, one request for one business:

1. **Reported.** The owner says why. From that moment their key signs nothing on Splashz, and every owner is told.
2. **Checked.** Compliance or operations staff make sure who is asking, and write down how (`/admin/lost-keys`). Never on a
   number or a link from the request itself.
3. **A yes.** Another owner with their own passkey, or the holder with the backup key. It is good for 30 minutes and once.
4. **A new key.** The owner makes a new passkey, and it signs once.
5. **Into the wallet.** The keys that are left sign one transaction that names the new key and rotates the wallet. The new
   wallet confirms, and the lost key comes off the account in the same transaction. The wallet has a new address, and the
   old one moves its money over with its own keys.

Splashz staff cannot approve, make a key or move anything. Any other owner can stop a request at any step. A key reported
stolen cannot take the request back.

A business with one owner and no backup keys cannot be helped after the key is gone. The page says so before it happens.

## Before it can be used

- **The contract.** `business_account::add_backup_signer` and `remove_backup_signer` have to be published. Until the account
  on this network has the `backup_signers` field, no page offers a backup key, and wallets are made as before. A lost key can
  still be replaced where three owners or more sign.
- **The database.** `drizzle/0113_backup_and_lost_keys.sql`: two new tables, nothing else is changed.
- **Staff email.** `ADMIN_EMAIL` is where a new request is announced. Without it the request is only on the staff page.

## Tests

`tests/backup-keys.test.mjs`, `tests/lost-key.test.mjs` and `tests/keys-ui.test.mjs`. They run the real transactions against
a model of the contract, with software keys made for the test. `lost_key_tests.move` runs the same steps on the contract.
