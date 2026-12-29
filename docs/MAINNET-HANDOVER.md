# Splashz on mainnet: the one list

For Sebastian. 28 December 2026. Start here. Where an older file disagrees
with this one, this one is right. The long version of each step is linked.
Every `docs/` file named here is in the newest pull request.

**What goes live first:** USDC on Sui only (`LAUNCH_SCOPE=stablecoin`). A
business signs up, passes our own company check, saves its own wallets, adds
money from them, pays suppliers in USDC and withdraws to its saved wallets.
Bank payouts, batches, schedules, Treasury and conversion are closed in this
scope: the server refuses them.

**Your list, in order:**

| | What | Who | Part |
|---|---|---|---|
| 1 | Merge the open pull requests, turn on the GitHub switches | You | 1 |
| 2 | Book the outside contract review | You and Sky | 1 |
| 3 | New server, database, and protection against attacks | You | 8 |
| 4 | Google sign-in on the live site | You, with the company Google account | 9 |
| 5 | The two multisigs | You, Sky and the third signer | 2 |
| 6 | Publish the contracts, set the prices (two days) | You publish, two people sign | 3 |
| 7 | Sealed records, settings, database changes, timers | You | 4, 5, 7 |
| 8 | The real test: our own company, with 5 USDC. Only then we tell people | You and Sky | 11 |

3 and 4 need nothing else first. You can start them today.

## 1. Before anything is published

- [ ] Merge the open pull requests in this order: 41, 42, 43, 44, 49, 57. Tell
      Sky, who brings `main` into the rest. Then 48, 52, 53, 54, 55, 56, 59,
      60, 61, 62, 63, 65, 66, the guides and staff log on top of it, and the
      wallet that cannot be locked on top of that. Each one shows its base. The contracts are 58, 64 and 67, in that order: merge them
      any time after the first six, and always before you publish.
      - The red check on 41, 42, 43, 44 and 49 is old. It is the `mumbai` folder,
        which is already gone from `main`. Press **Update branch** on each one
        and it goes green.
      - Start with 41. It moves Next.js to 16.4.3, which closes two critical holes.
        Sky's side takes the last step, to 16.5.3, after it is in.
- [ ] GitHub. In the rule **Protect Main Branch**: require the three checks
      (`lint-test-build`, `build-and-test`, `no-client-value-in-core`), turn on
      **Dismiss stale approvals** and **Require approval of the most recent push**.
- [ ] GitHub, **Settings, Security**: turn on Dependabot alerts and updates, secret
      scanning and push protection. Everybody in the organisation uses two-step login.
- [ ] The code is ready when these pass on the exact commit you deploy: `npm ci`,
      `npm run lint`, `npm test`, `npm run build`. Then, on the server,
      `NODE_ENV=production npm run doctor`. Deploy that commit, not "the newest".
- [ ] The outside Move review signs off **four** packages at one exact commit:
      `splash_core`, `splash_spend`, `splash_upgrade_delay` and the new
      `splash_record_access`. Please read the new one yourself too: it decides
      who may ever open a payment record, and it can never be changed.
- [ ] **Do not publish `splash_core` before the backup-key change is in.** Sky
      decided that an owner can give a backup key to a lawyer or a CFO, and that
      it can never move money alone. It changes `business_account.move` and
      `multisig.move`. It is pull request 64, on top of 58, and must be part of
      what the outside review reads. The "lost key" request in part 10 needs it too.
- [ ] The third multisig signer is chosen (Sky).
- [ ] The passkey check on three devices has passed (Sky), and its record is in
      `docs/mainnet-checks-2026-10.md`.
- [ ] The testnet rehearsals pass with these same packages:
      `npm run rehearse:records`, and one top-up, one payment and one
      withdrawal on the site.

## 2. The multisigs

Two of them. Each person makes a key on their own machine. Only **public** keys
are shared.

