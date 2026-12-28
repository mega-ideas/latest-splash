import Link from 'next/link';

import { FEE_COMPARISON_SOURCE as SOURCE, WORLD_AVERAGE, comparisonRate } from '@/lib/landing/fee-comparison';
import type { WhyProps } from '@/lib/landing/why';

const out = { target: '_blank', rel: 'noopener noreferrer' };

/** The notice a schedule needs before it starts. */
const NOTICE = "Splashz fees start only after 24 hours' public notice. ";

const World = () => (
  <>
    Worldwide, a business payment costs {comparisonRate(WORLD_AVERAGE.bps)} on average, says the{' '}
    <a href={WORLD_AVERAGE.url} {...out}>
      {WORLD_AVERAGE.name}
    </a>
    .
  </>
);

/** Where the figures of the others come from, and when ours start. */
export const WhySource = ({ fees, className }: WhyProps & { className: string }) => (
  <p className={className}>
    {fees.feesOn ? '' : NOTICE}Banks and apps: the average from {SOURCE.from} in {SOURCE.period},<span className="jlv-more"> exchange rate included, by its regulator, the</span>{' '}
    <a href={SOURCE.url} {...out}>
      {SOURCE.name}
    </a>
    .
    <span className="jlv-more">
      {' '}
      A wallet gets USDC, so nothing is exchanged. <World />
    </span>
  </p>
);

/** The same in one line, on the board under a house in the street. */
export const WhyNote = ({ fees, ours }: WhyProps & { ours: boolean }) => (
  <p className="jlw-fine">
    {ours ? (
      <>
        {fees.feesOn ? '' : NOTICE}
        <Link href="/notes/security">How we keep your money yours</Link>
      </>
    ) : (
      <>
        Average from {SOURCE.from} in {SOURCE.period}, exchange rate included,{' '}
        <a href={SOURCE.url} {...out}>
          {SOURCE.name}
        </a>
        .
        <span className="jlw-more">
          {' '}
          <World />
        </span>
      </>
    )}
  </p>
);
