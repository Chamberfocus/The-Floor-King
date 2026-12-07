import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { priceBookGate } from "@/lib/data/price-book";
import { getOrgSettings } from "@/lib/data/org";
import { AppShell, SIDEBAR_COOKIE } from "@/components/app-shell";
import { resolveUxShell, UX_SHELL_COOKIE } from "@/lib/nav";
import { LiveSync } from "@/components/live-sync";

// Authenticated pages are per-user and read cookies — never pre-render them.
export const dynamic = "force-dynamic";
/** Floor King AI on the FAB can take several tool rounds. */
export const maxDuration = 60;

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  // Customers use the dedicated portal, not the staff app.
  // A price-book login is a customer with no shop record. They never enter either.
  if (profile.role === "customer") {
    const priceBook = await priceBookGate(profile.id);
    if (priceBook) redirect("/price-book");
    redirect("/portal");
  }
  const org = await getOrgSettings();
  // Read here rather than in the client so a collapsed sidebar renders collapsed
  // on the first paint instead of flashing open.
  const jar = await cookies();
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const shell = resolveUxShell(jar.get(UX_SHELL_COOKIE)?.value);
  return (
    <AppShell profile={profile} org={org} defaultCollapsed={collapsed} shell={shell}>
      <LiveSync />
      {children}
    </AppShell>
  );
}
