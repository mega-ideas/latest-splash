import { BRAND } from "@/content/brand";

/**
 * The landing's structured data (JSON-LD), for search engines and answer
 * engines. A server component: the scripts are in the HTML the crawler
 * fetches, no client JavaScript involved.
 *
 * Nothing here is a new claim. The organisation's name, address, founders
 * and support mailbox come from content/brand.ts; the description is the
 * one the page has always carried; the FAQ is the same list the page
 * renders (content/landing-faq.ts), priced from the same schedule. No
 * licence, no settlement-time figure, no legal entity is asserted here.
 */

type Faq = ReadonlyArray<{ q: string; a: string }>;

const ORG_ID = `${BRAND.siteUrl}/#organization`;
const SITE_ID = `${BRAND.siteUrl}/#website`;

export function organizationJsonLd() {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: BRAND.name,
    url: BRAND.siteUrl,
    logo: `${BRAND.siteUrl}/splash-main-icon.png`,
    description:
      "Stablecoin payments for businesses, built on Sui. Pay suppliers and get paid across borders in digital dollars; your owners approve every payment, and Splashz never holds your money.",
    founder: BRAND.founders.map((f) => ({
      "@type": "Person",
      name: f.name,
      jobTitle: f.role,
      sameAs: [f.x],
    })),
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: BRAND.supportEmail,
    },
  };
}

export function websiteJsonLd() {
  return {
    "@type": "WebSite",
    "@id": SITE_ID,
    name: BRAND.name,
    url: BRAND.siteUrl,
    publisher: { "@id": ORG_ID },
  };
}

export function faqPageJsonLd(faq: Faq) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    isPartOf: { "@id": SITE_ID },
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}

/** JSON for a script tag: `<` escaped so no string can close the tag. */
function serialise(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export default function StructuredData({ faq }: { faq: Faq }) {
  const graph = {
    "@context": "https://schema.org",
    "@graph": [organizationJsonLd(), websiteJsonLd()],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serialise(graph) }} />
      {faq.length > 0 ? (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serialise(faqPageJsonLd(faq)) }} />
      ) : null}
    </>
  );
}
