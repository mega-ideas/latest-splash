import { redirect } from "next/navigation";

import KybSettings from "@/components/KybSettings";
import { getCustomerSession } from "@/lib/server/customer-auth";

export const dynamic = "force-dynamic";

/**
 * The business check, inside the dashboard frame (app/settings/kyb/layout.tsx).
 * The page title, the way back to Account setup and the form are all in
 * KybSettings, a client component. Nothing moves before the check is ACTIVE:
 * the money routes enforce that themselves (lib/server/company-gate.ts).
 */
export default async function KybPage() {
  const session = await getCustomerSession();

  if (!session) {
    redirect("/login");
  }

  return <KybSettings />;
}
