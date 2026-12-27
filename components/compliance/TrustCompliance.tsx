import Link from 'next/link';
import { Check, X } from 'lucide-react';

import { ApproveArt, CheckArt, DeskArt, FreezeArt, LimitArt, OursArt, PaidArt, PostArt, PrepareArt, ReceiptArt, SecondArt, SiteArt, SpareArt, TwoKeysArt, YoursArt } from '@/components/legal/PageArt';
import { BRAND } from '@/content/brand';

/*
 * The trust page, told like a short presentation: one idea in each part, and a
 * drawing for each (Sky, 26 Dec 2026). Every line is a fact from SECURITY.md,
 * the contracts or the code. When one of them changes, change the line here;
 * when something in "What isn't finished yet" is done, take its row out.
 */
const CAN = [
  'Carry out a payment your owners approved',
  'Pay the Sui network cost for your wallet, up to a daily cap',
  'Stop the payments that run through Splashz, when the rules require it',
  'See the payment details you type in, because the service needs them',
  'Change our payment contracts, after your owners get 24 hours’ notice',
];
const CANT = [
  'Start or approve a payment for you',
  'Change who gets paid, or pay more than you approved',
  'Use an approval after it runs out',
  'Lock your wallet or take money from it: only your owners hold its keys',
  'Undo a payment once it is final',
];

const CHECKS = [
  ['The company', 'Its legal name, registration number and address.'],
  ['The people behind it', 'Directors and owners prove who they are.'],
  ['Where the money comes from', 'You declare the source of the business’s funds.'],
  ['Each wallet you pay', 'We check the address against sanctions lists first. If no answer comes back, it isn’t paid.'],
];

const RECEIPT = [
  [
    ['Who paid, and who was paid', 'Your business and theirs, by name.'],
    ['The amounts', 'What you sent, and our fee.'],
    ['Who said yes', 'Which owners approved it, and when.'],
  ],
  [
    ['The Sui transaction', 'Public, so anyone can check it.'],
    ['Your documents', 'Stored encrypted. Only people you allow can open them.'],
    ['One link to share', 'It works for 30 days. You can switch it off sooner.'],
  ],
];

const OPEN = [
  ['Our payment contracts', 'Not on the Sui main network yet.'],
  ['An outside review of those contracts', 'Still to come.'],
  ['Paying out to a bank account', 'Not open yet. Ringgit and rupiah come first.'],
  ['Adding money by card or bank transfer', 'Not open yet.'],
  ['The outside auditor', 'The rule is set. The tools for it are not built yet.'],
  ['Regulation', 'Splashz is not yet a licensed money-services business. It provides software.'],
];

const Facts = ({ items }: { items: readonly (readonly string[])[] }) => (
  <dl className="jp-facts">
    {items.map(([t, d]) => (
      <div key={t}>
        <dt>{t}</dt>
        <dd>{d}</dd>
      </div>
    ))}
  </dl>
);

const Side = ({ items }: { items: readonly (readonly string[])[] }) => (
  <ul>
    {items.map(([t, d]) => (
      <li key={t}>
        <b>{t}</b>
        <span>{d}</span>
      </li>
    ))}
  </ul>
);

