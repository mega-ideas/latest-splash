/**
 * Approvals sits in the same frame as every other dashboard page (handoff
 * 19 Dec 2026, Dashboard-Approvals): the sidebar, the top bar and Ask Zeke.
 * The route stays /queue because approval links, emails and WhatsApp replies
 * already point there; the layout is the dashboard's own, unchanged.
 */
import type { Viewport } from 'next';

export { default } from '../dashboard/layout';

// Next reads segment config statically, so it cannot be re-exported; these
// repeat the dashboard layout's own values.
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
