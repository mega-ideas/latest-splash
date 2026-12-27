# Continue with Google and Continue with Microsoft

For Sky. The code is ready. The buttons stay hidden until you do the steps
below. You can do Google only, Microsoft only, or both.

Console steps checked against Google's and Microsoft's own help pages on
27 December 2026. If a screen looks different, look for the same words.

## What people get

| Button | Who it is for |
|---|---|
| Continue with Google | Gmail, or a company email on Google Workspace |
| Continue with Microsoft | Outlook, Hotmail, or a company email on Microsoft 365 |
| The form (email and password) | Any other company email |

Signing in only says who a person is. It gives no rights. Wallets are still
approved with a passkey, the same as today.

## Before you start

**Start with your own computer.** You do not need a live address for that. The
live site and the test site come later, with the same steps and their own
client.

| Place | Return address to paste |
|---|---|
| Your own computer (do this first) | `http://localhost:3000/login/zklogin/callback` |
| Test site | `https://v2.splashz.xyz/login/zklogin/callback` |
| Live site | `https://splashz.xyz/login/zklogin/callback` |

Copy them exactly, with no slash at the end. `v1.splashz.xyz` sends people on to
`splashz.xyz`, so `splashz.xyz` is the one to use.

Make **one client for each place**. Never share one between them. The test site
already has a Google client and a salt: keep both as they are.

The database change `0104_sign_in_without_address` must be run once on each
server by an engineer (`npm run db:migrate:run`). On Sky's computer it is done.
Without it Microsoft sign-in stops with "could not be recorded".

## Part 0. Company accounts

The accounts should belong to the company, not to one person: whoever owns them
can change or remove the sign-in. You do not need to buy anything for this.

First ask who owns the Google project behind the test site. If it is already a
company account, use that one and skip step 2.

1. **Make a company address.** The domain already forwards email at Namecheap.
   Log in there, open **Domain List**, press **Manage** next to `splashz.xyz`,
   open the **Domain** tab, go down to **Redirect Email**, press **Add
   Forwarder**. Alias: `accounts`. Forward to: your own email. Add it a second
   time for your co-founder. It can take about an hour to start. Send it a test
   email from a different address.
2. **Google account.** Open <https://accounts.google.com>, press **Create
   account**, then **For my personal use**. Fill in the name, then press **Use
   your existing email** and type `accounts@splashz.xyz`. Google sends a code to
   it. Then turn on **2-Step Verification**: Google Cloud does not open without
   it.
3. **Microsoft account** (only for Part 2). Open <https://signup.live.com> and use
   the same address. Then open <https://azure.microsoft.com/free> with it and
   make the free Azure account. Microsoft asks for a phone number and a real
   debit or credit card to check who you are. It says the card is not charged
   unless you move to a paid plan, but a small temporary hold can show. Without
   this step you cannot register an app.

## Part 1. Google

1. Open <https://console.cloud.google.com> and make a project (or pick yours).
2. Open the menu, then **Google Auth Platform**. If it says it is not set up,
   press **Get started** and follow the questions.
3. **Branding**. App name `Splashz`, and the support email. For your own computer
   that is enough. For the live site also fill in the home page
   (`https://splashz.xyz`), the privacy policy (`https://splashz.xyz/privacy-policy`)
   and the terms (`https://splashz.xyz/terms-of-service`), and add `splashz.xyz`
   under **Authorised domains**. Save. Until Google has verified the brand, people
   see the domain and not the name.
4. **Audience**. Choose **External**. For your own computer you can stop there.
   For the live site press **Publish app**, so the status says **In production**.
5. **Clients**, then **Create client**.
   - Application type: **Web application**.
   - Name: for example `Splashz live`.
   - Under **Authorized redirect URIs** press **Add URI** and paste the return
     address for this place. Leave **Authorized JavaScript origins** empty.
   - Press **Create**.
6. Copy the **Client ID**. It ends in `.apps.googleusercontent.com`.
   There is also a client secret. **We do not use it. Do not paste it anywhere.**

Google says a change can take from 5 minutes to a few hours to work.

### The salt (Google only)

Google sign-in also needs one secret number that only you have. It is called the
salt. Make it yourself, on your own computer:

1. Press the Windows key, type `PowerShell`, open it.
2. Paste this one line and press Enter:

```powershell
$b = New-Object byte[] 17; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $b[16] = 0; ([bigint]::new($b)).ToString() | Set-Clipboard
```

3. Nothing shows on the screen. The number, about 38 digits, is now copied. Paste
   it (Ctrl+V) into your password manager and after `ZKLOGIN_USER_SALT=`.
4. Close the window.

Rules for the salt:

- **It can never change** after the first person has signed in with Google. Each
  person's Sui address is made from it. If it changes, those people can no
  longer sign in with Google.
- If you lose it, nobody can get it back. Keep it like a password.
- Make a different one for each place the app runs.
- Do not send it in chat or email.
- **If a server already has a salt, keep that one.** Do not make a new one.

## Part 2. Microsoft

1. Open <https://entra.microsoft.com> and sign in with the company account. The
   account needs the role **Application Developer** or higher.
