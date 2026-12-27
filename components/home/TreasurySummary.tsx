'use client';

import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Info, Plus, RefreshCw, Vault } from 'lucide-react';

import { formatUsdcMinor } from '@/lib/dashboard/home';
import { usdcValueOfUsdy } from '@/lib/payments/treasury-usdy';
import { Amount } from './parts';

/**
 * Home's Treasury section (Jade handoff, Dashboard-Home): what sits in
 * Treasury, the operating cash beside it, and the share each holds.
 *
 * Every figure is read from GET /api/treasury/wallet, the treasury in the
 * business's own wallet (v2 D9): its USDC and USDY on Sui, valued at the USDY
 * price the server read. Nothing is projected. Earnings are not worked out
 * anywhere yet, so the tile says so instead of showing a number. The page
 * reads; this only draws.
 */

export type TreasuryOverview = {
  wallet: 'address' | 'none' | 'off' | 'network' | 'error';
  balances: { usdcMinor: string; usdyMinor: string } | { error: string } | null;
  price: { status: 'LIVE' | 'STALE' | 'UNAVAILABLE'; priceMicros: string | null };
  apyPct: number;
};

export type TreasuryRead =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'no_access' }
  | { kind: 'ok'; overview: TreasuryOverview };

function bigOrNull(value: string | null | undefined): bigint | null {
  return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
}

/** A whole percent of `part` in `total`, worked in integers. */
function percent(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Math.min(100, Math.round(Number((part * 1000n) / total) / 10));
}

function Message({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <p className="jd-home-empty" role="status">
      {children}
      {onRetry ? (
        <>
          {' '}
          <button type="button" onClick={onRetry} className="jd-home-link inline-flex items-center gap-1 underline decoration-1 underline-offset-2">
            <RefreshCw size={13} aria-hidden="true" />
            Try again
          </button>
        </>
      ) : null}
    </p>
  );
}

