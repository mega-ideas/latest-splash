'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';

/**
 * A deposit address as a QR code, made in the browser: the address is not
 * sent anywhere to draw it. Without it the address is still there to copy.
 */
export default function AddressQr({ value, label }: { value: string; label: string }) {
  const [code, setCode] = useState<{ value: string; src: string } | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((qr) => (qr.default ?? qr).toDataURL(value, { errorCorrectionLevel: 'M', margin: 1, width: 320 }))
      .then((src) => { if (live) setCode({ value, src }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [value]);
  // Never the code of an earlier address while the new one is being drawn.
  const src = code?.value === value ? code.src : null;
  return (
    <figure className="flex flex-col items-center gap-2 rounded-2xl border-2 border-[var(--mint-slab)] bg-white p-3">
      <span className="flex h-40 w-40 items-center justify-center">
        {src ? <Image src={src} alt={label} width={160} height={160} unoptimized /> : null}
      </span>
      <figcaption className="jw-small max-w-40 text-center">Scan it with your wallet app, then compare the address.</figcaption>
    </figure>
  );
}
