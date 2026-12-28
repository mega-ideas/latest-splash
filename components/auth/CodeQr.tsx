'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';

/** The code to scan with a phone. Drawn in this browser: the secret in it goes nowhere to become a picture. */
export default function CodeQr({ value, className }: { value: string; className: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((qr) => (qr.default ?? qr).toDataURL(value, { errorCorrectionLevel: 'M', margin: 1, width: 384 }))
      .then((out) => {
        if (live) setSrc(out);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [value]);
  return <span className={className}>{src ? <Image src={src} alt="A code to scan with your phone" width={184} height={184} unoptimized /> : null}</span>;
}
