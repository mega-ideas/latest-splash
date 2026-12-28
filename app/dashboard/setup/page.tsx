import { redirect } from 'next/navigation';
import { Check } from 'lucide-react';

import SetupStepper from '@/components/onboarding/SetupStepper';
import { getCustomerSession } from '@/lib/server/customer-auth';
import { readOnboardingState, type OnboardingState } from '@/lib/server/onboarding';

export const dynamic = 'force-dynamic';

/**
 * Account setup. The state is derived server-side on every render: flipping
 * a KYB state in the admin console changes step 3 here with no writes, which
 * is the whole argument for not storing progress. Until the four required
 * steps are done it sits on the rail; after that, under Settings.
 */
export default async function SetupPage() {
  const session = await getCustomerSession();
  if (!session) redirect('/login');

  let state: OnboardingState | null = null;
  try {
    state = await readOnboardingState(session);
  } catch {
    state = null;
  }

  return (
    <div className="jade mx-auto w-full max-w-6xl px-4 py-8">
      <p className="flex items-center gap-2 text-[14px] font-bold text-[var(--ink-outline)]">
        <Check aria-hidden="true" className="h-4 w-4 text-[var(--mint-jade-text)]" />
        Getting started
      </p>
      <h1 className="dash-title mt-2">Account setup</h1>
      <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-[var(--ink-sub)]">
        Everything your business needs before money can move, and what helps after.
      </p>

      <div className="mt-8">
        {state ? (
          <SetupStepper state={state} />
        ) : (
          <section className="dash-surface p-6" role="status">
            <h2 className="text-lg font-bold text-[var(--ink-outline)]">Your setup could not be read just now</h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--ink-sub)]">
              Splashz could not reach your account&rsquo;s records, so it cannot show which steps are done. Nothing was changed. Reload the page in a moment; if it keeps happening, contact Splashz support.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
