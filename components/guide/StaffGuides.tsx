'use client';

import { useCallback, type ReactNode } from 'react';

import { STAFF_GUIDES } from '@/content/guides-staff';
import { adminConsolePath } from '@/lib/admin-routing';
import { staffPage } from '@/lib/guide/pages';
import { GuideProvider, useHere } from './Guide';

/** The staff console's guides. Nobody offers them: staff open them with the Guide button. */
export default function StaffGuides({ hostname, children }: { hostname: string | null; children: ReactNode }) {
  const linkTo = useCallback((href: string) => adminConsolePath(href.replace('/admin', '') || '/', hostname), [hostname]);
  return <GuideProvider guides={STAFF_GUIDES} page={staffPage(useHere())} linkTo={linkTo}>{children}</GuideProvider>;
}
