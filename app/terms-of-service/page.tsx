import type { Metadata } from 'next';

import LegalPage, { type Clause } from '@/components/legal/LegalPage';
import { TermsArt } from '@/components/legal/PageArt';

const legalApproved = process.env.LEGAL_APPROVED === 'true';

export const metadata: Metadata = {
  title: 'Terms of service | Splashz',
  description:
    'The terms for using Splashz: who may use it, business verification, how approvals and wallets work, partners for adding and withdrawing money, fees, and the limits of what we promise.',
  // Draft until counsel signs off: keep the page out of indexes.
  robots: legalApproved ? undefined : { index: false, follow: false },
};

/* `body` is the text that counts. `short` only helps the reader, and must never promise more than the text does. */
const CLAUSES: Clause[] = [
  {
    title: 'These terms',
    short: 'Using Splashz means you agree to this page. If you sign up for a company, you speak for that company.',
    body: (
      <>
        <p>
          These terms are an agreement between you and Splashz (&ldquo;we&rdquo;). By creating an
          account or using the service you accept them. If you accept on behalf of a company, you
          confirm you are authorised to bind it, and &ldquo;you&rdquo; means that company.
        </p>
      </>
    ),
  },
  {
    title: 'What Splashz is',
    short: 'Splashz is software. The money stays in your business’s own wallet, and moves only with the approvals you set. Test features use tokens that are worth nothing.',
    body: (
      <>
        <p>
          Splashz is software that lets businesses pay suppliers and get paid in stablecoins, such as
          USDC, on the Sui blockchain. Each business has its own wallet, controlled by the people the
          business authorises. Splashz does not hold your money, and Splashz cannot move it without the
          approvals your business has set.
        </p>
        <p>
          Splashz is in early access. Features marked as test or demo run on the Sui test network. Test
          tokens have no monetary value and cannot be exchanged for anything. We may reset, change or
          delete test features and their data at any time, without notice.
        </p>
      </>
    ),
  },
  {
    title: 'Our regulatory position',
    short: 'We don’t take deposits, hold your money or swap it for local currency. A partner does the regulated steps.',
    body: (
      <>
        <p>
          Splashz provides software. It does not take deposits, does not hold customer money, and does
          not itself exchange stablecoins for local currency. Where a step in a payment is a regulated
          activity, such as buying stablecoins with local money or selling them back to a bank account,
          a partner performs it under its own regulatory permissions, its own terms and its own checks.
        </p>
        <p>
          Nothing here is an offer of a regulated financial service by Splashz, and nothing on this
          site is financial, tax, accounting or legal advice.
        </p>
      </>
    ),
  },
  {
    title: 'Who may use it',
    short: 'You must be 18 or older and act for a business we are allowed to serve.',
    body: (
      <>
        <p>
          Splashz is for businesses. You must be at least 18, acting for a business, and not subject to
          sanctions or located in a country we cannot serve. We may refuse or withdraw access at our
          discretion, including where a partner or a check requires it.
        </p>
        <p>
          You may not use Splashz for illegal goods or services, gambling, weapons, adult content,
          unregistered money services, or any business that a partner or the law does not allow us to
          serve.
        </p>
      </>
    ),
  },
  {
    title: 'Business verification',
    short: 'We check your business before any money moves. Tell us the truth, and tell us when something changes.',
    body: (
      <>
        <p>
          No money moves until your business passes verification (KYB). You agree to give accurate,
          complete and current information about the business, its directors and its owners, and a
          true declaration of where its funds come from, and to tell us promptly when any of it
          changes. We may ask for more information at any time, and may pause payments until we have
          it.
        </p>
      </>
    ),
  },
  {
    title: 'Accounts, roles and approvals',
    short: 'What you can do depends on the role your business gives you. Don’t work around a second approval. We can’t recover a lost passkey.',
    body: (
      <>
        <p>
          Signing up gives you an identity. It does not, by itself, let you do anything. Authority comes
          from a role in a business, granted by that business. Roles differ in what they permit, and
          some permit money to move.
        </p>
        <p>
          Where your business requires a second person to approve a payment, you must not try to get
          around that, including by using another person&rsquo;s sign-in or by holding two roles meant
          for two people.
        </p>
        <p>
          You are responsible for everything done under your account and for keeping your sign-in, your
          passkeys and your devices secure. A passkey&rsquo;s private key is held by your device, not by
          us: if you lose every registered device you may lose access, and we cannot recover it for
          you. Tell us promptly if you suspect unauthorised use.
        </p>
      </>
    ),
  },
  {
    title: 'Adding and withdrawing money',
    short: 'Card and bank steps happen with a partner, on its own terms, fees and checks. Money goes out only to a bank account in your business’s name.',
    body: (
      <>
        <p>
          You can add money with a card, bank transfer or other local method, and withdraw to a bank
          account, through payment partners such as Transak. These happen inside the partner&rsquo;s
          own window and under the partner&rsquo;s own terms, privacy notice and identity checks, which
          you accept when you use them. The partner decides whether to accept an order, and sets its own
          rates, fees, limits and timing.
        </p>
        <p>
          Where we show quotes from more than one partner, we show the one that gives you the most by
          default, and you may choose another. A quote is valid only for the time shown. Stablecoins you
          buy are delivered to your business&rsquo;s own wallet. Withdrawals are paid only to a bank
          account in the name of your business.
        </p>
      </>
    ),
  },
  {
    title: 'Payments, fees and settlement',
    short: 'You see the fees and what the other side gets before you confirm. After that we can’t undo it, so check the address first.',
    body: (
      <>
        <p>
          When you submit a payment you are asking us to prepare it for your business&rsquo;s approval.
          It is not accepted until the product shows it as accepted, and it may be delayed or refused
          where a check, a partner or the law requires.
        </p>
        <p>
          We show our fee, any partner or network fee, and the amount the recipient gets before you
          confirm. Rates shown before you confirm are indicative unless the product says the rate is
          held at the moment you confirm.
        </p>
        <p>
          A blockchain transaction, once confirmed, cannot be reversed by us. Check the destination
          before you confirm. Sending to a wrong or unrecoverable address is not something we can undo.
        </p>
        <p>
          Stablecoins are issued by third parties, not by Splashz. Their value depends on their issuer,
          and Splashz does not guarantee that any stablecoin will hold its price.
        </p>
      </>
    ),
  },
  {
    title: 'Acceptable use',
    short: 'Don’t break the law, pretend to be someone else or attack the service. If you find a weak spot, tell us first.',
    body: (
      <>
        <p>You must not:</p>
        <ul>
          <li>break the law, or use the service to launder money, finance terrorism or evade sanctions;</li>
          <li>impersonate anyone, or give information you know to be false;</li>
          <li>probe, scan, overload or try to gain unauthorised access to the service or its infrastructure;</li>
          <li>reverse engineer, scrape at scale or resell the service without our written agreement;</li>
          <li>upload malware, or content you have no right to share.</li>
        </ul>
        <p>
          Good-faith security research is welcome. Report what you find to the address in section 15
          instead of disclosing it publicly, and do not access, change or copy other people&rsquo;s
          data while testing.
        </p>
      </>
    ),
  },
  {
    title: 'Your content',
    short: 'What you upload stays yours. You let us store it and show it, so we can run the service.',
    body: (
      <>
        <p>
          You keep ownership of what you upload. You give us the permission we need to host, process
          and display it to run the service for you. You confirm you have the right to give us the data
          you provide, including anyone else&rsquo;s details you enter.
        </p>
      </>
    ),
  },
  {
    title: 'Our intellectual property',
    short: 'The service belongs to us and the companies we license from. You may use it, but not resell it.',
    body: (
      <>
        <p>
          The service, its interface and its content are owned by Splashz or the companies that license
          them to us. These terms give you a limited, non-exclusive, non-transferable, revocable right
          to use the service. Where a component is published under an open-source license, that license
          governs it.
        </p>
      </>
    ),
  },
  {
    title: 'Availability',
    short: 'We work to stay open all the time, but we can’t promise it.',
    body: (
      <>
        <p>
          We work to keep Splashz available but do not promise it will always be. It may be unavailable
          for maintenance, a partner outage, or congestion on the blockchain, and test networks may be
          reset by their operators at any time.
        </p>
      </>
    ),
  },
  {
    title: 'Disclaimers and liability',
    short: 'The service comes as it is. There is a limit to what we could owe you, except where the law says otherwise.',
    body: (
      <>
        <p>
          To the fullest extent the law allows, the service is provided &ldquo;as is&rdquo; and
          &ldquo;as available&rdquo;, without warranties of any kind, express or implied, including
          merchantability, fitness for a particular purpose and non-infringement.
        </p>
        <p>
          To the fullest extent the law allows, we are not liable for indirect, incidental, special,
          consequential or punitive damages, nor for lost profits, revenue, goodwill or data. We are not
          liable for the acts of payment partners, stablecoin issuers or blockchain networks. Our total
          liability arising out of or relating to the service is limited to the greater of the fees you
          paid us in the three months before the claim, or USD 100.
        </p>
        <p>
          Nothing in these terms limits liability that cannot be limited by law, including for fraud,
          fraudulent misrepresentation, or death or personal injury caused by negligence.
        </p>
      </>
    ),
  },
  {
    title: 'Indemnity, suspension and ending',
    short: 'You can leave at any time, and your wallet stays yours. We can stop your access if these terms are broken.',
    body: (
      <>
        <p>
          You will indemnify us against claims arising from your breach of these terms, your misuse of
          the service, or your infringement of someone else&rsquo;s rights.
        </p>
        <p>
          You may stop using the service at any time. Your wallet stays yours, and you can move what is
          in it. We may suspend or end your access where you breach these terms, where we are required
          to, or where we reasonably suspect fraud or a security risk. Sections that by their nature
          should survive, such as ownership, disclaimers, liability, indemnity and governing law,
          survive.
        </p>
      </>
    ),
  },
  {
    title: 'Governing law, changes and contact',
    short: 'The law of Malaysia applies. We tell you before an important change takes effect.',
    body: (
      <>
        <p>
          These terms are governed by the laws of Malaysia, and the courts of Malaysia have exclusive
          jurisdiction, without affecting any mandatory protection the law where you are gives you.
        </p>
        <p>
          We may change these terms. We will update the date at the top of this page and, for a
          material change, tell you before it takes effect. Continuing to use the service after that
          means you accept the change.
        </p>
        <p>
          Contact: <a href="mailto:legal@splashz.xyz">legal@splashz.xyz</a>. Security reports:{' '}
          <a href="mailto:security@splashz.xyz">security@splashz.xyz</a>. How we handle personal data
          is described in our <a href="/privacy-policy">privacy policy</a>.
        </p>
      </>
    ),
  },
];

export default function TermsOfServicePage() {
  return (
    <LegalPage
      title="Terms of service"
      intro="Who may use Splashz, how business verification, approvals and wallets work, how partners handle adding and withdrawing money, and the limits of what we promise."
      updated="22 December 2026"
      draft={!legalApproved && process.env.NODE_ENV !== 'production'}
      art={<TermsArt />}
      clauses={CLAUSES}
    />
  );
}
