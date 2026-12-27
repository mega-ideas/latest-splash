import { NextResponse } from 'next/server';

import { requireCustomerRequest } from '@/lib/server/customer-auth';
import { readJsonBody } from '@/lib/server/http';
import { requireSessionAccount } from '@/lib/server/session-account';
import { createSupportTicket, listSupportTickets, type SupportTicketType } from '@/lib/server/support';

export const dynamic = 'force-dynamic';

const allowedTypes = new Set<SupportTicketType>(['bug', 'feature', 'complaint', 'other']);

/** The workspace's own tickets with their replies, so they are still there after a reload. */
export async function GET(request: Request) {
  const auth = await requireCustomerRequest(request);
  if (auth.response) return auth.response;
  const accountCheck = await requireSessionAccount(auth.session);
  if (accountCheck.response) return accountCheck.response;

  return NextResponse.json({ tickets: await listSupportTickets(accountCheck.account.orgId) });
}

export async function POST(request: Request) {
  const auth = await requireCustomerRequest(request);
  if (auth.response) return auth.response;
  // The ticket belongs to the session's workspace, never one the request names.
  const accountCheck = await requireSessionAccount(auth.session);
  if (accountCheck.response) return accountCheck.response;

  const body = await readJsonBody(request);
  const type = String(body.type ?? 'other') as SupportTicketType;
  const subject = String(body.subject ?? '').trim();
  const message = String(body.message ?? '').trim();
  const email = String(body.email ?? '').trim();

  if (!allowedTypes.has(type)) {
    return NextResponse.json({ error: 'Unsupported ticket type' }, { status: 400 });
  }

  if (!subject || !message) {
    return NextResponse.json({ error: 'Subject and message are required' }, { status: 400 });
  }

  const ticket = await createSupportTicket(accountCheck.account.orgId, { type, subject, message, email });

  return NextResponse.json({ ticket }, { status: 201 });
}
