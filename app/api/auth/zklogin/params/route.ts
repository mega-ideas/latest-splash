import { NextResponse } from 'next/server';

import type { OfferedProvider } from '@/lib/auth/sign-in-providers';
import { providerSetup, readyProviders, zkLoginEnabled } from '@/lib/auth/zklogin';
import { chooseMaxEpoch, fetchEpochInfo } from '@/lib/auth/zklogin-epoch';

/**
 * GET /api/auth/zklogin/params
 *
 * What the browser needs before it can start a sign-in with Google or
 * Microsoft: which of the two can complete here, each one's client id, and
 * which `maxEpoch` to bind the ephemeral key to. The pages show a button per
 * entry in `providers` and nothing else, so a provider that cannot complete
 * has no button.
 *
 * `maxEpoch` is computed here, not in the browser. It depends on where the
 * network is inside the current epoch, and a client that guessed would either
 * bind a key that expires in minutes or one the network rejects. The rule and
 * the reasoning live in lib/auth/zklogin-epoch.ts. Only Google needs it: a
 * Microsoft sign-in has no Sui address (mainnet does not accept Microsoft), so
 * it carries 0 and keeps working when the Sui network cannot be read.
 *
 * Nothing secret is returned. An OAuth client id is public by design — it
 * appears in the authorisation URL every user's browser sends. What is NOT
 * here is the user salt, which stays server-side.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
  const ready = zkLoginEnabled() ? readyProviders() : [];
  if (ready.length === 0) {
    // Switched on but not set up is a deployment mistake worth naming, not a
    // reason to render a button that cannot work.
    const google = providerSetup('google');
    return NextResponse.json(
      { enabled: false, providers: [], reason: google.ready ? '' : google.reason },
      { status: 200, headers: noStore },
    );
  }

  const google = ready.find((entry) => entry.provider === 'google');
  const info = google ? await fetchEpochInfo() : null;
  const decision = info ? chooseMaxEpoch(info) : null;

  const providers: OfferedProvider[] = [];
  // Refusing beats guessing: a maxEpoch derived from an invented epoch number
  // binds a key the network will not accept, so without one Google is not
  // offered until the network can be read again.
  if (google && decision) providers.push({ ...google, maxEpoch: decision.maxEpoch });
  const microsoft = ready.find((entry) => entry.provider === 'microsoft');
  if (microsoft) providers.push({ ...microsoft, maxEpoch: 0 });

  if (providers.length === 0) {
    return NextResponse.json(
      { enabled: false, providers, reason: 'The Sui epoch could not be read, so a sign-in window cannot be set.' },
      { status: 503, headers: noStore },
    );
  }

  return NextResponse.json(
    {
      enabled: true,
      providers,
      // Google's window on its own, for the sign-in log, support and
      // scripts/e2e-deployed.sh: why this window, not just what.
      ...(google && info && decision
        ? {
            provider: 'google',
            clientId: google.clientId,
            epoch: info.epoch,
            maxEpoch: decision.maxEpoch,
            epochSpan: decision.span,
            epochReason: decision.reason,
          }
        : {}),
    },
    { status: 200, headers: noStore },
  );
}
