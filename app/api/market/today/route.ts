import { NextResponse } from 'next/server';

import { requireCustomerRequest } from '@/lib/server/customer-auth';
import { marketToday } from '@/lib/server/market-today';

export const dynamic = 'force-dynamic';

/**
 * Market today, for Home (lib/server/market-today.ts): the USDC peg from
 * DeepBook, USDY from Ondo's oracle, and the payout partner's USDC rates, each
 * with its source and time. Read only, for a signed-in customer; each source
 * is cached on the server, so a refresh costs no extra upstream read.
 */
export async function GET(request: Request) {
  const auth = await requireCustomerRequest(request);
  if (auth.response) return auth.response;
  return NextResponse.json(await marketToday(), { headers: { 'Cache-Control': 'private, max-age=30' } });
}
