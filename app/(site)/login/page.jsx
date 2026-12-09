import { redirect } from "next/navigation";
import { getStaffSession, getActivePortalSession } from "@/lib/auth";
import LoginChooser from "@/components/site/LoginChooser";

export const metadata = { title: "Sign In", robots: { index: false } };

export default async function LoginPage({ searchParams }) {
  const { to } = await searchParams;

  // Both sign-ins are always on the page now, so `to` no longer picks a tab — it only
  // says which session to honour. The navbar's staff entrance still sends ?to=staff.
  if (to === "staff") {
    if (await getStaffSession()) redirect("/workstation");
  } else if (await getActivePortalSession()) {
    redirect("/portal/dashboard");
  }

  return (
    <section className="py-20 bg-earth-50 min-h-[70vh]">
      <div className="mx-auto max-w-7xl px-4">
        <LoginChooser />
      </div>
    </section>
  );
}
