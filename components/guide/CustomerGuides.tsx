'use client';

import { useRouter } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';

import { GUIDES } from '@/content/guides';
import { pageLock, type NavLocks } from '@/lib/dashboard/nav';
import { pageOf } from '@/lib/guide/pages';
import type { LaunchScope } from '@/lib/launch-scope-rules';
import { askZeke, leaveForZeke } from '@/lib/oxwal/ask';
import { GuideProvider, useHere } from './Guide';

/** Zeke is already on this page. */
const QUIET_PAGES = ['/dashboard/zeke'];

/** The dashboard's guides, without the pages this launch has not opened yet, and with Zeke to ask. */
export default function CustomerGuides({ locks, scope, children }: { locks?: NavLocks; scope?: LaunchScope; children: ReactNode }) {
  const router = useRouter();
  const guides = useMemo(
    () => GUIDES.filter((g) => !pageLock(pageOf(g.start), locks, scope) && !(scope === 'stablecoin' && g.id === 'pay-schedule')),
    [locks, scope],
  );
  const zeke = useMemo(() => ({
    name: 'Zeke',
    ask: (question: string) => {
      // The floating Zeke answers beside the page. On a phone he is a page of his own, and the question waits there.
      if (askZeke(question)) return;
      leaveForZeke(question);
      router.push('/dashboard/zeke');
    },
  }), [router]);
  return <GuideProvider guides={guides} page={useHere()} zeke={zeke} quietPages={QUIET_PAGES}>{children}</GuideProvider>;
}
