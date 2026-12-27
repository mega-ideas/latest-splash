'use client';

import { Activity, RefreshCw } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { cn } from '@/lib/utils';

/**
 * Market today (Home): a few prices from sources Splash already reads, each
 * with where it came from and when (GET /api/market/today, built in
 * lib/server/market-today.ts). A price that could not be read says so and
 * shows no number; nothing here is a placeholder.
 */
export type MarketItem = {
  id: string;
  label: string;
  state: 'ok' | 'unavailable';
  value: string | null;
  unit: string | null;
  detail: string | null;
  tone: 'good' | 'warn' | 'plain';
  source: string;
  asOf: string | null;
};

export type MarketRead =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; items: MarketItem[]; generatedAt: string };

export default function MarketToday({ read, onRetry }: { read: MarketRead; onRetry: () => void }) {
  return (
    <section aria-labelledby="home-market" aria-busy={read.status === 'loading'} className="dash-block jd-home-slab jd-home-panel jd-mkt">
      <div className="jd-home-panel-head">
        <h2 id="home-market" className="jd-home-h2">
          <Activity size={18} aria-hidden="true" className="jd-home-icon" />
          Market today
        </h2>
        {read.status === 'ready' ? (
          <button type="button" onClick={onRetry} className="jd-home-link is-tight inline-flex min-h-11 items-center gap-1.5">
            <RefreshCw size={13} aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      </div>

      {read.status === 'loading' ? (
        <ul className="jd-mkt-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="jd-mkt-cell">
              <div className="jd-skel h-3.5 w-20 rounded-md motion-safe:animate-pulse" />
              <div className="jd-skel mt-3 h-7 w-28 rounded-md motion-safe:animate-pulse" />
              <div className="jd-skel mt-3 h-3 w-36 rounded-md motion-safe:animate-pulse" />
            </li>
          ))}
        </ul>
      ) : read.status === 'error' ? (
        <p className="jd-home-empty flex flex-wrap items-center gap-x-2" role="status">
          Couldn&rsquo;t load market prices.
          <button type="button" onClick={onRetry} className="jd-home-link inline-flex min-h-11 items-center gap-1 underline decoration-1 underline-offset-2">
            <RefreshCw size={13} aria-hidden="true" />
            Try again
          </button>
        </p>
      ) : read.items.length === 0 ? (
        <p className="jd-home-empty">No market prices to show.</p>
      ) : (
        <ul className="jd-mkt-grid">
          {read.items.map((item) => (
            <li key={item.id} className="jd-mkt-cell">
              <p className="jd-mkt-label">{item.label}</p>
              {item.state === 'ok' && item.value !== null ? (
                <p className="jd-mkt-value dash-num">
                  {item.unit === 'USD' ? '$' : ''}
                  {item.value}
                  {item.unit && item.unit !== 'USD' ? <span className="jd-mkt-unit">{item.unit}</span> : null}
                </p>
              ) : (
                <p className="jd-mkt-value is-none">Not available</p>
              )}
              {item.detail ? (
                <p className={cn('jd-mkt-detail', item.tone === 'good' && 'is-good', item.tone === 'warn' && 'is-warn')}>{item.detail}</p>
              ) : null}
              <p className="jd-mkt-source">
                {item.source}
                {item.asOf ? (
                  <>
                    {', '}
                    <LocalTime value={item.asOf} format="datetime" />
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
