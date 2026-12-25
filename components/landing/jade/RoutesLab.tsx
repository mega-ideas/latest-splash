'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Route, Table2 } from 'lucide-react';

import { kindPrice, scheduleFromWire, type FeeScheduleWire } from '@/lib/fees/copy';
import { FEE_KIND, type FeeKind, type FeeSchedule } from '@/lib/fees/schedule';
import { FEE_COMPARISON, FEE_COMPARISON_SOURCE, comparisonFigure } from '@/lib/landing/fee-comparison';
import {
  TRY_AMOUNTS,
  TRY_MORE_COINS,
  TRY_MOVING_COINS,
  TRY_MOVING_MAX_MINOR,
  TRY_NETWORKS,
  cleanTryAmountInput,
  parseTryAmount,
  proofFeeOf,
  tryCoinMoves,
  tryCoinPeg,
  tryKeptOnSui,
  tryNetworkGroups,
  tryPayToOptions,
  tryPayment,
  type FeeRow,
  type TryCoin,
  type TryTo,
} from '@/lib/landing/try-it';

import '@/styles/jade-landing-c.css';

import { PoweredByButton } from './Bits';
import FeeBoard from './FeeBoard';
import { CoinMark } from './CoinMark';
import HubBlock from './HubBlock';

const L = (n: string) => `/jade/landing/${n}.webp`;
const USDC = 1_000_000n;

type OutId = 'biz' | 'wallet' | 'php' | 'idr' | 'later';
const TO: Record<Exclude<OutId, 'later'>, { to: TryTo; get: string }> = {
  biz: { to: 'biz', get: 'USDC' },
  wallet: { to: 'wallet', get: 'USDC' },
  php: { to: 'bank', get: 'Pesos' },
  idr: { to: 'bank', get: 'Rupiah' },
};

const NOTICE = "after 24 hours' public notice";
/**
 * The table in the words Sky chose (25 Dec 2026): what Splash charges a wallet
 * is the proof fee. Same figures, same dates: they come from the schedule.
 */
function inOurWords(rows: FeeRow[], schedule: FeeSchedule, feesOn: boolean): FeeRow[] {
  const price = (kind: FeeKind) => (feesOn ? `${kindPrice(schedule, kind)}.` : `${kindPrice(schedule, kind)}, ${NOTICE}.`);
  return rows.map((r) => {
    if (r.payment === 'To a Sui wallet') return { ...r, fee: 'Proof fee', note: price(FEE_KIND.WALLET) };
    if (r.payment === 'To a wallet on another chain') return { ...r, fee: 'Proof fee', note: price(FEE_KIND.CROSS_CHAIN) };
    if (r.payment === 'Paid in from any wallet') return { ...r, fee: "The route's own fee", note: 'Shown before you send.' };
    if (r.payment === 'To a bank') return { ...r, fee: "The partner's quote", note: `Passed through at cost. Splash adds ${price(FEE_KIND.BANK_PAYOUT)}` };
    return r;
  });
}

type Lines = { w: number; h: number; ins: string[]; outs: string[] };