| Multisig | Who | What it holds or does |
|---|---|---|
| Governance | Sky, Sebastian, cold backup. 2 of 3 | `AdminCap`, `FeeAdminCap`, `OpsCap`, `GrantCap`, the wrapped `UpgradeCap`. Turns approved companies on |
| Finance | 2 of 3, never the operator key | Receives the fees |

`TreasuryCap` goes to a cold 2 of 3, and `ComplianceCap` to a third address that
is not the operator. The commands are in `docs/KEY-CEREMONY-RUNBOOK.md` 3.1.

Write the public keys in a file, `members.json`:

```json
{ "governance": { "keys": ["<key 1>", "<key 2>", "<key 3>"], "weights": [1, 1, 1], "threshold": 2 },
  "finance":    { "keys": ["<key 1>", "<key 2>", "<key 3>"], "weights": [1, 1, 1], "threshold": 2 } }
```

The governance multisig needs a little SUI for network fees.

## 3. Publish, in this order

Sui CLI `mainnet-v1.86.1`, the version pull request 58 is built and tested with.
With 1.82.3 every contract test fails. For each package run `sui move build`
and `sui move test` first. Then:

1. [ ] **`splash_core`**: `sui client publish`. Write down every id it prints.
2. [ ] **`compliance_config::create`** with native USDC, using the one
       `ConfigTicket`. There can only ever be one config.
3. [ ] **`splash_spend`**, then **`splash_upgrade_delay`**, then
       **`splash_record_access`**. Each one is published and locked in the
       **same** transaction:
       ```bash
       sui client ptb --publish move/splash_spend --assign cap \
         --move-call 0x2::package::make_immutable cap --gas-budget 500000000
       ```
       Doing the second half later leaves a moment when one key could change the
       package, and the check in step 6 fails it.
4. [ ] Give the `AnchorCap` to the operator (runbook 3.4) and the
       `ComplianceCap` to its holder (3.5).
5. [ ] Send `AdminCap`, `FeeAdminCap`, `OpsCap`, `GrantCap` and core's
       `UpgradeCap` to the governance multisig, and `TreasuryCap` to the cold
       one. Do this last.
6. [ ] The multisig steps, below. Then `scripts/e2e-testnet.mjs`, which also
       runs on mainnet: it only simulates, and signs nothing.

Never publish `splash_custody` or `splash_meter`.

### The multisig steps

`npm run governance` prepares each transaction and prints the four signing
commands. It holds no key and sends nothing. It reads the ids from the same
settings as the site.

| When | Run | What it does |
|---|---|---|
| Day 1 | `npm run governance -- wrap --members members.json --upgrade-cap 0x…` | Core changes need 24 hours of public notice from now on |
| Day 1 | `npm run governance -- propose --members members.json` | Our prices, the finance multisig, and `splash_spend` as the settlement app |
| Day 2 | `npm run governance -- apply --members members.json` | The same, in one transaction. Fees are on from here, with `STABLECOIN_ANCHOR_FEE=on` for the older single-wallet send page |
| After | `npm run governance -- check` | Compares what is live with our price list |

The contract starts with older prices. `apply` sets ours **before** the fee
recipient, so nobody is charged the old ones. Please do not set the recipient
by hand.

## 4. Sealed records: Seal and Walrus

Every payment writes a sealed record first. Without this, **every payment is
refused** and the server does not start.

- [ ] Choose the Seal key servers. Prefer at least two that we do not run, with
      a threshold of two.
- [ ] Fill and commit `config/seal.production.json`: `packageId` is
      `splash_record_access`, `policyObjectId` is the `AccessPolicy` it shared.
      **Neither can change after the first real payment.**
- [ ] Set `WALRUS_PUBLISHER_URL` and `WALRUS_AGGREGATOR_URL`, with a paid
      publisher of our own or one with a contract.

Two people sign for every opening by an auditor. The operator key opens nothing.

## 5. Settings

