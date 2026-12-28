import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Retired. It kept only a fingerprint of each file, and it filed a sign-up
 * with no business under a workspace named after its email domain, which other
 * people share. The company check (POST /api/company-check) replaced it.
 */
export async function POST() {
  return NextResponse.json(
    { error: 'This form has moved. Open Company check in Settings.', code: 'moved' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