2. Go to **Entra ID**, then **App registrations**, then **New registration**.
   - Name: `Splashz` (people see this name).
   - Supported account types: **Any Entra ID Tenant + Personal Microsoft
     accounts**. This matters: any other choice shuts out Outlook and Hotmail,
     or other companies.
   - Press **Register**.
3. On **Overview**, copy the **Application (client) ID**. It is 32 letters and
   digits in five groups.
4. **Authentication**. On the tab **Redirect URI configuration** press **Add
   Redirect URI**, pick **Web**, paste the return address for this place, and tick
   **ID tokens (used for implicit and hybrid flows)**. Leave **Access tokens**
   empty. Press **Configure**.
   - If the tick box is not on that screen, look for **Implicit grant and hybrid
     flows** on the same Authentication page, tick it there, and press **Save**.
   - Older screens say **Add a platform** in place of **Add Redirect URI**.
5. **Token configuration**, then **Add optional claim**, then **ID**. Tick
   **email**, and **xms_edov** if it is in the list. Press **Add**.
6. If `xms_edov` was not in the list, open **Manifest**, find `optionalClaims`
   and make its `idToken` part look like this, then **Save**:

```json
"idToken": [
  { "name": "email", "essential": false },
  { "name": "xms_edov", "essential": false }
]
```

You do not need a client secret or a certificate.

**Never change the Microsoft client ID later.** Microsoft gives each person a
different number for each client, so with a new one everybody looks like a
stranger and is refused.

### Why `xms_edov` matters

An admin of any Microsoft company account can type any email address for their
people, even one that belongs to someone else. `xms_edov` is Microsoft saying
"this company has proven it owns that address". We let a company email in only
with that proof. Without step 5 or 6, every company account on Microsoft 365 is
refused and told to use email and password. Outlook and Hotmail still work.

Two things you may hear from customers:

- "It says my admin must approve." Some companies block apps from publishers
  Microsoft has not verified. Their admin can allow it, or you can do
  Microsoft's **publisher verification** later. It is not needed to start.
- "It says Microsoft could not confirm that our company owns this email
  address." Their admin has not proven the domain with Microsoft. They use the
  form with email and password.

## Part 3. The lines to add on the server

Add only the lines for what you set up. On your own computer they go in
`.env.local`. On the live server they go where the other settings are.

```
FEATURE_ZKLOGIN=true
ZKLOGIN_GOOGLE_CLIENT_ID=      (from Part 1, step 6)
ZKLOGIN_USER_SALT=             (your long number, Google only)
ZKLOGIN_MICROSOFT_CLIENT_ID=   (from Part 2, step 3)
```

On the live site, one more line decides whether **new** people may open an
account by themselves. It is the same line the password form already uses:

```
CUSTOMER_SELF_SIGNUP_ENABLED=true
```

Without it, people who already have an account can sign in with the buttons, and
new people are told that the Splashz team opens new accounts.

Then restart the app. On a live server the app does not start if one of these
lines is missing, and the message names the line.

## Part 4. Check that it works

1. In the staff console open **Go-live**. The row **Google and Microsoft
   sign-in** must be ready, and it shows the return address. Compare it letter
   by letter with the one in the two consoles.
2. Open `/login` and `/signup`. You see the buttons you set up.
3. On `/signup`, use an address that has no account yet. You land on Account
   setup, with a new business of your own. It asks for the company name, the
   registration number and the country, then for the company papers. No money
   moves until a staff member approves the company on the **KYB** page.
4. Sign out. On `/login`, use the same button. You are in the same account.
5. Try a Gmail address, a Google Workspace address, an Outlook address and a
   Microsoft 365 company address, if you have them.

### If it does not work

| What you see | What to do |
|---|---|
| No buttons | `FEATURE_ZKLOGIN` is not `true`, or a line is missing. The Go-live row says which |
| Google says `redirect_uri_mismatch` | The return address in Google is not exactly the same. Watch for `http` or `https` and a slash at the end |
| Microsoft says `AADSTS50011` | The same, in Microsoft |
| Microsoft says `AADSTS700054` | **ID tokens** is not ticked (Part 2, step 4) |
| "There is no Splashz account for this email yet" | They used `/login`. New people start on `/signup` |
| "New business accounts are opened by the Splashz team" | `CUSTOMER_SELF_SIGNUP_ENABLED` is not `true` |
| "a different Google account" or "a different Microsoft account" | This email already signs in with another account. It is refused on purpose. Ask an engineer, do not work around it |
| "does not run this mailbox" or similar | A Gmail or Outlook account that only uses a company address as its name. They use email and password |
| "could not be recorded" | The database change was not run, or the salt changed |

## How accounts are joined

- One email address is one account.
- If a person already has a password and has confirmed their email, Google or
  Microsoft opens the **same** account, and the password still works.
- If someone registered an address and **never confirmed it**, the real owner of
  the mailbox gets the account. The old password, its passkeys and its open
  sessions stop working, and the person is told.
- After the first time, an email stays with that one Google or Microsoft
  account. Another one with the same address is refused.

## Where this was checked

Google: [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
[verify the token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token),
[clients](https://support.google.com/cloud/answer/15549257),
[audience](https://support.google.com/cloud/answer/15549945),
[branding](https://support.google.com/cloud/answer/15549049).

Microsoft: [register an app](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app),
[return address rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url),
[optional claims](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims),
[list of optional claims](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference),
[publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview).