Make new values for production. Do not copy Sky's local file: it has testnet
ids, a local database and a different passkey domain.

**The server does not start without these:**

| Setting | What to put |
|---|---|
| `SUI_NETWORK`, `LAUNCH_SCOPE` | `mainnet`, `stablecoin` |
| `NEXT_PUBLIC_APP_URL` | `https://splashz.xyz` |
| `DATABASE_URL` | The new database, ending in `sslmode=verify-full` with its CA file |
| `CUSTOMER_SESSION_SECRET`, `ADMIN_SESSION_SECRET`, `CRON_SECRET` | New random values, 32 characters or more, all different |
| `KYB_DOCUMENT_KEY` | 32 new random bytes. **Keep a copy outside the server.** Without it, company documents can never be read again |
| `EMAIL_TRANSPORT`, `EMAIL_API_KEY`, `EMAIL_FROM` | `resend`, the key, and a plain address |
| `OPERATOR_KMS_KEY_ID`, `AWS_REGION`, `OPERATOR_SUI_ADDRESS`, `OPERATOR_HOT_BALANCE_CEILING_MICRO` | The AWS KMS operator key. A raw key is refused |
| `SPLASH_PACKAGE_ID` | Core's id |
| `WALRUS_PUBLISHER_URL`, `WALRUS_AGGREGATOR_URL` | Part 4 |
| `OFAC_SANCTIONS_LIST_ENABLED=true` | The free sanctions list, or a paid screening key |

**It starts without these, but something stays shut:**

| Setting | Without it |
|---|---|
| `SPLASH_CORE_PACKAGE_ID`, `SPLASH_CORE_ORIGINAL_PACKAGE_ID`, `SPLASH_COMPLIANCE_CONFIG_ID`, `SPLASH_FEE_CONFIG_ID`, `SPLASH_ADDRESS_REGISTRY_ID`, `SPLASH_ANCHOR_CAP_ID`, `SPLASH_CAP_REGISTRY_ID` | No wallet and no payment |
| `SPLASH_SPEND_PACKAGE_ID`, `SPLASH_SPEND_POLICY_REGISTRY_ID` | No spending rules |
| `SPLASH_GOVERNANCE_ADDRESS`, `SPLASH_ADMIN_CAP_ID` | Approved companies cannot be turned on |
| `SPLASH_UPGRADE_DELAY_PACKAGE_ID`, `SPLASH_UPGRADE_WRAPPER_ID` | No alert to owners about contract changes |
| `WALLET_MAINNET_ENABLED=true` with `WALLET_HARDWARE_CHECK_REF` | No wallets on mainnet. Only after Sky's three-device check |
| `STABLECOIN_ANCHOR_FEE=on` | USDC sent from a person's older single wallet stays free. The business wallet does not need it. Nothing is charged until day 2 of part 3 |
| `WALLET_GAS_SPONSOR=operator` | No wallet transaction. The operator's SUI **address balance** pays the network fees, so put SUI there |
| `PASSKEY_RP_ID=splashz.xyz` | Uses the site's host. **Never change it later:** every wallet would be lost |
| `ANTHROPIC_API_KEY` | Zeke answers from his own sheet only. See part 7b |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The first staff sign-in fails |
| `OPERATOR_ALERT_WEBHOOK_URL`, `SEAL_ALERT_WEBHOOK_URL` | Alerts stay in the log |
| `CLIENT_IP_HEADER` or `TRUSTED_PROXY_HOPS` | Behind a proxy, all visitors share one rate limit, so one attacker can lock everybody out. App Platform: `CLIENT_IP_HEADER=do-connecting-ip`. Cloudflare in front of nginx: `TRUSTED_PROXY_HOPS=2` |
| `CUSTOMER_SELF_SIGNUP_ENABLED` | "Open an account" is refused for new people. Leave it empty while we test. Set it to `true` on the day we open |
| `FEATURE_ZKLOGIN`, `ZKLOGIN_GOOGLE_CLIENT_ID`, `ZKLOGIN_USER_SALT` | No "Continue with Google". Part 9 |

