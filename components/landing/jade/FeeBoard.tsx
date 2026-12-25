import { ArrowDownToLine, Building2, Fuel, Globe2, Landmark, Wallet, type LucideIcon } from 'lucide-react';

import type { FeeRow } from '@/lib/landing/try-it';

import '@/styles/jade-landing-d.css';

import SplashCoin from './SplashCoin';

const ICON: Record<string, LucideIcon> = {
  'Splash business or user': Building2,
  'To a Sui wallet': Wallet,
  'To a wallet on another chain': Globe2,
  'Paid in from any wallet': ArrowDownToLine,
  'To a bank': Landmark,
  'Network cost': Fuel,
};

/** A coin that fills up as a route opens: full is ready, half has a date, empty comes later. The word is always beside it. */
const MARK: Record<FeeRow['status'], 'full' | 'half' | 'none'> = { Ready: 'full', 'Q1 2027': 'half', Soon: 'none' };

/**
 * The fee table, route by route (Sky, 25 Dec 2026): one white board with the
 * Splash fee standing in front of it on a teal slab. Every figure comes from
 * the fee schedule in force (landingFeeRows). On a phone each route is a card.
 */
export default function FeeBoard({ rows, head = 'Splash fee' }: { rows: FeeRow[]; head?: string }) {
  return (
    <div className="jlf">
      <div className="jlf-rise" aria-hidden />
      <table>
        <thead>
          <tr>
            <th scope="col">Payment</th>
            <th scope="col">Arrives</th>
            <th scope="col" className="jlf-us">
              <SplashCoin size={48} />
              {head}
            </th>
            <th scope="col">Open</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const Icon = ICON[r.payment] ?? Wallet;
            return (
              <tr key={r.payment}>
                <th scope="row">
                  <Icon size={19} aria-hidden />
                  {r.payment}
                </th>
                <td data-l="Arrives">{r.arrives}</td>
                <td data-l={head} className="jlf-us">
                  <b>{r.fee}</b>
                  {r.note ? <small>{r.note}</small> : null}
                </td>
                <td data-l="Open">
                  <span className="jlf-status">
                    <i data-mark={MARK[r.status]} aria-hidden />
                    {r.status}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
