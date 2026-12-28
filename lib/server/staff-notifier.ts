/** A message to the staff address, when there is one. An e-mail that cannot be sent undoes nothing: the console lists the same thing. */
import 'server-only';

import { resolveEmailTransport } from '@/lib/auth/email-transport';

export async function tellStaff(message: { subject: string; text: string; /** The console page to open. */ path: string }): Promise<void> {
  const to = (process.env.ADMIN_EMAIL ?? '').trim();
  if (!to) return;
  const link = `${(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}${message.path}`;
  try {
    await resolveEmailTransport(process.env).sendMessage({ to, subject: message.subject, text: `${message.text}\n\n${link}`, link });
  } catch (error) {
    console.warn('[staff] the e-mail could not be sent', error instanceof Error ? error.name : 'unknown');
  }
}