**Leave empty:** `SPLASH_CUSTODY_PACKAGE_ID`, `SPLASH_PAYOUT_DELEGATION_ID`,
`SPLASH_TEST_RECIPIENT_ADDRESS`, `SPLASH_FEE_ADDRESS_MAINNET`,
`OPERATOR_SUI_PRIVATE_KEY`, `FEATURE_SUBSCRIPTION_BILLING`.

Sky sends one secret, in a password manager: the NEAR Intents key.

## 6. Money in from other networks

| Route | State | Settings |
|---|---|---|
| USDC on Sui | Built. Test one small amount | none |
| Tron, Solana, Arbitrum (NEAR Intents) | Real mainnet, but no top-up through the site yet. NEAR has a temporary $100 minimum for USDT on Tron | `FUNDING_NEAR_INTENTS_ENABLED`, `NEAR_INTENTS_API_KEY` |
| BNB Chain | Real mainnet. $1 to $2 sent both ways on 22 December, outside the site | plus `FUNDING_NEAR_BSC_ENABLED` |
| Base, Ethereum | Quotes only | plus `FUNDING_NEAR_BASE_ENABLED`, `FUNDING_NEAR_ETHEREUM_ENABLED` |
| IDRX on Base | Real mainnet. One small change passed on 29 December, all the way to USDC on Sui, outside the site | plus `FUNDING_NEAR_BASE_ENABLED`, `FUNDING_IDRX_ENABLED` |
| MYRC on Arbitrum | Real mainnet. One small change passed on 29 December, all the way to USDC on Sui, outside the site | plus `FUNDING_MYRC_ENABLED` |

Keep a route off until one small real swap has gone through. The site refuses
a MYRC change that loses more than 2.5% against Bank Negara's rate, and an IDRX
change that loses more than 1.5%. The MYRC fix of 29 December is in PR 61: before
it, a second check at 1% refused every amount.

## 7. Database and timers

- [ ] Every migration, in order, on the new database: `npm run db:migrate:run`.
      Merge first, then migrate: a database that already has 0104 may skip 0099
      and 0100. **Migrate before you deploy:** every page checks the session against
      the tables of 0114 and 0115, and every passkey is read with the column of 0116,
      so nobody can sign in without them. Without 0117 the staff log loses every line, and
      each lost one sends a `staff_log_missing` alert.
- [ ] One restore drill (`docs/W1-BACKUPS.md`).
- [ ] Timers. Each call needs `Authorization: Bearer <CRON_SECRET>`:

| How often | `/api/cron/…` |
|---|---|
| 5 minutes | `wallet-signing`, `held-deposits` |
| 15 minutes | `wallet-watch`, `operator-outflows`, `governance-alerts`, `limit-changes` |
| Every hour | `spend-rule-alerts` |
| Every day | `sanctions-list`. After 48 hours without it, money is held |

A 502 from one of these is an alert. Leave the others off in this launch.

The Security button on the dashboard says "day and night" only while
`sanctions-list`, `governance-alerts` and `wallet-watch` really run. If one stops,
it says so to every customer.

### 7b. Zeke

Zeke reads and prepares. He never signs, sends or approves.

- [ ] An Anthropic account for the company, with its own key for production and a
      monthly spending limit set in their console. Put it in `ANTHROPIC_API_KEY`.
- [ ] Leave `ANTHROPIC_MODEL` empty. The default is in `lib/ai/model.ts`. The old
      default could be retired any day, so please do not copy an older value.
- [ ] Leave `OXWAL_CHAIN_MODE` and `OXWAL_FORCE_LOCAL` empty.
- [ ] `MEMWAL_*` is optional: it is what lets Zeke remember a business's
      preferences. Off is fine for the launch.
- Our privacy page already names Anthropic as the company that reads what
  people type to Zeke.
