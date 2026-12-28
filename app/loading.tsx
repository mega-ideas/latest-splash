import Image from 'next/image';

import JadeLoader from '@/components/loading/JadeLoader';

/*
 * Route-level loading screen (Jade handoff, Loading.dc.html, 19 Dec 2026).
 * The signed-in app gets the teal "Securing your session" screen; the public
 * site a light, tiny one. Both show their three steps finishing, then go on
 * as soon as the route is ready (components/loading/JadeLoader.tsx). The
 * marks are sized here: 32 and 74 px, never the full-size file.
 */
export default function Loading() {
  return (
    <JadeLoader
      marks={{
        brand: <Image src="/jade/splash-logo-white.png" alt="" width={32} height={32} sizes="32px" priority />,
        app: <Image src="/jade/splash-logo-white.png" alt="" width={74} height={74} sizes="74px" priority />,
        site: <Image src="/jade/splash-logo.png" alt="" width={74} height={74} sizes="74px" priority />,
      }}
    />
  );
}
