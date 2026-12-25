import type { CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';

import { BUILT_WITH } from '@/content/rails';
import type { FeeScheduleWire } from '@/lib/fees/copy';
import type { FeeRow } from '@/lib/landing/try-it';

import HowItWorks from './HowItWorks';
import MoneyIn from './MoneyIn';
import HeroHarbour from './HeroHarbour';
import LandingNav from './LandingNav';
import { Footer, Lower } from './Lower';
import ProductDeck from './ProductDeck';
import RoutesLab from './RoutesLab';
import AskModal from './Ask';
import EdgeCoins from './EdgeCoins';
import SideName from './SideName';

import '@/styles/jade-landing-d.css';
import '@/styles/jade-landing-next.css';

const L = (n: string) => `/jade/landing/${n}.webp`;
const TURNS = ['freely.', 'faster.', 'safer.', 'on time.', 'smarter.', 'together.', 'anywhere.'];

export type JadeLandingProps = {
  fees: { schedule: FeeScheduleWire; feesOn: boolean };
  /** The default second-approval line, in USDC minor units, as a string. */
  thresholdMinor: string;
  feeRows: FeeRow[];
  faq: Array<{ q: string; a: string }>;
  supportEmail: string;
  copyright: string;
  /** The pricing line from the schedule in force (lib/fees/copy.ts pricingSummary). */
  pricingLine: string;
};

/**
 * The shorter landing (Sky, 25 Dec 2026): hero, product, how it works, routes,
 * trust, notes, questions.
 */
export default function JadeLanding(p: JadeLandingProps) {
  return (
    <div className="jl jln">
      <a href="#main" className="jl-sr" style={{ position: 'absolute' }}>
        Skip to content
      </a>
      <LandingNav />
      <main id="main">
        <section id="top" className="jl-teal jln-hero">
          <div className="jln-hero-in">
            <div className="jln-hero-words">
              <h1 className="jl-hero-title">
                <span className="jl-hero-line">Make money</span>
                <span className="jl-sr">move freely.</span>
                <span className="jl-rw" aria-hidden>
                  <span className="jl-rw-lead">move</span>
                  <span className="jl-rw-slot">
                    {TURNS.map((w) => (
                      <span key={w} className="jl-rw-word">
                        {w}
                      </span>
                    ))}
                  </span>
                  <span className="jl-rw-mark">
                    <Image src="/jade/splash-logo-white.png" alt="" width={80} height={80} />
                    Splashz.
                  </span>
                </span>
              </h1>
              <p className="jln-hero-copy">Pay, get paid and hold your dollars across borders, in seconds. Only your owners can approve a payment.</p>
              <div className="jln-hero-ctas">
                <Link href="/signup" className="jl-btn jl-btn-gold">
                  Open an account <ArrowRight size={18} aria-hidden />
                </Link>
                <a href="#how" className="jl-btn jl-btn-line">
                  See how it works
                </a>
              </div>
            </div>
            <HeroHarbour />
          </div>
          <div className="jln-built">
            <span>Built with</span>
            <ul>
              {BUILT_WITH.map((b) => (
                <li key={b.name}>
                  <Image src={b.img} alt={b.wordmark ? b.name : ''} width={b.w * 2} height={b.h * 2} style={{ '--h': b.tall } as CSSProperties} />
                  {b.wordmark ? null : b.name}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="product" className="jl-paper jln-sec jln-product" aria-labelledby="prod-h">
          <EdgeCoins />
          <SideName side="right" name="Product" />
          <div className="jl-wrap">
            <h2 id="prod-h" className="jl-h2">
              One wallet. Every way to pay.
            </h2>
            <p className="jln-lede">Made for the way businesses pay: suppliers, teams and customers, all from one balance.</p>
            <ProductDeck />
          </div>
        </section>

        <HowItWorks
          name={<SideName name="How it works" />}
          turn={{
            in: (
              <>
                <small>Next</small>
                <b>
                  See money out <ArrowRight size={22} aria-hidden />
                </b>
              </>
            ),
            out: (
              <>
                <small>Go back</small>
                <b>
                  <ArrowLeft size={22} aria-hidden /> See money in
                </b>
              </>
            ),
          }}
          inHead={
            <div>
              <h2 id="how-h" className="jl-h2">
                Hold dollars, not tokens.
              </h2>
              <p className="jlt-lede">Send stablecoins or tokens from any wallet on a chain we support. They land as one dollar balance.</p>
            </div>
          }
          inBody={
            <>
              <MoneyIn />
              <div className="jl-feature-row">
                <div className="jl-card jl-feature jl-feature-peach">
                  <span className="jl-feat-ico" aria-hidden>
                    <Image src={L('token-usd')} alt="" width={34} height={40} />
                  </span>
                  <div>
                    <b>One balance</b>
                    <p>Every coin listed underneath, with where it came from.</p>
                  </div>
                </div>
                <div className="jl-card jl-feature jl-feature-peach">
                  <span className="jl-feat-ico jl-feat-pair" aria-hidden>
                    <Image src={L('coin-usdc')} alt="" width={24} height={24} />
                    <Image src={L('coin-usdt')} alt="" width={24} height={24} />
                  </span>
                  <div>
                    <b>Any token, any wallet</b>
                    <p>USDC or USDT from Ethereum, Solana or Tron. It becomes USDC on the way in, at a rate you see first.</p>
                  </div>
                </div>
                <div className="jl-card jl-feature jl-feature-peach">
                  <span className="jl-feat-ico" aria-hidden>
                    <Image src={L('coin-myrc')} alt="" width={34} height={34} />
                  </span>
                  <div>
                    <b>
                      MYRC <span className="jl-pill jl-pill-next">Soon</span>
                    </b>
                    <p>MYRC, the Malaysian ringgit stablecoin, joins the balance soon, shown in ringgit. Philippine peso and Singapore dollar coins to follow.</p>
                  </div>
                </div>
              </div>
            </>
          }
          moneyOut={{ fees: p.fees, thresholdMinor: p.thresholdMinor, proofFee: true }}
        />

        <section id="routes" className="jl-teal-glow jln-sec jln-routes-sec" aria-labelledby="routes-h">
          <div className="jl-wrap">
            <h2 id="routes-h" className="jl-h2 jln-routes-h">
              <span>
                Many <em>routes</em>,
              </span>{' '}
              one network.
            </h2>
            <RoutesLab fees={p.fees} thresholdMinor={p.thresholdMinor} feeRows={p.feeRows} pricingLine={p.pricingLine} />
          </div>
        </section>

        <Lower {...p} />
      </main>
      <Footer copyright={p.copyright} />
      <AskModal supportEmail={p.supportEmail} />
    </div>
  );
}