- [ ] Ask him five questions after the deploy: is my money safe, what does it
      cost, I lost my phone, how do I add money, am I ready for quantum computers.

### 7c. Protecting the site itself

- A passkey for `splashz.xyz` can also be asked for by any page on a subdomain.
  So never put anything we do not write ourselves on one: no landing-page tool,
  no help desk, no blog host, no old project. Point unused subdomains nowhere.
- `wallet-watch` compares everything a customer's wallet signs with what its
  owners approved on Splashz. If it finds a stranger it emails every owner and
  sends `wallet_unknown_send` to `OPERATOR_ALERT_WEBHOOK_URL`. Treat it as a
  break-in until shown otherwise.
- The security page says "A check by an outside firm: not done yet". When the
  report is out, put the firm and the link in `OUTSIDE_AUDIT` in
  `lib/security/status.ts`. Not before.
- Sui lists its audit firms on https://sui.io/security, and its monitoring help is
  for projects that ask: security@sui.io. It does not cover our contracts by
  itself. Worth one email from you.

## 8. The server, the database and attacks

This is your field, so change anything here that you know a better way for. The
result in each box is what matters. The commands are in
[`DEPLOY-DIGITALOCEAN.md`](DEPLOY-DIGITALOCEAN.md).

**App Platform or a Droplet: your call.** App Platform has less to protect: no SSH,
no nginx, and Cloudflare is built in. A Droplet also works, with the list below.
Either way, start clean with a new one. Do not reuse the old server.

### 8a. Flood protection (DDoS)

DigitalOcean stops the simple network floods by itself. It does **not** stop floods of
real web requests on a Droplet. Cloudflare does that.

- [ ] Move the domain's nameservers to Cloudflare. Copy **every** DNS record first.
      **Email forwarding at Namecheap stops when you do this**, so set up Cloudflare
      Email Routing at the same time and send a test to `support@splashz.xyz`.
- [ ] Turn on the orange cloud for `splashz.xyz`, with SSL mode **Full (strict)**.
- [ ] **Then** give the server a new address. The old one stays in public DNS history,
      and anyone who knows it can walk around Cloudflare.
- [ ] The server accepts web traffic from Cloudflare only. Best is Cloudflare Tunnel:
      no open web port at all. Second best is the DigitalOcean firewall with only
      Cloudflare's addresses, plus Authenticated Origin Pulls with our own certificate.
- [ ] One rate limit rule on `/api/auth/`. The free plan has one rule, Pro has two.
- [ ] Block `/api/cron/` from outside. The timers call it on the server itself.
- [ ] Put `/admin` and `/api/admin` behind Cloudflare Access, so staff pass one more check.
- [ ] Turn **off** Rocket Loader and Email Address Obfuscation. They change our pages,
      and our page policy blocks scripts we did not write. Cache only `/_next/static`.
- [ ] Know where **Under Attack mode** is. Use it only during an attack, because it can
      break calls that our own pages make. Try it once on the test site.
- [ ] Prove the visitor address is right: fail to sign in many times from one network.
      A second network must still be able to sign in.

### 8b. SSH and the server (Droplet)

- [ ] SSH with keys only. No passwords, no root login. Port 22 open only to your own
      address or VPN, never to the whole internet.
- [ ] Ubuntu 24.04, with automatic security updates on.
- [ ] The app runs as its own user with no admin rights, and listens on `127.0.0.1`
      only. The settings file is readable by that user alone (mode 600).
- [ ] nginx: `client_max_body_size 6m`. Company papers can be 5 MB each, and nginx
      refuses anything above 1 MB unless you say so. Add `limit_req` and `limit_conn`,
      and `server_tokens off`.
- [ ] From another machine, only the ports you mean to open answer. Never 3000 or 5432.

### 8c. The database

- [ ] DigitalOcean Managed PostgreSQL. Only the app is a trusted source.
- [ ] The app uses its own role, not `doadmin`. The connection ends in
      `sslmode=verify-full` with the CA file.
