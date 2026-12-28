# Codes at sign-in and trusted devices

Sky's decision, 28 December 2026: like Apple, and a must for owners. A new device needs a 6-digit code as well as the
password (or Google), and the devices a person trusts are asked once. Everybody who is not an owner chooses it for
themselves on the Security page.

It protects the sign-in only. A payment is still signed with a passkey, and a code never approves one.

## What counts as the second thing

| | Where it comes from | Good for |
| --- | --- | --- |
| Code app | Passwords on an iPhone, Google or Microsoft Authenticator (RFC 6238, 30 seconds) | sign-in, and changing the codes |
| Trusted device | "Get a code" on the Security page of a device they trust, five minutes, once | sign-in only |
| Passkey | the person's own, unless they told us it is lost | sign-in, and changing the codes |
| Recovery code | eight, written down when codes were turned on, each once | sign-in, and changing the codes |

## The rules (`lib/server/sign-in-codes.ts`)

- **An owner has no session without codes.** After the password or Google, an owner who has none gets the set-up as a step
  of the sign-in (`next: 'set_codes'`), and the first right code opens the session. A session an owner had from before, or
  a member made an owner today, ends at the next request, and they set codes up when they sign in again.
- An owner cannot turn codes off. They can move them to another code app.
- That set-up works only while the person has no codes, so a stolen password cannot move them to another phone.
- Turning on needs a sign-in from the last 15 minutes and one working code from the app. Every older session ends then.
- A sign-in waits 10 minutes and takes 5 tries. A person gets 10 wrong codes an hour, whichever sign-in they were for.
- While codes are on, every session names its device. Removing a device ends its session at the next request
  (`sessionCredentialIsCurrent` in `lib/auth/accounts.ts`).
- Trust ends after 90 days without use, and does not come back when codes are turned off and on again.
- A new device, a removed device, and codes turned on or off are sent to the person by email.

## Before it can be used

- **The database first.** `drizzle/0114_codes_and_trusted_devices.sql` has to be applied before this code runs: every
  session is checked against the new tables.
- **`KYB_DOCUMENT_KEY`** also protects the code apps' secrets. Without it the feature is not offered, and owners are not
  asked, because they could not finish. The launch settings (`LAUNCH_SCOPE=stablecoin`) refuse to start without the key. If
  the key is lost, the code apps stop working. Passkeys and recovery codes still do.
- **Every owner is signed out once** when this goes live, and sets codes up at the next sign-in. Tell them first.
- **Staff cannot turn codes off for somebody yet.** A person with no device, no passkey and no recovery code writes to
  Support, or another owner gives their new account its place back.

## Tests

`tests/sign-in-codes.test.mjs`.
