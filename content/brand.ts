/**
 * Brand as configuration.
 *
 * One module for the name, the domain and the support address, so a rename
 * is a config change rather than a hunt through seven files. Two things are
 * deliberate:
 *
 * - `legalEntity` is the company that operates Splashz, as the 19 Dec 2026
 *   handoff names it. The Labuan name that used to sit in the footer was
 *   never incorporated and belongs to the trademark holder blocking the
 *   mark; scripts/copy-rules.mjs keeps it banned.
 * - The support address literal lives here and nowhere else.
 *   tests/landing-and-numbers.test.mjs fails the build if it reappears.
 *
 * Flagged to Sky before launch: the brand name itself, the domain the site
 * is served from, and the support mailbox are all decisions this file only
 * records.
 */

const DEFAULT_SITE_URL = 'https://splash.finance';
const DEFAULT_SUPPORT_EMAIL = 'support@splashz.xyz';

function siteUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? '').trim();
  if (!configured || configured.startsWith('http://localhost')) return DEFAULT_SITE_URL;
  return configured.replace(/\/+$/, '');
}

function supportEmail(): string {
  return (process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '').trim() || DEFAULT_SUPPORT_EMAIL;
}

/** Sky, 26 Dec 2026: the brand is spelled Splashz. */
const name = 'Splashz';
const legalEntity: string | null = 'Move Labs Tech Sdn Bhd';

export const BRAND = {
  name,
  /** The operating company (handoff 19 Dec 2026). */
  legalEntity,
  siteUrl: siteUrl(),
  domain: new URL(siteUrl()).host,
  supportEmail: supportEmail(),
  /** The founders the footer credits, each with their own X profile. */
  founders: [
    { name: 'Sky', role: 'Founder', x: 'https://x.com/7Skyyy__' },
    { name: 'Sebastian', role: 'Co-founder', x: 'https://x.com/sebestdebest' },
  ],
  /** The footer line: the operating company once one is set, else the brand. */
  copyright(year: number = new Date().getFullYear()): string {
    return `© ${year} ${legalEntity ?? name}.`;
  },
} as const;

/** A sentence shared with the dashboard, which still writes Splash, as the public pages spell the brand. */
export const named = (text: string) => text.replace(/\bSplash\b/g, name);
