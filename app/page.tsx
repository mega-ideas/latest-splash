import "@/styles/jade-landing.css";
import "@/styles/jade-landing-a.css";
import "@/styles/jade-landing-b.css";
import JadeLanding from "@/components/landing/jade/JadeLanding";
import Opening from "@/components/landing/jade/Opening";
import { landingFaq } from "@/content/landing-faq";
import { BRAND } from "@/content/brand";
import StructuredData from "@/components/landing/StructuredData";
import { scheduleToWire } from "@/lib/fees/copy";
import { publicPrices } from "@/lib/fees/fee-config";
import { DEFAULT_SECOND_APPROVAL_MINOR } from "@/lib/transfer/plan";

/**
 * The landing route: the Jade landing (handoff 19 Dec 2026, shortened 25 Dec
 * 2026), one responsive
 * page for phone, tablet and desktop. Every fee on it comes from the fee
 * schedule in force; the "second owner approves" line comes from the
 * default in lib/transfer/plan.ts. The structured data (Organization,
 * WebSite, FAQPage) is rendered by components/landing/StructuredData.tsx
 * from content/brand.ts and the same FAQ list the page shows, so search
 * results, answer engines and the page say the same thing.
 */

export default async function Home() {
  // Splash's prices, from the fee schedule in force: the live FeeConfig when
  // it can be read, the approved price list when it cannot
  // (lib/fees/fee-config.ts). Never typed into the page. While the
  // FeeConfig's fees are off, the page says no Splash fee is charged yet.
  const { schedule, feesOn } = await publicPrices();
  const faq = landingFaq(schedule, { feesOn });

  return (
    <>
      <StructuredData faq={faq} />
      <Opening />
      <JadeLanding
        fees={{ schedule: scheduleToWire(schedule), feesOn }}
        thresholdMinor={DEFAULT_SECOND_APPROVAL_MINOR.toString()}
        faq={faq}
        supportEmail={BRAND.supportEmail}
        copyright={BRAND.copyright()}
      />
    </>
  );
}
