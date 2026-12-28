import type { MetadataRoute } from "next";

import { BRAND } from "@/content/brand";
import { NOTE_SLUGS } from "@/content/notes";

/**
 * The public pages, for crawlers. No `lastModified`: nothing in the repo
 * records when the landing or a note last changed, and a date made up at
 * build time would tell answer engines the page is fresher than it is.
 * The trust, privacy and terms pages are listed only once LEGAL_APPROVED is
 * set, matching their own noindex while they are drafts.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const legalApproved = process.env.LEGAL_APPROVED === "true";
  const paths = [
    "/",
    ...NOTE_SLUGS.map((slug) => `/notes/${slug}`),
    "/working-capital",
    ...(legalApproved ? ["/trust", "/privacy-policy", "/terms-of-service"] : []),
  ];
  return paths.map((path) => ({ url: path === "/" ? BRAND.siteUrl : `${BRAND.siteUrl}${path}` }));
}
