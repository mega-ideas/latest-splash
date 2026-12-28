import { redirect } from 'next/navigation';

import '@/styles/jade-dashboard.css';
import IntentPicker from '@/components/onboarding/IntentPicker';
import { getCustomerSession } from '@/lib/server/customer-auth';
import { launchScope } from '@/lib/server/launch-scope';
import { readOnboardingState } from '@/lib/server/onboarding';

export const dynamic = 'force-dynamic';

/**
 * "How will you use Splash?": the one screen between signing up and the
 * dashboard. Orgs that already have payment history were backfilled to 'pay'
 * by migration 0019 and never see it; everyone else answers once. In the USDC
 * launch nobody is asked: paying suppliers is all there is to choose.
 */
export default async function IntentPage() {
  const session = await getCustomerSession();
  if (!session) redirect('/login');
  if (launchScope() === 'stablecoin') redirect('/dashboard/setup');

  // Already answered → straight to setup. Unreadable (no DB on this machine)
  // → the dashboard, which knows how to live without one.
  try {
    const state = await readOnboardingState(session);
    if (state.intent) redirect('/dashboard/setup');
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error) throw error; // the redirect itself
    redirect('/dashboard');
  }

  return (
    <main className="jd jade min-h-dvh px-4 py-14">
      <div className="mx-auto w-full max-w-5xl">
        <h1 className="dash-title">
          How will you use Splashz?
        </h1>
        <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-[var(--ink-sub)]">
          Pick the flow that matches what you&rsquo;re doing. It shapes your setup, and you can
          change it later in Settings. Verification and approvals work the same whichever you
          choose.
        </p>
        <div className="mt-8">
          <IntentPicker />
        </div>
      </div>
    </main>
  );
}
