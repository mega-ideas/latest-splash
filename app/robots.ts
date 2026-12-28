import type { MetadataRoute } from "next";

import { BRAND } from "@/content/brand";

/**
 * Crawl rules. The public pages (the landing, the notes, and the legal and
 * trust pages once counsel signs off) are open; everything behind sign-in,
 * the API, the staff console, the dev preview, and the private payment and
 * receipt links is not. Disallow is a request to crawlers, not access
 * control: those routes are still guarded by their own auth.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/dashboard",
        "/api/",
        "/admin",
        "/dev-shell-preview",
        "/queue",
        "/settings",
        "/onboarding",
        "/pay/",
        "/receipt/",
        "/forgot-password",
        "/reset-password",
        "/verify-email",
      ],
    },
    sitemap: `${BRAND.siteUrl}/sitemap.xml`,
    host: BRAND.siteUrl,
  };
}