export default function TrustCompliance() {
  return (
    <>
      <section className="jp-teal jp-hero jp-sides">
        <div className="jp-wrap">
          <div>
            <h1>
              You hold the keys. <em>We don&rsquo;t.</em>
            </h1>
            <p className="jp-lede">Splashz is the software around your money, not the holder of it. Here is how that works, what we can&rsquo;t promise, and what isn&rsquo;t finished yet.</p>
            <div className="jp-btns">
              <a href="#wallet" className="jl-btn jl-btn-gold">
                Take the two-minute tour
              </a>
              <a href="#report" className="jl-btn jl-btn-line">
                Report a problem
              </a>
            </div>
          </div>
          <div className="jp-apart">
            <figure>
              <YoursArt />
              <figcaption>Your side: the wallet</figcaption>
            </figure>
            <figure>
              <OursArt />
              <figcaption>Our side: the software</figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section id="wallet" className="jp-part jp-pale">
        <div className="jp-wrap jp-split">
          <div className="jp-art">
            <SpareArt />
          </div>
          <div>
            <h2>
              Your money sits in <em>your own wallet</em>
            </h2>
            <p className="jp-lede">Your owners open a business wallet on Sui together. It signs only when enough of them agree, and you choose how many that is.</p>
            <Facts
              items={[
                ['It never passes through us', 'There is no Splashz account in the middle holding your money.'],
                ['You can leave at any time', 'The wallet stays yours, and your owners can move the money without us.'],
                ['We can’t open it for you', 'If your keys are lost, we can’t bring the wallet back. Choose enough owners, and name a recovery party.'],
              ]}
            />
          </div>
        </div>
      </section>

      <section id="approve" className="jp-part">
        <div className="jp-wrap">
          <h2>
            Nothing leaves until <em>your owners say yes</em>
          </h2>
          <ol className="jp-steps">
            <li>
              <PrepareArt />
              <div>
                <h3>Someone prepares it</h3>
                <p>Your team fills in who gets paid and how much. Nothing has moved.</p>
              </div>
            </li>
            <li>
              <ApproveArt />
              <div>
                <h3>Your owners approve</h3>
                <p>They see the total and the fee first. Then they sign.</p>
              </div>
            </li>
            <li>
              <PaidArt />
              <div>
                <h3>The supplier is paid</h3>
                <p>The money goes from your wallet, and you get a receipt.</p>
              </div>
            </li>
          </ol>
          <div className="jp-rule">
            <h3>For everyday payments on Sui, your wallet can sign a rule instead.</h3>
            <p>
              The rule says who can pay, who can be paid, and how much. It pays inside those limits and nowhere else.{' '}
              <Link href="/notes/security#s2" className="jp-more">
                How rules work
              </Link>
            </p>
          </div>
        </div>
      </section>

      <section id="limits" className="jp-part jp-teal">
        <div className="jp-wrap">
          <h2>
            You set <em>the limits</em>
          </h2>
          <div className="jp-bento">
            <div className="jp-card jp-tall">
              <div>
                <h3>Any one owner can stop us</h3>
                <p>A freeze stops every way Splashz can move money for you. It never locks your own wallet, and only your owners can lift it.</p>
              </div>
              <FreezeArt />
            </div>
            <div className="jp-card jp-wide">
              <div>
                <h3>Every yes has a limit</h3>
                <p>An approval names the most that can leave, and the time it runs out. Past either one, it no longer works.</p>
              </div>
              <LimitArt />
            </div>
            <div className="jp-card jp-wide">
              <div>
                <h3>Bigger payments get a second look</h3>
                <p>You pick an amount. When one supplier&rsquo;s payments go above it within 24 hours, an owner has to approve as well.</p>
              </div>
              <SecondArt />
            </div>
          </div>
        </div>
      </section>

      <section id="can" className="jp-part jp-pale">
        <div className="jp-wrap">
          <div className="jp-head">
            <div>
              <h2>
                What we can do, and <em>what we can&rsquo;t</em>
              </h2>
              <p className="jp-lede">We run one key of our own. It carries out what your owners decided, and it can&rsquo;t decide for them.</p>
            </div>
            <DeskArt />
          </div>
          <div className="jp-table">
            <div>
              <h3>We can</h3>
              <ul>
                {CAN.map((t) => (
                  <li key={t}>
                    <Check size={21} strokeWidth={3} aria-hidden className="jp-yes" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3>We can&rsquo;t</h3>
              <ul>
                {CANT.map((t) => (
                  <li key={t}>
                    <X size={21} strokeWidth={3} aria-hidden className="jp-no" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <h3 className="jp-sub">What isn&rsquo;t in our hands</h3>
          <dl className="jp-three">
            <div>
              <dt>The coins</dt>
              <dd>The company behind a coin sets its rules, and can freeze it. We can&rsquo;t promise that a coin keeps its price.</dd>
            </div>
            <div>
              <dt>The networks</dt>
              <dd>Each one charges its own cost and can be slow. We show the cost before you approve.</dd>
            </div>
            <div>
              <dt>The partners</dt>
              <dd>Banks and payment partners run their own checks, and set their own fees and timing.</dd>
            </div>
          </dl>
        </div>
      </section>

      <section id="checks" className="jp-part jp-gold">
        <div className="jp-wrap jp-split">
          <div>
            <h2>
              Every business is checked <em>before it starts</em>
            </h2>
            <p className="jp-lede">No check, no payments. That goes for every business on Splashz, including yours.</p>
            <ol className="jp-line">
              {CHECKS.map(([t, d]) => (
                <li key={t}>
                  <h3>{t}</h3>
                  <p>{d}</p>
                </li>
              ))}
            </ol>
          </div>
          <div className="jp-art">
            <CheckArt />
          </div>
        </div>
      </section>

      <section id="receipt" className="jp-part">
        <div className="jp-wrap">
          <h2 className="jp-center">
            Every payment leaves <em>a receipt</em>
          </h2>
          <div className="jp-around">
            <Side items={RECEIPT[0]} />
            <ReceiptArt />
            <Side items={RECEIPT[1]} />
          </div>
          <div className="jp-two">
            <div>
              <h3>What the public can see</h3>
              <p>Amounts, wallet addresses and times are public on Sui. Your invoices and files are not: they are encrypted first.</p>
            </div>
            <div>
              <h3>A change would show</h3>
              <p>Once a day we seal the day&rsquo;s records and write their fingerprint to Sui. If a record changed later, it would no longer match.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="sealed" className="jp-part jp-peach">
        <div className="jp-wrap jp-split">
          <div className="jp-art">
            <TwoKeysArt />
          </div>
          <div>
            <h2>
              Opening a sealed file <em>takes two of us</em>
            </h2>
            <Facts
              items={[
                ['Your own team', 'The people you allow can open your business’s files.'],
                ['An outside auditor, by invitation only', 'We invite one outside firm in each country. A firm can’t let itself in.'],
                ['Two people at Splashz, together', 'It takes both to open a file for that auditor. Each opening is written down.'],
              ]}
            />
            <p className="jp-note">This is the rule we are building to. No auditor has access today.</p>
          </div>
        </div>
      </section>

      <section id="open" className="jp-part jp-teal">
        <div className="jp-wrap jp-open">
          <SiteArt />
          <div>
            <h2>
              What isn&rsquo;t <em>finished yet</em>
            </h2>
            <p className="jp-lede">You should know this before you trust us with a payment.</p>
            <dl className="jp-rows">
              {OPEN.map(([t, d]) => (
                <div key={t}>
                  <dt>{t}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section id="report" className="jp-part jp-pale">
        <div className="jp-wrap jp-report">
          <div>
            <h2>
              Seen something wrong? <em>Tell us.</em>
            </h2>
            <div className="jp-mails">
              <div className="jp-mail">
                <h3>A weak spot in our software</h3>
                <p>Please write to us before you post about it, and don&rsquo;t open or change other people&rsquo;s data.</p>
                <a className="jp-more" href="mailto:security@splashz.xyz">
                  security@splashz.xyz
                </a>
              </div>
              <div className="jp-mail">
                <h3>A payment or your account</h3>
                <p>Send us the payment&rsquo;s reference. Never send a password or a key: we will not ask for one.</p>
                <a className="jp-more" href={`mailto:${BRAND.supportEmail}`}>
                  {BRAND.supportEmail}
                </a>
              </div>
            </div>
          </div>
          <PostArt />
        </div>
      </section>
    </>
  );
}