- [ ] The live site and the test site never share a database.
- [ ] Backups are kept for 7 days. Do one restore drill (`docs/W1-BACKUPS.md`), and keep
      an encrypted weekly copy somewhere else.

### 8d. The domain and the accounts

**The domain is as important as the keys.** A passkey works only on `splashz.xyz`.
Whoever takes the domain can ask our customers to sign. If the domain expires, nobody
can sign at all.

- [ ] Namecheap: locked, auto-renew on, paid for years ahead, owned by the company.
- [ ] Namecheap, Cloudflare, DigitalOcean, GitHub, AWS, Google, Resend and Anthropic:
      company accounts, two people with access, two-step login with an app or a key,
      never SMS.
- [ ] Add a CAA record that names only the certificate issuers we use.
- [ ] DMARC: check that the Resend mail passes, then move the policy to `quarantine`, and
      later `reject`.
- [ ] AWS: the app's key may only `kms:Sign` and `kms:GetPublicKey`, on that one key.
      CloudTrail on. See `docs/OPERATOR-KEY-ROTATION.md`.

### 8e. What the app already does

Please do not build these again: a strict page policy, HTTPS only, no framing, limits
on sign-in, sign-up, codes, uploads and every costly call, a same-site check on
changes, encrypted company papers, separate staff logins, a staff log that names who
changed what and that the database only adds to, and an alert when a wallet signs
something its owners did not approve on Splashz.

### 8f. Watching it

- [ ] A check from outside on `/api/health` every minute. It answers `{"ok":true}`, or
      503 when the database is gone. It rings both of you.
- [ ] Alerts for many 5xx answers, a full disk, and high CPU or memory.
- [ ] `OPERATOR_ALERT_WEBHOOK_URL` goes to a channel somebody reads at night.

### 8g. Before we open

- [ ] A load test on the **test** site, never the live one.
- [ ] An outside security test of the website and its API. The contract review does not
      cover them.

### 8h. If we are attacked

1. A flood: turn on Under Attack mode. Tell customers their money is safe in their own
   wallets. While the site is down, they cannot sign.
2. A break-in: change `CUSTOMER_SESSION_SECRET` and `ADMIN_SESSION_SECRET` first. That
   signs everybody out. Then follow `docs/OPERATOR-KEY-ROTATION.md`, part 4.
3. Save the logs before you clean the server.

## 9. Google sign-in on the live site (zkLogin)

The code is ready. It works on Sky's computer. The full guide, with every screen, is
[`SIGN-IN-GOOGLE-MICROSOFT.md`](SIGN-IN-GOOGLE-MICROSOFT.md).

- [ ] Use a company Google account, not a private one. First find out who owns the
      Google project behind the test site.
- [ ] Make a **new** client for the live site, with one return address:
      `https://splashz.xyz/login/zklogin/callback`. The test site keeps its own client
      and its own salt.
- [ ] Branding: home page, privacy policy, terms, and `splashz.xyz` as an authorised
      domain. Audience: **External**, then **Publish app**. Without this, only people in
      our own organisation can sign in.
- [ ] Settings: `FEATURE_ZKLOGIN=true`, `ZKLOGIN_GOOGLE_CLIENT_ID`, and a new
      `ZKLOGIN_USER_SALT`. **Neither can ever change** after the first person has signed
      in. Keep a copy of the salt with the other two in part 13.
- [ ] We do not use Google's client secret. Do not paste it anywhere.
- [ ] In the staff console, **Go-live**, the row "Google and Microsoft sign-in" is ready.
- [ ] Try one Gmail address and one company address.
- [ ] Microsoft works the same way, with its own client. It can come later.

Google only says who a person is. It moves no money. Payments still need a passkey.

