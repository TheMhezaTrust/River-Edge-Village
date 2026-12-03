import MySiteView from "@/components/portal/MySiteView";

export const dynamic = "force-dynamic";

export const metadata = { title: "My Site in 3D · Member Portal" };

// The data loads client-side from /api/portal/site, which reads the member from
// the session cookie; the layout above has already turned away anyone without one.
export default function PortalSitePage() {
  return <MySiteView />;
}
