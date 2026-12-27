import type { Metadata } from 'next';

import LegalPage, { type Clause } from '@/components/legal/LegalPage';
import { FileArt } from '@/components/legal/PageArt';

const legalApproved = process.env.LEGAL_APPROVED === 'true';

export const metadata: Metadata = {
  title: 'Privacy policy | Splashz',
  description:
    'What Splashz collects to run business accounts, verify businesses and move payments, who it is shared with, what is written to a public blockchain and stays there, and how to reach us.',
  // Draft until counsel signs off: keep the page out of indexes.
  robots: legalApproved ? undefined : { index: false, follow: false },
};

/* `body` is the text that counts. `short` only helps the reader, and must never promise more than the text does. */
const CLAUSES: Clause[] = [
  {
    title: 'Who we are',
    short: 'We run splashz.xyz and decide how your data is used. A partner that does a regulated step answers for the data it collects.',
    body: (
      <>
        <p>
          Splashz (&ldquo;we&rdquo;) runs splashz.xyz, a payments platform that lets businesses pay
          suppliers and get paid in stablecoins on the Sui blockchain. We are the controller of the
          personal data described in this policy. Where a partner carries out a regulated step, such as
          buying or selling stablecoins for local currency, that partner is the controller of the data
          it collects and handles it under its own privacy notice.
        </p>
      </>
    ),
  },
  {
    title: 'Which service this covers',
    short: 'This covers the website and your dashboard. Parts marked as test use tokens that are worth nothing.',
    body: (
      <>
        <p>
          This policy covers splashz.xyz and the Splashz dashboard. Splashz is in early access. Features
          marked as test or demo run on the Sui test network, where tokens have no monetary value. Do
          not send real money through a feature marked as test.
        </p>
      </>
    ),
  },
  {
    title: 'What we collect',
    short: 'We keep what we need to open your account, check your business and carry out payments. We never see your Google password, your passkey’s private key or your card number.',
    body: (
      <>
        <h3>Your account</h3>
        <p>
          Your name, email address and the business you belong to. If you sign up with an email address
          and password, we store a one-way hash of the password, never the password itself. We also
          record your role in the business and the invitations you send or accept.
        </p>

        <h3>When you write to us</h3>
        <p>
          If you send us a message from our website, we receive your name, work email, company, country
          and what you wrote, as an email. We use them only to answer you.
        </p>

        <h3>Sign-in with Google (zkLogin)</h3>
        <p>
          When you sign in with Google, Google returns an identity token to your browser and your
          browser sends it to us. From that token we read and store your email address, the issuer, the
          subject identifier Google assigns you, and the audience (our client identifier). We derive a
          Sui blockchain address from those values plus a secret salt, and store it so an approval can
          later be attributed to a named person. We never receive your Google password.
        </p>
        <p>
          zkLogin keeps your Google account private from the blockchain: an observer of the chain sees
          an address, not an email. It does not keep it private from us. Our server verifies the token,
          so we see and store your email address.
        </p>

        <h3>Passkeys</h3>
        <p>
          If you register a passkey we store its public key, its credential identifier, the domain it
          was registered for, and when it was created, last used and revoked. The private key is
          created by your device and never leaves it, so we cannot use your passkey and cannot recover
          it for you.
        </p>

        <h3>Business verification (KYB)</h3>
        <p>
          Before any money can move, we verify the business. We collect the legal name, registration
          number, country and address of the business, details of its directors and owners, documents
          that prove those details, and a declaration of where the business&rsquo;s funds come from.
          Identity checks on directors and owners, including document and liveness checks, are carried
          out by our verification provider.
        </p>

        <h3>Payments and records</h3>
        <p>
          Payment instructions and their status, amounts and currencies, recipients and supplier
          details you enter, wallet addresses, approvals you give, invoices, bills, receipts and
          supporting documents you upload, and support messages you send us. Where you enter another
          person&rsquo;s details, such as a supplier or a recipient, you are responsible for having a
          basis to share them with us.
        </p>

        <h3>Adding and withdrawing money through partners</h3>
        <p>
          When you add money with a card or bank transfer, or withdraw to a bank account, the payment
          happens inside a partner&rsquo;s own window. We pass the partner the details needed to send
          the stablecoins to your business wallet, such as the wallet address, the network, the
          currency and an order reference. The partner collects your payment details and runs its own
          identity checks. We receive the order&rsquo;s status and amounts back, not your card number.
        </p>

        <h3>The assistant</h3>
        <p>
          If you use the in-product assistant, the questions you ask and the account context needed to
          answer them are processed by our AI model provider to produce a reply.
        </p>

        <h3>Technical data</h3>
        <p>
          A session cookie that keeps you signed in, plus ordinary server logs: IP address, request
          time and path, user agent and errors. We use these to keep the service running and to
          investigate abuse. We do not use advertising cookies and we do not run third-party
          advertising trackers. We do not write your raw sign-in identifiers to our logs; where a log
          needs to tell accounts apart it records a shortened hash instead.
        </p>
      </>
    ),
  },
  {
    title: 'What is permanent, and why that matters',
    short: 'What goes on the blockchain stays there for good, and anyone can read it. Documents are encrypted before they are stored.',
    body: (
      <>
        <p>
          Payments move on the Sui blockchain, and some records are anchored to it so they cannot be
          altered later. Anything written to a public blockchain is <strong>permanent and publicly
          readable, and we cannot delete or change it</strong>. That is what makes the record
          trustworthy, and it is also a disclosure that cannot be undone, so we keep what goes there
          narrow.
        </p>
        <p>
          On the blockchain: payment amounts and currencies, wallet addresses, timestamps, a hash of a
          record, and a pointer to encrypted storage. Documents are encrypted before they are stored,
          and the key to read them is split across several independent key servers, so the contents
          are not public even though the pointer is.
        </p>
        <p>
          Not on the blockchain: your name, your email address, your passkey, your business
          verification documents, your uploaded files or your support messages.
        </p>
        <p>
          A blockchain address is pseudonymous, not anonymous. Anyone who learns that an address
          belongs to your business can read everything that address has done.
        </p>
      </>
    ),
  },
  {
    title: 'Why we are allowed to use it',
    short: 'We use your data to run your account, to follow the law, to keep the service safe, or because you said yes.',
    body: (
      <>
        <ul>
          <li><strong>To perform our contract with you:</strong> running your account and carrying out instructions you give.</li>
          <li><strong>Legal obligation:</strong> record-keeping, business verification, sanctions screening and other financial-crime checks.</li>
          <li><strong>Legitimate interests:</strong> keeping the service available, preventing fraud and abuse, and improving what we build. We balance these against your interests.</li>
          <li><strong>Consent:</strong> where we ask for it, and which you can withdraw.</li>
        </ul>
      </>
    ),
  },
  {
    title: 'Who we share it with',
    short: 'Each provider gets only what its job needs. We don’t sell your data, and we don’t share it for ads.',
    body: (
      <>
        <p>We share personal data only as far as each purpose needs:</p>
        <ul>
          <li><strong>Verification provider</strong> (Sumsub): business verification and identity checks on directors and owners.</li>
          <li><strong>Payment partners</strong> such as Transak, for buying stablecoins with local money or selling them back to a bank account. Each partner handles your data under its own terms and privacy notice.</li>
          <li><strong>Sanctions screening</strong> (Chainalysis): checking wallet addresses before money is sent to them.</li>
          <li><strong>Messaging</strong>: email delivery (Resend) and, if you switch it on, approval codes by WhatsApp or SMS (Twilio).</li>
          <li><strong>Sign-in</strong>: Google, if you choose to sign in with it.</li>
          <li><strong>AI model provider</strong> (Anthropic): only when you use the assistant.</li>
          <li><strong>Storage and conversion networks</strong>: encrypted documents are stored on Walrus, and conversions between tokens and networks may be routed through NEAR Intents. These receive wallet addresses and amounts, not your name or email.</li>
          <li><strong>Hosting and infrastructure providers</strong>, under contract and only on our instructions.</li>
          <li><strong>Authorities</strong>, where the law requires it; <strong>professional advisers</strong>, under a duty of confidentiality; and a <strong>successor entity</strong>, if the business is transferred.</li>
        </ul>
        <p>
          <strong>We do not sell personal data, and we do not share it for third-party advertising.</strong>
        </p>
      </>
    ),
  },
  {
    title: 'Where it goes',
    short: 'Our servers are in Singapore. Some providers work in other countries, and a public blockchain is copied all over the world.',
    body: (
      <>
        <p>
          Our infrastructure is hosted in Singapore. Some of the providers above process data in other
          countries, including the United States and the European Union. A public blockchain is copied
          worldwide by design, so anything written to it is transferred internationally and cannot be
          recalled. Where we transfer other personal data across borders we use contractual protections
          appropriate to the destination.
        </p>
      </>
    ),
  },
  {
    title: 'How long we keep it',
    short: 'We keep records while your account is open, then for as long as the law asks. What is on the blockchain stays for good.',
    body: (
      <>
        <p>
          Account, verification and transaction records: for the life of the account, then for as long
          as financial record-keeping and anti-money-laundering rules require, typically seven years.
          Server logs: a short rolling period. Records written to a public blockchain: permanently,
          because they cannot be removed. Data in features marked as test or demo may be deleted at any
          time without notice.
        </p>
      </>
    ),
  },
  {
    title: 'Your rights',
    short: 'You can ask to see, correct, move or delete your data. We can’t delete what is on the blockchain, or what the law makes us keep.',
    body: (
      <>
        <p>
          Subject to local law, including Malaysia&rsquo;s Personal Data Protection Act 2010, you may
          ask us for a copy of your data, ask us to correct it, ask us to delete it, object to or
          restrict a use, ask for portability, or withdraw a consent. Write to the address in section
          12 and we will respond within the period the applicable law allows.
        </p>
        <p>
          Two limits. We cannot delete what is written to a public blockchain, for the reason in
          section 4. And we cannot delete records the law requires us to keep; in that case we restrict
          them instead of erasing them.
        </p>
      </>
    ),
  },
  {
    title: 'Keeping it safe',
    short: 'Documents are encrypted and access is limited. If something goes wrong that affects your rights, we tell you.',
    body: (
      <>
        <p>
          Access to production data is restricted and authenticated. Sensitive documents are encrypted
          before storage, and no single key server can read them alone. The authority to move money is
          separated from the authority to approve it, and both are recorded against the person who
          used them.
        </p>
        <p>
          No system is perfectly secure. If a breach affects your rights we will tell you and the
          relevant regulator as the law requires.
        </p>
      </>
    ),
  },
  {
    title: 'Children',
    short: 'Splashz is for businesses. It is not for anyone under 18.',
    body: (
      <>
        <p>
          Splashz is a business product and is not directed at children. We do not knowingly collect
          data from anyone under 18. If you believe a child has given us data, contact us and we will
          delete it.
        </p>
      </>
    ),
  },
  {
    title: 'Contact and changes',
    short: 'Write to us with any question. If we change something that matters to you, we tell you.',
    body: (
      <>
        <p>
          Questions, or to use any of your rights: <a href="mailto:privacy@splashz.xyz">privacy@splashz.xyz</a>.
          You also have the right to complain to your local data protection authority.
        </p>
        <p>
          If we change this policy we will update the date at the top of this page, and we will tell
          you directly if the change materially affects your rights.
        </p>
      </>
    ),
  },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro="What we collect, why we collect it, who we share it with, what becomes permanent because it is written to a public blockchain, and how to ask us to delete the rest."
      updated="22 December 2026"
      draft={!legalApproved && process.env.NODE_ENV !== 'production'}
      art={<FileArt />}
      clauses={CLAUSES}
    />
  );
}
