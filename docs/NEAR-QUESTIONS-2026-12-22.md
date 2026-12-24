# Questions for NEAR Intents (22 Dec 2026)

Send to NEAR support, the Discord integrations channel, or the ambassador. Questions 1, 2, 3 and 4 block our build; the rest shape it.

---

Hi NEAR team,

We are building Splash, a stablecoin payments app for businesses in Southeast Asia. Each business holds USDC in its own Sui wallet. We use 1Click for money in (Tron, Arbitrum and BNB Chain to USDC on Sui) and are adding money out (USDC on Sui to a supplier's BNB Chain address). We also want to use the Confidential balance as a working account. A few questions before we go live in January:

**1. Tron minimum (blocking)**
Today every Tron USDT quote we request is refused with "Temporary swap limits: minimum swap amount is $100". That includes 99 and 100 USDT, to Sui USDC and to BNB Chain USDT, as dry quotes without an API key. BNB Chain USDT and USDC quote fine down to 0.10.
- How long will this limit last?
- Does it apply with a partner API key?
- Is it inclusive? 100 USDT exactly is refused too.
- What is the minimum per route once it is lifted?

**2. Passkey accounts and the Confidential balance (blocking)**
Our users sign with a passkey, so their intents account is the `0x…` account derived from a `webauthn` signer. Can that account hold a Confidential balance? Specifically, a quote with `depositType: INTENTS`, `recipientType: CONFIDENTIAL_INTENTS`, `refundType: INTENTS`, with recipient and refundTo set to the `0x…` account. Then `generate-intent` and `submit-intent` signed by the passkey. Is that the right sequence?

**3. Reading the Confidential balance (blocking)**
Can a `webauthn` signer sign the empty intent for `/v0/auth/authenticate` and then read `/v0/account/balances` with the session token? If not, how should we show and reconcile a private balance?

**4. Paying out from Confidential to BNB Chain (blocking)**
Can a Confidential balance pay out to a BNB Chain address? Which BNB Chain assets? Any minimum or maximum? Is `refundType: CONFIDENTIAL_INTENTS` supported for that payout, so a failed payout returns to the same private balance?

**5. Quote deadline**
For a Sui USDC to BNB Chain USDT quote with `dry: false`, we asked for deadlines 24 hours and 72 hours away. Both were accepted, but the `deadline` and `timeWhenInactive` returned were about 3 days later than we asked.
- Is the returned deadline the true one for the deposit address?
- What happens to a deposit that arrives after the time we asked for but before the returned deadline?
- What is the longest deadline you support?

We plan to stop sending at our own requested deadline and re-quote after it.

**6. Refunds to the origin chain**
For that same Sui to BNB Chain route with `refundType: ORIGIN_CHAIN` and refundTo set to the sender's Sui address: if the route fails or the deposit arrives late, how long after the deadline is the refund sent? Is any fee taken from it?

**7. Payout status: webhook or polling**
Is there a webhook for status changes? If not, what polling interval do you recommend for `/v0/status`, and how long after `SUCCESS` should a destination transaction hash be available?

**8. Partner key**
Is a 1Click partner key priced or limited per partner (rate limits, daily volume)? Can we ask for a higher limit, and how?

**9. BNB Chain asset ids**
The token list shows `nep141:bnb-0x55d3…7955.omdep.near` (USDT) and `nep141:bnb-0x8ac7…580d.omdep.near` (USDC), plus `nep245:v2_1.omni.hot.tg:56_…` twins marked DEPRECATED. Can you confirm the `omdep.near` ids are the ones to use going forward? Will a change be announced?

**10. Hackathon Confidential track**
Is an existing product eligible for the Confidential track if the Confidential work is new?

Thank you.

---

## What we checked ourselves on 22 Dec (dry quotes, no money moved)

| Route | Amount | Result |
|---|---|---|
| Tron USDT to Sui USDC | 0.10, 0.50, 1, 99, 100 | Refused: "Temporary swap limits: minimum swap amount is $100" |
| Tron USDT to BNB Chain USDT | 5 | Refused, same message |
| BNB Chain USDT to Sui USDC | 0.10, 0.50, 1 | Quoted (0.08, 0.48, 0.98 out) |
| Sui USDC to BNB Chain USDT | 0.10, 0.50, 1, 5 | Quoted (0.09, 0.49, 0.99, 4.99 out) |
| Sui USDC to BNB Chain USDC | 5 | Quoted (4.99 out) |
| Sui USDC to BNB Chain USDT, `dry: false`, 24 h and 72 h deadlines | 5 | Accepted with a deposit address; the deadline returned was about 3 days later than asked |
