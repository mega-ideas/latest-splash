'use client';

import '@/styles/jade-radar.css';

import { SafetySteps } from '@/components/security/SecurityRadar';
import { useSecurity } from '@/lib/security/use-security';

/** The radar's steps, on the Security page itself. Nothing is drawn until they are read, and nothing when they cannot be. */
export default function SecuritySteps() {
  const { status } = useSecurity();
  if (!status) return null;
  return (
    <div className="dash-block jd-sec-card">
      <SafetySteps status={status} />
    </div>
  );
}