function Tiles({ overview }: { overview: TreasuryOverview & { balances: { usdcMinor: string; usdyMinor: string } } }) {
  const usdc = bigOrNull(overview.balances.usdcMinor) ?? 0n;
  const usdy = bigOrNull(overview.balances.usdyMinor) ?? 0n;
  const price = bigOrNull(overview.price.priceMicros);
  const usdyValue = price !== null ? usdcValueOfUsdy(usdy, price) : null;
  const total = usdyValue !== null ? usdc + usdyValue : null;
  const treasuryPct = total !== null && total > 0n && usdyValue !== null ? percent(usdyValue, total) : null;

  return (
    <>
      <div className="jd-home-treasury-body">
        <div className="jd-home-tiles">
          <div className="jd-home-tile">
            <span className="jd-home-tile-label">In Treasury</span>
            {usdyValue !== null ? (
              <p className="jd-fig is-tile dash-num">
                <span className="jd-fig-value"><Amount value={formatUsdcMinor(usdyValue)} /></span>
                <span className="jd-fig-unit">USDC</span>
              </p>
            ) : (
              <p className="jd-fig is-tile-sm dash-num">
                <span className="jd-fig-value"><Amount value={formatUsdcMinor(usdy)} /></span>
                <span className="jd-fig-unit">USDY</span>
              </p>
            )}
            <span className="jd-home-tile-sub">
              {usdy === 0n
                ? 'Nothing in Treasury yet'
                : usdyValue !== null
                  ? `Held as USDY${overview.price.status === 'STALE' ? ', at the last price read' : ''}`
                  : 'USDY price unavailable, so no USDC value'}
            </span>
          </div>
          <div className="jd-home-tile">
            <span className="jd-home-tile-label">Earned so far</span>
            <p className="jd-home-tile-text">Not tracked yet</p>
            <span className="jd-home-tile-sub">Splashz doesn&rsquo;t work out earnings yet.</span>
          </div>
          <div className="jd-home-tile">
            <span className="jd-home-tile-label">Operating cash</span>
            <p className="jd-fig is-tile-sm dash-num">
              <span className="jd-fig-value"><Amount value={formatUsdcMinor(usdc)} /></span>
              <span className="jd-fig-unit">USDC</span>
            </p>
            <span className="jd-home-tile-sub">In your Splashz Wallet. Not earning.</span>
          </div>
        </div>
        {treasuryPct !== null ? (
          <div
            role="img"
            aria-label={`In Treasury ${treasuryPct} percent, operating cash ${100 - treasuryPct} percent`}
            className="jd-home-alloc"
          >
            {treasuryPct > 0 ? <span className="is-treasury" style={{ width: `${treasuryPct}%` }} /> : null}
            {treasuryPct < 100 ? <span className="is-cash" style={{ width: `${100 - treasuryPct}%` }} /> : null}
          </div>
        ) : null}
      </div>

      {usdy > 0n ? (
        <div className="overflow-x-auto">
          <table className="jd-table jd-home-table w-full">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Share</th>
                <th scope="col" className="text-right">Amount</th>
                <th scope="col">Rate</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="flex items-center gap-2.5">
                    <span className="jd-home-product-icon" aria-hidden="true">
                      <Vault size={17} />
                    </span>
                    <span className="flex flex-col">
                      <span className="jd-home-strong">USDY</span>
                      <span className="jd-home-small">US Treasury bills, on Sui</span>
                    </span>
                  </span>
                </td>
                <td>
                  {treasuryPct !== null ? (
                    <span className="jd-home-share">
                      <span className="jd-home-share-track" aria-hidden="true">
                        <span style={{ width: `${treasuryPct}%` }} />
                      </span>
                      <span className="jd-home-mono-sub">{treasuryPct}%</span>
                    </span>
                  ) : (
                    <span className="jd-home-small">Not known</span>
                  )}
                </td>
                <td className="jd-home-money text-right">
                  {usdyValue !== null ? `${formatUsdcMinor(usdyValue)} USDC` : `${formatUsdcMinor(usdy)} USDY`}
                </td>
                <td>
                  <span className="jd-pill jd-pill-wait jd-home-pill">Modeled at {overview.apyPct}% APY, variable</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

export default function TreasurySummary({ read, onRetry }: { read: TreasuryRead; onRetry: () => void }) {
  let body: React.ReactNode;
  if (read.kind === 'loading') {
    body = (
      <div className="jd-home-treasury-body" aria-hidden="true">
        <div className="jd-home-tiles">
          {[0, 1, 2].map((i) => (
            <div key={i} className="jd-home-tile">
              <div className="jd-skel h-4 w-24 rounded-md motion-safe:animate-pulse" />
              <div className="jd-skel mt-1 h-7 w-36 rounded-md motion-safe:animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  } else if (read.kind === 'no_access') {
    body = <Message>Your membership doesn&rsquo;t cover Treasury. Ask an owner.</Message>;
  } else if (read.kind === 'error') {
    body = <Message onRetry={onRetry}>Couldn&rsquo;t load Treasury.</Message>;
  } else {
    const { overview } = read;
    const balances = overview.balances;
    if (overview.wallet === 'none') {
      body = <Message>Treasury opens once your business wallet is set up.</Message>;
    } else if (overview.wallet === 'off') {
      body = <Message>Splashz hasn&rsquo;t switched business wallets on for this workspace.</Message>;
    } else if (overview.wallet === 'network') {
      body = <Message>Treasury can&rsquo;t read balances on the network this server keeps business wallets on.</Message>;
    } else if (overview.wallet === 'error' || !balances || !('usdcMinor' in balances)) {
      body = <Message onRetry={onRetry}>We couldn&rsquo;t read your Treasury balances from Sui.</Message>;
    } else {
      body = <Tiles overview={{ ...overview, balances }} />;
    }
  }

  return (
    <section aria-labelledby="home-treasury" className="dash-block jd-home-slab jd-home-panel">
      <div className="jd-home-panel-head">
        <h2 id="home-treasury" className="jd-home-h2">
          <Vault size={18} aria-hidden="true" className="jd-home-icon" />
          Treasury
        </h2>
        <Link href="/dashboard/treasury" className="jd-home-link">
          Open Treasury
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
      {body}
      <div className="jd-home-treasury-foot">
        <span className="jd-home-foot-note">
          <Info size={15} aria-hidden="true" className="jd-home-icon" />
          <span>Interest-based, not Shariah-compliant in our assessment.</span>
        </span>
        <span className="flex flex-wrap gap-2">
          <Link href="/dashboard/treasury" className="dash-btn dash-btn-ghost">
            <ArrowUpRight size={15} aria-hidden="true" />
            Withdraw
          </Link>
          <Link href="/dashboard/treasury" className="dash-btn dash-btn-gold">
            <Plus size={15} aria-hidden="true" />
            Add money
          </Link>
        </span>
      </div>
    </section>
  );
}