/** The lines from every way in to the coin, and on to every way out, measured from the laid-out cards. */
function useLines(map: RefObject<HTMLDivElement | null>, key: string) {
  const [lines, setLines] = useState<Lines | null>(null);
  useEffect(() => {
    const el = map.current;
    if (!el) return;
    const draw = () => {
      const box = el.getBoundingClientRect();
      const k = box.width / el.offsetWidth || 1;
      const hub = el.querySelector('[data-hub]')?.getBoundingClientRect();
      if (!hub || el.offsetWidth < 860) return setLines(null);
      const x = (v: number) => Math.round((v - box.left) / k);
      const y = (v: number) => Math.round((v - box.top) / k);
      const hx = x(hub.left + hub.width / 2);
      const hy = y(hub.top + hub.height / 2);
      // The lines bend in the open space beside the amount, then run level to the coin.
      const col = el.querySelector('.jln-hub')!.getBoundingClientRect();
      const [inX, outX] = [x(col.left) + 26, x(col.right) - 26];
      const mid = (e: Element) => {
        const r = (e.querySelector('[data-row]') ?? e).getBoundingClientRect();
        return { l: x(r.left), r: x(r.right), y: y(r.top + r.height / 2) };
      };
      const bend = (x1: number, y1: number, x2: number, y2: number) => `C${Math.round(x1 + (x2 - x1) * 0.62)} ${y1} ${Math.round(x1 + (x2 - x1) * 0.38)} ${y2} ${x2} ${y2}`;
      const next = {
        w: el.offsetWidth,
        h: el.offsetHeight,
        ins: [...el.querySelectorAll('[data-way=in] > li')].map(mid).map((m) => `M${m.r} ${m.y} ${bend(m.r, m.y, inX, hy)} L${hx} ${hy}`),
        outs: [...el.querySelectorAll('[data-way=out] > li')].map(mid).map((m) => `M${hx} ${hy} L${outX} ${hy} ${bend(outX, hy, m.l, m.y)}`),
      };
      setLines((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    el.querySelectorAll('li, [data-hub]').forEach((e) => ro.observe(e));
    return () => ro.disconnect();
  }, [map, key]);
  return lines;
}

function Way({ on, off, pill, img, title, sub, onPick, children }: { on?: boolean; off?: boolean; pill: string; img: string[]; title: string; sub: string; onPick?: () => void; children?: ReactNode }) {
  return (
    <li className="jln-way" data-on={on || undefined} data-off={off || undefined}>
      <button type="button" data-row aria-pressed={!!on} disabled={off} onClick={onPick}>
        <span className="jln-way-img">
          {img.map((i) => (
            <Image key={i} src={i} alt="" width={34} height={34} />
          ))}
        </span>
        <span className="jln-way-words">
          <b>{title}</b>
          <small>{sub}</small>
        </span>
        <span className={`jl-pill ${pill === 'Ready' ? 'jl-pill-live' : pill === 'Coming' ? 'jl-pill-coming' : 'jl-pill-next'}`}>{pill}</span>
      </button>
      {children}
    </li>
  );
}

/**
 * Routes: Try a payment and the map in one (Sky, 25 Dec 2026). The map is the
 * form: pick a way in, an amount and a way out, and the line between them
 * lights up. Fees, arrivals and approvals come from lib/landing/try-it.ts, the
 * same price list as before. The fee table is the other side of the switch.
 */
export default function RoutesLab({ fees, thresholdMinor, feeRows, pricingLine }: { fees: { schedule: FeeScheduleWire; feesOn: boolean }; thresholdMinor: string; feeRows: FeeRow[]; pricingLine: string }) {
  const schedule = useMemo(() => scheduleFromWire(fees.schedule), [fees.schedule]);
  const [view, setView] = useState<'map' | 'fees'>('map');
  const [from, setFrom] = useState<'splash' | 'any'>('any');
  const [picked, setPicked] = useState<TryCoin>('USDT');
  const [network, setNetwork] = useState('Tron');
  const [typed, setTyped] = useState('5000');
  const [out, setOut] = useState<Exclude<OutId, 'later'>>('biz');
  const map = useRef<HTMLDivElement>(null);

  const coin: TryCoin = from === 'splash' ? 'USDC' : picked;
  const nets = TRY_NETWORKS[coin];
  const net = nets.includes(network) ? network : nets[0];
  const amountMinor = parseTryAmount(typed) ?? 0n;
  const { to, get } = TO[out];
  const r = tryPayment({ coin, from, network: net, amountMinor, to, typed: true }, { schedule, feesOn: fees.feesOn, thresholdMinor: BigInt(thresholdMinor) });
  // Before fees start the payment itself says Free, so a wallet shows what the proof fee will be.
  const proof = out === 'wallet' && !fees.feesOn && r.fee === 'Free' && amountMinor > 0n ? proofFeeOf(schedule, amountMinor) : null;
  const payTo = tryPayToOptions(schedule, fees.feesOn);
  const sub = (id: TryTo) => payTo.find((o) => o.id === id)!.sub;
  const lines = useLines(map, `${view}${from}${picked}`);

  const whole = (amountMinor / USDC).toLocaleString('en-US');
  const cents = ((amountMinor % USDC) / 10_000n).toString().padStart(2, '0');
  const moves = tryCoinMoves(coin);
  const send = !moves && tryCoinPeg(coin) === 'USD' ? `${whole}.${cents} ${coin}` : `${coin} worth ${whole}.${cents} USD`;
  const lands = r.converts || tryKeptOnSui(coin) ? 'USDC' : coin;
  const inK = from === 'splash' ? 0 : 1;
  const outK = ['biz', 'wallet', 'php', 'idr'].indexOf(out);

  const pickCoin = (c: TryCoin) => {
    setPicked(c);
    setNetwork(TRY_NETWORKS[c].includes(network) ? network : TRY_NETWORKS[c][0]);
    if (tryCoinMoves(c) && amountMinor > TRY_MOVING_MAX_MINOR) setTyped((TRY_MOVING_MAX_MINOR / USDC).toString());
  };
  const coins = ['USDC', 'USDT', ...TRY_MOVING_COINS.map((c) => c.id), ...TRY_MORE_COINS.map((c) => c.id)];

  return (
    <div className="jln-routes" data-view={view}>
      <div className="jln-routes-bar">
        <div className="jln-switch" role="group" aria-label="Routes: what to show">
          <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
            <i aria-hidden>
              <Route size={24} />
            </i>
            <span>
              <b>Try a payment</b>
              <small>Pick a way in and a way out</small>
            </span>
          </button>
          <button type="button" aria-pressed={view === 'fees'} onClick={() => setView('fees')}>
            <i aria-hidden>
              <Table2 size={24} />
            </i>
            <span>
              <b>Fee table</b>
              <small>What each route costs</small>
            </span>
          </button>
        </div>
        <PoweredByButton className="jln-moves" />
      </div>

      {view === 'map' ? (
        <>
          <div ref={map} className="jln-map">
            <svg className="jln-lines" width={lines?.w ?? 0} height={lines?.h ?? 0} aria-hidden focusable="false">
              {lines?.ins.map((d, k) => <path key={`i${k}`} d={d} data-off={k > 1 || undefined} />)}
              {lines?.outs.map((d, k) => <path key={`o${k}`} d={d} data-off={k > 1 || undefined} />)}
              {lines ? (
                <>
                  <path className="jln-lit" d={lines.ins[inK]} />
                  <path className="jln-lit" d={lines.outs[outK]} />
                </>
              ) : null}
            </svg>
            {lines ? (
              <span key={`${inK}${outK}${coin}${lines.ins[inK]}${lines.outs[outK]}`} className="jln-runs" aria-hidden>
                <span className="jln-run" style={{ offsetPath: `path("${lines.ins[inK]}")` }}>
                  <CoinMark coin={coin} size={34} short />
                </span>
                <span className="jln-run jln-run-out" style={{ offsetPath: `path("${lines.outs[outK]}")` }}>
                  <CoinMark coin={lands} size={34} short />
                </span>
              </span>
            ) : null}

            <div className="jln-col">
              <h3>Money in</h3>
              <ul data-way="in">
                <Way on={from === 'splash'} pill="Ready" img={[L('coin-usdc')]} title="Your Splash wallet" sub="USDC, in seconds" onPick={() => setFrom('splash')} />
                <Way on={from === 'any'} pill="Ready" img={[L('coin-usdt'), L('coin-eth'), L('coin-tron')]} title="Any token, any wallet" sub={from === 'any' ? `${coin} on ${net}` : 'USDC, USDT and more'} onPick={() => setFrom('any')}>
                  {from === 'any' ? (
                    <div className="jln-way-more">
                      <div className="jln-coins" role="group" aria-label="Token">
                        {coins.map((c) => (
                          <button key={c} type="button" aria-pressed={coin === c} aria-label={c} title={c} onClick={() => pickCoin(c)}>
                            <CoinMark coin={c} size={28} short />
                          </button>
                        ))}
                      </div>
                      <div className="jln-nets" role="group" aria-label={`Where your ${coin} is`}>
                        {tryNetworkGroups(coin).flatMap((g) =>
                          g.networks.map((n) => (
                            <button key={g.route + n} type="button" aria-pressed={net === n} onClick={() => setNetwork(n)}>
                              {n}
                            </button>
                          )),
                        )}
                      </div>
                    </div>
                  ) : null}
                </Way>
                <Way off pill="Soon" img={[L('coin-myrc')]} title="MYRC" sub="Ringgit stablecoin" />
                <Way off pill="Coming" img={[L('icon-card-bank-topup')]} title="Bank or card" sub="Apple Pay, Google Pay" />
              </ul>
            </div>

            <div className="jln-hub">
              <div className="jl-card jln-amount">
                <label htmlFor="jln-amount">You send, in dollars</label>
                <input id="jln-amount" inputMode="decimal" autoComplete="off" value={typed.replace(/^\d+/, (d) => Number(d).toLocaleString('en-US'))} onChange={(e) => setTyped(cleanTryAmountInput(e.target.value))} aria-describedby="jln-fee" />
                <div role="group" aria-label="Sample amounts">
                  {TRY_AMOUNTS.map((a) => (
                    <button key={a} type="button" aria-pressed={amountMinor === BigInt(a) * USDC} disabled={moves && BigInt(a) * USDC > TRY_MOVING_MAX_MINOR} onClick={() => setTyped(String(a))}>
                      {a / 1000}K
                    </button>
                  ))}
                </div>
              </div>
              <span className="jln-lift jln-hub-mid" data-hub>
                <HubBlock />
              </span>
              <p>Approve, settle, record</p>
            </div>

            <div className="jln-col">
              <h3>Money out</h3>
              <ul data-way="out">
                <Way on={out === 'biz'} pill="Ready" img={['/jade/splash-logo.png']} title="Splash business or user" sub={sub('biz').replace(' · ', ', ')} onPick={() => setOut('biz')} />
                <Way on={out === 'wallet'} pill="Ready" img={[L('icon-any-wallet')]} title="Any wallet" sub="On Sui, proof fee only" onPick={() => setOut('wallet')} />
                <Way on={out === 'php'} pill="Q1 2027" img={[L('token-php')]} title="Bank in the Philippines" sub="Pesos, partner quote" onPick={() => setOut('php')} />
                <Way on={out === 'idr'} pill="Q1 2027" img={[L('token-idr')]} title="Bank in Indonesia" sub="Rupiah, partner quote" onPick={() => setOut('idr')} />
                <Way off pill="Coming" img={[L('token-myr'), L('token-sgd')]} title="Banks in MY, VN, TH, SG" sub="After pesos and rupiah" />
              </ul>
            </div>
          </div>

          <div className="jl-card jln-result">
            <dl aria-live="polite">
              <div>
                <dt>You send</dt>
                <dd>{send}</dd>
              </div>
              <div>
                <dt>They get</dt>
                <dd>{to === 'bank' ? `${get} in the bank` : 'USDC on Sui'}</dd>
              </div>
              <div data-main>
                <dt>{out === 'wallet' ? 'Proof fee' : 'Fee'}</dt>
                <dd id="jln-fee">
                  {proof ?? r.fee}
                  {proof ? <small>Starts {NOTICE}</small> : null}
                </dd>
              </div>
              <div>
                <dt>Arrives</dt>
                <dd>{r.arrives}</dd>
              </div>
              <div>
                <dt>Who approves</dt>
                <dd>{r.approvals}</dd>
              </div>
            </dl>
            <Link href={to === 'bank' ? '/signup?interest=bank-payouts' : '/signup'} className="jl-btn jl-btn-gold">
              {r.cta} <ArrowRight size={18} aria-hidden />
            </Link>
          </div>
          <p className="jln-route-line">{r.route}</p>
        </>
      ) : (
        <div className="jln-fees">
          <FeeBoard rows={inOurWords(feeRows, schedule, fees.feesOn)} head="Fee" />
          <p className="jln-route-line">{fees.feesOn ? pricingLine : "The proof fee starts only after 24 hours' public notice. You see every fee before you approve."}</p>
          <div className="jln-compare">
            <h3>What others charge</h3>
            <ul>
              {FEE_COMPARISON.map((c) => (
                <li key={c.id}>
                  <b>{comparisonFigure(c) ?? 'Varies'}</b>
                  <span>
                    {c.label}
                    <small>{c.note}</small>
                  </span>
                </li>
              ))}
            </ul>
            <p>
              {FEE_COMPARISON_SOURCE.basis}, {FEE_COMPARISON_SOURCE.period}. Source:{' '}
              <a href={FEE_COMPARISON_SOURCE.url} target="_blank" rel="noopener noreferrer">
                {FEE_COMPARISON_SOURCE.name}
              </a>
              , published {FEE_COMPARISON_SOURCE.published}.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
