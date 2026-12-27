'use client';

import JadeLoader from '@/components/loading/JadeLoader';

/**
 * The full-screen wait while sign-in finishes (the login page, the zkLogin
 * callback): the same Jade loader as the routes, so going on to the
 * dashboard carries the same steps instead of a second, different screen.
 */
export default function SplashLoading({ label = 'Loading your dashboard' }: { label?: string }) {
  return <JadeLoader variant="app" title={label} />;
}
