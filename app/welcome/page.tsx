import { redirect } from 'next/navigation';

import { getCustomerSession } from '@/lib/server/customer-auth';
import { readOnboardingState } from '@/lib/server/onboarding';
import { firstPage } from '@/lib/setup-page/view';

export const dynamic = 'force-dynamic';

/**
 * Where a person goes right after signing in. Someone who has just opened a business has nothing on Home to read, so they
 * start at Account setup; once the first step is done, and for everyone else, it is Home. It draws nothing itself.
 */
export default async function WelcomePage() {
  const session = await getCustomerSession();
  if (!session) redirect('/login');
  const state = await readOnboardingState(session).catch(() => null);
  redirect(firstPage(state));
}
