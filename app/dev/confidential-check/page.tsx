import { notFound } from 'next/navigation';

import ConfidentialCheck from '@/components/dev/ConfidentialCheck';
import { pageAllowed } from '@/lib/server/confidential-check';
import { getCustomerSession } from '@/lib/server/customer-auth';

export const dynamic = 'force-dynamic';

export const metadata = { robots: { index: false, follow: false } };

/**
 * A developer tool: not found in production, when signed out, and for anyone
 * whose email is not in CONFIDENTIAL_CHECK_ALLOWED_EMAILS. In production
 * proxy.ts answers 404 before this page is reached.
 */
export default async function Page() {
  if (!(await pageAllowed(process.env, async () => (await getCustomerSession())?.email))) notFound();
  return <ConfidentialCheck />;
}
