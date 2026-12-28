import Image from 'next/image';

/** The white Splash mark on a teal coin with a gold edge, so it still reads as a coin when it is side on. Decorative. */
export default function SplashCoin({ size = 64, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`jlt-coin ${className}`} style={{ width: size, height: size, fontSize: size }} aria-hidden>
      <span className="jlt-coin-body">
        {[-3, -2, -1, 0, 1, 2, 3].map((z) => (
          <i key={z} style={{ transform: `translateZ(${z * 0.018}em)` }} />
        ))}
        <span className="jlt-coin-face">
          <Image src="/jade/splash-logo-white.png" alt="" width={96} height={96} />
        </span>
        <span className="jlt-coin-face jlt-coin-back">
          <Image src="/jade/splash-logo-white.png" alt="" width={96} height={96} />
        </span>
      </span>
    </span>
  );
}
