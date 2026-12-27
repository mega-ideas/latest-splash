import { redirect } from 'next/navigation';

/**
 * The approval passkey's page moved inside the dashboard frame, under
 * Settings: app/dashboard/settings/security/page.tsx. Old links and
 * bookmarks land there; the dashboard layout signs people in first.
 */
export const dynamic = 'force-dynamic';

export default function SecuritySettingsRedirect() {
  redirect('/dashboard/settings/security');
}
