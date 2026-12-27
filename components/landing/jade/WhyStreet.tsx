'use client';

import { useRef, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { whyPrices, type WhyProps } from '@/lib/landing/why';

import StreetRide from './StreetRide';
import StreetScene, { ABOVE, StreetBank, StreetGround } from './StreetScene';
import { useNear } from './useNow';
import { useReduced } from './useStory';
import { useStreet, WAY } from './useStreet';
import { WhyNote } from './WhySource';

import '@/styles/jade-why.css';

type Say = { on: string; then?: string } | { id: string; head: ReactNode; pitch: string; a: [string, string, string?][] };

/**
 * Why Splashz, the close of the talk (Sky, 26 Dec 2026): the lift's ground floor
 * turns into a bank, and the payment is driven down one street, past the bank
 * and the app, to your own wallet. Two pushes of the wheel for every house: at
 * the house, what it means for you; on the road, what a customer thinks then,
 * and on a Saturday that takes two.
 * How it moves is in useStreet.ts. At the end the button itself becomes the desk
 * of the notes (StreetSeed.ts).
 */
export default function WhyStreet({ fees }: WhyProps) {
  const root = useRef<HTMLElement>(null);
  const still = useReduced();
  const p = whyPrices(fees);
  const near = useNear(root);
  const { stop, air, then, paid, go } = useStreet(root, still, near);
  const send = `To send ${p.sent} dollars`;
  const says: Say[] = [
    { id: 'bank', head: <>Why not a <em>bank</em>?</>, pitch: "Your supplier can't wait for Monday. And banks charge the most to send.", a: [['Who holds your money', 'The bank'], [send, p.bank.cost, `${p.bank.toUs} to the US`], ['When it moves', 'Bank hours']] },
    { on: "It's Saturday, and my supplier ships tonight.", then: 'The bank opens on Monday.' },
    { id: 'app', head: <>Why not a transfer <em>app</em>?</>, pitch: 'Maybe you use one now. It costs less than a bank, but the app still holds your money.', a: [['Who holds your money', 'The app'], [send, p.app.cost, `${p.app.toUs} to the US`], ['When it moves', 'It depends', 'on the country']] },
    { on: 'So if the app stops, does my money stop too?' },
    { id: 'us', head: <>Why <em>Splashz</em>?</>, pitch: 'Your money stays in your own wallet. It lands in seconds, any day, and you see the price before you approve.', a: [['Who holds your money', 'You'], [send, `${p.us} or less`, 'to any wallet. Free to a Splashz business'], ['When it moves', 'In seconds', 'weekends too']] },
  ];
  // Someone tabbing to a link here is taken to where it can be seen.
  const show = (k: number) => root.current?.querySelectorAll('[data-stop]')[WAY.indexOf(k + 1) - 1].scrollIntoView({ behavior: 'instant' });
  return (
    <section ref={root} className="jlw" data-air={['bank', 'app', 'us'][air]} data-paid={paid || undefined} data-go={go || undefined} style={{ '--stops': WAY.length - 1 } as CSSProperties} aria-labelledby="why-h">
      {WAY.slice(1).map((_, k) => <i key={k} id={k ? undefined : 'why'} data-stop style={{ '--k': k + 1 } as CSSProperties} aria-hidden />)}
      <div className="jlw-pin">
        <i className="jlw-rim" aria-hidden />
        <i className="jlw-sheet" aria-hidden />
        <div className="jlw-view" aria-hidden>
          <div className="jlw-road">
            <div className="jlw-ground">{near ? <StreetGround /> : null}</div>
            <div className="jlw-rise" style={{ clipPath: ABOVE }}><div className="jlw-bank">{near ? <StreetBank /> : null}</div></div>
            <div className="jlw-rest">{near ? <StreetScene paid={p.sent} /> : null}</div>
          </div>
          <div className="jlw-ride">{near ? <StreetRide paid={p.sent} /> : null}</div>
        </div>
        <ol>
          {says.map((s, k) => (
            <li key={k} data-now={stop === k + 1 || undefined} data-past={(stop ?? 0) > k + 1 || undefined}>
              {'on' in s ? (
                <p className="jlw-thought">
                  {s.on}
                  {s.then ? <span data-said={then || undefined}> {s.then}</span> : null}
                </p>
              ) : (
                <>
                  <div className="jlw-talk">
                    {k ? <h3 className="jl-h2">{s.head}</h3> : <h2 id="why-h" className="jl-h2">{s.head}</h2>}
                    <p>{s.pitch}</p>
                    {s.id === 'us' ? (
                      <div className="jlw-close">
                        <b>Try it on your next invoice.</b>
                        <span>Open the account<i>, pass one business check,</i> and pay one supplier. Then compare what it cost you with your bank.<i> Your money is always in your own wallet, so you can leave whenever you like.</i></span>
                      </div>
                    ) : null}
                    {s.id === 'us' ? (
                      <Link href="/signup" className="jl-btn jl-btn-gold jlw-go" onFocus={() => show(k)}>
                        Open your account now <ArrowRight size={22} aria-hidden />
                      </Link>
                    ) : null}
                  </div>
                  <div className="jlw-board" onFocus={() => show(k)}>
                    <dl>
                      {s.a.map(([ask, big, more]) => (
                        <div key={ask}>
                          <dt>{ask}</dt>
                          <dd>
                            <b>{big}</b> {more ? <span>{more}</span> : null}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <WhyNote fees={fees} ours={s.id === 'us'} />
                  </div>
                </>
              )}
            </li>
          ))}
        </ol>
        <i className="jlw-seed-edge" aria-hidden />
        <i className="jlw-seed" aria-hidden><i className="jlw-seed-gold" /></i>
      </div>
    </section>
  );
}
