/**
 * The business check sits in the same frame as every dashboard page (handoff
 * 19 Dec 2026, Dashboard-Setup, the KYB screen): the sidebar, the top bar and
 * Ask Zeke. It is reached from the shell's Verification button and from
 * Account setup. The route stays /settings/kyb because sign-up, emails and the
 * read-only banner already point there; the layout is the dashboard's own,
 * unchanged, the way app/queue/layout.tsx reuses it.
 */
import type { Viewport } from 'next';

export { default } from '../../dashboard/layout';

// Next reads segment config statically, so it cannot be re-exported; these
// repeat the dashboard layout's own values.
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
