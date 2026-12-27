import type { CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';

import { BUILT_WITH } from '@/content/rails';
import type { LandingQuestion } from '@/content/landing-faq';
import type { FeeScheduleWire } from '@/lib/fees/copy';

import { Arrive } from './Arrive';
import HeroTitle from './HeroTitle';
import HowItWorks from './HowItWorks';
import MoneyMachine from './MoneyMachine';
import HeroHarbour from './HeroHarbour';
import LandingNav from './LandingNav';
import { Footer, Lower } from './Lower';
import ProductDeck from './ProductDeck';
import RoutesLift from './RoutesLift';
import AskModal from './Ask';
import EdgeCoins from './EdgeCoins';
import Asleep from './Asleep';
import SectionStops from './SectionStops';
import SectionTab from './SectionTab';
import SideName from './SideName';
import TouchStops from './TouchStops';

import '@/styles/jade-landing-d.css';
import '@/styles/jade-landing-next.css';
import '@/styles/jade-hero.css';
import '@/styles/jade-arrive.css';
import '@/styles/jade-phone.css';

export type JadeLandingProps = {
  fees: { schedule: FeeScheduleWire; feesOn: boolean };
  /** The default second-approval line, in USDC minor units, as a string. */
  thresholdMinor: string;
  faq: LandingQuestion[];
  supportEmail: string;
  copyright: string;
};

/**
 * The landing as one sales talk (Sky, 26 Dec 2026): what it is, how money goes
 * in and out, every route and its price, why Splash and not a bank or an app,
 * then the notes, the questions and the last call.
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
              <HeroTitle />
              <p className="jln-hero-copy">Pay, get paid and hold your dollars across borders, in seconds. Only your owners can approve a payment.</p>
              <div className="jln-hero-ctas">
                <Link href="/signup" className="jl-btn jl-btn-gold">
                  Open an account <ArrowRight size={18} aria-hidden />
                </Link>
                <a href="#how" className="jl-btn jl-btn-white jln-see">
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

        <Arrive id="product" className="jl-paper jln-sec jln-product" aria-labelledby="prod-h">
          <EdgeCoins />
          <SideName name="Product" />
          <div className="jl-wrap">
            <h2 id="prod-h" className="jl-h2">
              One wallet. Every way to <em>pay</em>.
            </h2>
            <p className="jln-lede">Made for the way businesses pay: suppliers, teams and customers, all from one balance.</p>
            <ProductDeck />
          </div>
        </Arrive>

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
                Whatever goes in, <em>USDC</em> comes out.
              </h2>
              <p className="jlt-lede">Four ways in, one machine, one balance.</p>
            </div>
          }
          inBody={<MoneyMachine />}
          moneyOut={{ fees: p.fees, thresholdMinor: p.thresholdMinor, proofFee: true }}
        />

        <RoutesLift fees={p.fees} thresholdMinor={p.thresholdMinor} />

        <Lower {...p} />
      </main>
      <Footer copyright={p.copyright} />
      <AskModal supportEmail={p.supportEmail} />
      <SectionTab />
      <SectionStops />
      <TouchStops />
      <Asleep />
    </div>
  );
}
