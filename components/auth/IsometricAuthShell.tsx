import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, Building2, Check, Globe2, LockKeyhole } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The frame every sign-in page sits in: sign in, sign up, forgot password,
 * reset password and confirm email. Jade design (19 Dec 2026 handoff,
 * Login and Signup boards): a dark teal story panel on the left, the form on
 * white on the right, one slab card around both.
 *
 * The left panel has two stories, one for people coming back (`signin`) and
 * one for people opening an account (`signup`). Only the picture changes
 * between the steps of a flow, as in the design, so the page never jumps.
 */

export type AuthStory = 'signin' | 'signup';
export type AuthArt = 'machine' | 'port' | 'keys' | 'mail';

const STORIES: Record<AuthStory, { kicker: string; headline: readonly string[]; lede: string; points: readonly string[] }> = {
  signin: {
    kicker: 'Splashz for business',
    headline: ['Pay anyone.', 'Keep every proof.'],
    lede: 'Your money stays in your own business wallet. Splashz runs the payments around it.',
    points: ['Owners approve every payment', 'Settles on Sui in seconds', 'A receipt for every payment'],
  },
  signup: {
    kicker: 'One operating layer',
    headline: ['Move dollars,', 'settle anywhere,', 'keep every proof.'],
    lede: 'Pay suppliers and teams in stablecoins. Your money stays in your own business wallet.',
    points: ['Settles on Sui in seconds', 'Records you control, kept on Walrus', 'Business check and audit trail built in'],
  },
};

const ART: Record<AuthArt, { src: string; width: number; height: number; size: string }> = {
  machine: { src: '/jade/auth-machine.webp', width: 960, height: 689, size: 'w-[470px]' },
  port: { src: '/jade/auth-port.webp', width: 392, height: 300, size: 'w-[430px]' },
  keys: { src: '/jade/auth-keys.webp', width: 306, height: 300, size: 'w-[330px]' },
  mail: { src: '/jade/auth-mail.webp', width: 760, height: 615, size: 'w-[390px]' },
};

type IsometricAuthShellProps = {
  children: ReactNode;
  /** Small line above the form title. Sign up uses a building, the rest a building too, per the design. */
  eyebrow: string;
  title: string;
  description: ReactNode;
  story?: AuthStory;
  art?: AuthArt;
};

export default function IsometricAuthShell({
  children,
  eyebrow,
  title,
  description,
  story = 'signin',
  art = 'machine',
}: IsometricAuthShellProps) {
  const side = STORIES[story];
  const picture = ART[art];

  return (
    <main className="iso-auth jade">
      <header className="iso-auth-header">
        <div className="iso-auth-header-row">
          <Link href="/" className="iso-auth-back">
            <ArrowLeft aria-hidden="true" />
            Back to Splashz
          </Link>
          <Link href="/" className="iso-auth-brand" aria-label="Splashz home">
            <Image src="/jade/splash-logo.png" alt="" width={36} height={36} priority />
            <span>
              <strong>Splashz</strong>
              <small>Stablecoin payments for businesses</small>
            </span>
          </Link>
          <span className="iso-auth-secure"><LockKeyhole aria-hidden="true" /> Secure workspace</span>
        </div>
      </header>

      <div className="iso-auth-frame">
        <section className="iso-auth-shell">
          <aside className="iso-auth-visual">
            <p className="iso-auth-kicker"><Globe2 aria-hidden="true" /> {side.kicker}</p>
            <h2 className="iso-auth-headline">{side.headline.map((line) => <span key={line} className="iso-auth-headline-line">{line}</span>)}</h2>
            <p className="iso-auth-lede">{side.lede}</p>
            <div className="iso-auth-art">
              <Image
                key={art}
                src={picture.src}
                alt=""
                width={picture.width}
                height={picture.height}
                className={picture.size}
                priority
              />
            </div>
            <ul className="iso-auth-proof">
              {side.points.map((point) => (
                <li key={point}><span aria-hidden="true"><Check /></span>{point}</li>
              ))}
            </ul>
          </aside>

          <section className="iso-auth-form-panel">
            <div className="iso-auth-form-inner">
              <div className="iso-auth-form-heading">
                <p><Building2 aria-hidden="true" /> {eyebrow}</p>
                <h1>{title}</h1>
                <span>{description}</span>
              </div>
              {children}
            </div>
          </section>
        </section>

        <p className="iso-auth-legal">
          © 2026 Move Labs Tech Sdn Bhd. Splashz is software, operating as a SaaS. It never holds your money. Not available to US persons.
        </p>
      </div>
    </main>
  );
}
