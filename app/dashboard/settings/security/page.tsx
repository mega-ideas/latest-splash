import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import PasskeyEnrolment from '@/components/auth/PasskeyEnrolment';
import { WhoLooksAfter } from '@/components/security/SecurityRadar';
import SecuritySteps from '@/components/security/SecuritySteps';
import TrustedDevices from '@/components/security/TrustedDevices';
import WaysToSignIn from '@/components/security/WaysToSignIn';
import StopAccount from '@/components/wallet/StopAccount';
import KeysCard from '@/components/wallet/keys/KeysCard';
import { careLines } from '@/lib/security/status';

/**
 * Security: what is left to do, the passkey that signs this person's approvals and where it is kept, the ways they sign
 * in, the devices they trust, what to do when locked out (the wallet's half opens Lost or changed key), and the owner's emergency stop (components/wallet/StopAccount.tsx, shown once
 * there is an account).
 *
 * No payment is approved here: payments are signed where they are made.
 *
 * It sits inside the dashboard frame, under Settings, so it reads as the Security tab's "Manage" and not as a separate
 * site. The layout resolves the session (app/dashboard/layout.tsx); the old /settings/security redirects here. The radar
 * in the top bar opens it too (components/security/SecurityRadar.tsx). Styles: styles/jade-security.css.
 */
export const dynamic = 'force-dynamic';

export default function SecuritySettingsPage() {
  return (
    <div className="jd-sec mx-auto w-full max-w-3xl">
      <Link href="/dashboard/settings#security" className="jd-sec-back">
        <ArrowLeft aria-hidden="true" />
        Back to settings
      </Link>

      <header className="jd-sec-top">
        <h1 className="dash-title">Security</h1>
        <p className="jd-sec-desc">Keep your account safe, and make sure you can always get back in.</p>
      </header>

      <SecuritySteps />

      <section id="passkey" className="dash-block jd-sec-card" aria-labelledby="passkey-title">
        <PasskeyEnrolment />
      </section>

      <KeysCard />

      <WaysToSignIn />

      <TrustedDevices />

      <section id="lost" className="dash-block jd-sec-card jd-sec-words" aria-labelledby="lost-title">
        <h2 id="lost-title">If you get locked out</h2>
        <dl>
          <div>
            <dt>You cannot sign in</dt>
            <dd>
              Use your other way to sign in. No other way? Another owner removes your old account under{' '}
              <Link href="/dashboard/settings#team">Team and roles</Link>, adds your new one as Staff, then makes you an owner again.
            </dd>
          </div>
          <div>
            <dt>It asks for a code, and you have none of your devices</dt>
            <dd>Use a recovery code, or your passkey if your Google or Apple account has it. Neither? Write to Support.</dd>
          </div>
          <div>
            <dt>You lost your passkey, and it was saved</dt>
            <dd>Sign in to the account you saved it to on a new device. The passkey is there, and nothing else changes.</dd>
          </div>
          <div>
            <dt>You lost it, and it was not saved</dt>
            <dd>
              Open <Link href="/dashboard/settings/security/lost-key">Lost or changed key</Link>. We check that it is you, another owner or
              your backup key says yes, and you make a new one. Splashz holds no key, so without them we cannot open the wallet for you.
            </dd>
          </div>
        </dl>
      </section>

      <StopAccount />

      <div className="dash-block jd-sec-card">
        <WhoLooksAfter lines={careLines()} />
      </div>

      <section className="dash-block jd-sec-card jd-sec-words" aria-labelledby="security-words-title">
        <h2 id="security-words-title">What these words mean</h2>
        <dl>
          <div>
            <dt>Passkey</dt>
            <dd>
              A key unlocked with your face, fingerprint or PIN. There are no secret words to write down or lose, and nobody can read it, not
              even you. It works on Splashz only: it cannot be copied into another wallet app, and another site cannot ask for it.
            </dd>
          </div>
          <div>
            <dt>Post-quantum</dt>
            <dd>
              Future computers may break today&rsquo;s signatures. Your wallet is on Sui, which already accepts the newer kind. When phones and
              laptops can make one, you can add it to your wallet.
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
