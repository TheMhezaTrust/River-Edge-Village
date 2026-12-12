import { redirect } from "next/navigation";
import { getActivePortalSession } from "@/lib/auth";
import PortalLogin from "@/components/portal/PortalLogin";

export const metadata = { title: "Member Login", robots: { index: false } };

// Members only — no staff sign-in is advertised anywhere on this page. /portal
// renders the very same component inside the portal shell instead of the public
// site chrome, so the two cannot drift apart.
export default async function LoginPage() {
  if (await getActivePortalSession()) redirect("/portal/dashboard");

  return (
    <section className="py-20 bg-earth-50 min-h-[70vh]">
      <div className="mx-auto max-w-7xl px-4">
        <PortalLogin />
      </div>
    </section>
  );
}