**What happens after someone signs up:** they get a new business of their own, and fill in
the company check. They can look around, but no money moves until our staff approve the
company on the **KYB** page. So somebody must look there every day.
New people can join only when `CUSTOMER_SELF_SIGNUP_ENABLED` is `true` (part 5).

We tell customers to use the Google, Apple or Microsoft account their **company** gave
them, not a private one, and one account for each person.

## 10. Lost keys

Decided on 28 December: we never show a private key. A passkey has none to show, and
holding a copy would make us hold our customers' keys.

It is built. The code and the rules are in `docs/v2/backup-and-lost-keys.md` and
`docs/v2/sign-in-codes.md`.

- **Three keys.** The owner's own, a spare on another device, and a backup key that a
  lawyer, a CFO or a custodian keeps. The spare and the backup key cannot pay. The
  screens stay hidden until the contract that knows backup keys is published (part 1).
- **A lost key.** The owner says why under **Settings, Security**. Our staff check who
  they are on the **Lost keys** page. Then another owner, or the backup key, says yes,
  and the owner has 30 minutes to make a new passkey. The lost key signs nothing from
  the first minute, and the request itself moves no money.
- **Codes at sign-in.** Owners must have them, everybody else can. An owner sets them up
  the first time they sign in, with a code app on their phone. **When this goes live
  every owner is signed out once** and sets codes up, so tell them the day before.
- [ ] Somebody looks at the **Lost keys** page every day, as with the KYB page. They call
      the person on a number we already have, never one from the request.
- [ ] Somebody looks at the **Lost codes** page every day too. It is for a person who lost
      every device, the passkey and the recovery codes. Call them on a number we already
      have, and type the request number they read from their screen. They set new codes 24
      hours later, in the same browser. Staff can turn no codes off and see none.

## 11. The first customer, end to end

1. Two staff logins: one compliance, one operations. The staff log can only name a person
   who has their own login, and the shared one closes once both of you have a password.
2. Our own company signs up, with Sky and Sebastian as its two owners, and sends its
   documents. Sign-up is closed to everybody until then, us too: set
   `CUSTOMER_SELF_SIGNUP_ENABLED=true` for those few minutes, then empty it again.
3. Staff approve it (KYB page).
4. The owner who signed up opens **Wallet**, makes a passkey and opens the business
   account. The company shows in the staff list of step 5 only after this.
5. The governance multisig turns it on: **KYB, "Turn on approved accounts"**.
   The page makes the transaction and shows the commands. Up to 25 at once.
6. The other owner makes a passkey too. Then the first owner creates the wallet, both
   sign, and they save an own wallet.
7. Add 5 USDC, pay 1 USDC, withdraw 1 USDC. Withdrawing starts 24 hours after
   the wallet was approved.
8. Send 1 USDC from a wallet that is **not** saved. It must show as held.
9. Settings, Security: press "Stop the account". A payment must be refused. Then
   the owners lift it.
10. All of this passed? Then, and not before, open sign-up and tell people.

## 12. Not in this launch

- The screens for the auditor to ask for and open a record. The contract is
  ready; two people can grant one with a command until then.
- Batches, schedules, bank payouts, Treasury, invoices with documents.
- Error monitoring (for example Sentry): not built. Alerts go to the webhook.

## 13. Keep safe

`KYB_DOCUMENT_KEY` and, if Google sign-in is on, `ZKLOGIN_USER_SALT` can never be
made again. Later also `WITHDRAWAL_ACCOUNT_KEY` and
`FUNDING_SOURCE_FINGERPRINT_KEY`, for bank accounts. Keep a copy where the server
and the database backups are not.

## 14. Countries

The list is in `lib/compliance/company-check.ts`. Closed today: the United States,
Belarus, Cuba, Iran, North Korea, Myanmar, Russia, Syria, Cambodia and Israel.
Ukraine is open only to a company run fully from the United Kingdom, and staff
check that by hand. Others follow the UN, government and local government lists.
Sky asks the lawyer to read the list before launch, and says who reads it again
every month.
