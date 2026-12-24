import { resolveEmailTransport, type EmailTransport } from '../auth/email-transport.ts';
import type { StaffLink } from './staff-accounts.ts';

/**
 * Send a staff link to the person it is for. True when it was sent.
 *
 * The token goes after the `#`, which a browser never sends to a server, so it
 * stays out of access logs. Nobody else is ever shown it: whoever holds it sets
 * that person's password.
 */
export async function sendStaffLink(link: StaffLink, opts: { appUrl?: string; transport?: EmailTransport } = {}): Promise<boolean> {
  const base = (opts.appUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  try {
    await (opts.transport ?? resolveEmailTransport()).sendVerification({ to: link.to, url: `${base}/admin/join#${link.token}`, kind: 'staff_login' });
    return true;
  } catch (error) {
    console.error('[staff] a staff link could not be sent:', error instanceof Error ? error.message : error);
    return false;
  }
}
