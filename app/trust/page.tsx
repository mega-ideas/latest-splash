import type { Metadata } from 'next';

import TrustCompliance from '@/components/compliance/TrustCompliance';
import PageFrame from '@/components/legal/PageFrame';

const legalApproved = process.env.LEGAL_APPROVED === 'true';

export const metadata: Metadata = {
  title: 'Trust | Splashz',
  description:
    'Your money sits in your own wallet and we hold no key to it. What Splashz can and cannot do, how every business is checked, what each receipt proves, and what is not finished yet.',
  // Draft until counsel signs off: keep the page out of indexes.
  robots: legalApproved ? undefined : { index: false, follow: false },
};

export default function TrustPage() {
  return (
    <PageFrame call>
      <TrustCompliance />
    </PageFrame>
  );
}
