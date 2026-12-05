import { notFound } from "next/navigation";
import { getStaffSession } from "@/lib/auth";
import { can } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { getAnalytics } from "@/lib/analytics";
import AnalyticsDashboard from "@/components/ws/AnalyticsDashboard";

export const metadata = { title: "Traffic Analytics", robots: { index: false } };
export const dynamic = "force-dynamic";

// Open to every signed-in staff role through analytics:view, which is what the
// sidebar filters on too. A caller without it still gets a 404 rather than a 403,
// matching the other gated pages here. The layout above has already redirected an
// unauthenticated visitor to the login page; the session check below is the second
// wall, so this page cannot be opened up by accident if it is ever moved out of the
// (app) group.
export default async function AnalyticsPage() {
  const session = await getStaffSession();
  if (!session) notFound();
  // The figures are aggregates over public page views — no member record and no Trust
  // financial — but a database problem is reported here rather than crashing the
  // route, because a bare "server-side exception (Digest: …)" page tells the person
  // staring at it nothing and offers nothing to do. The access check sits inside the
  // same block because the account lookup behind it is a database call too, and a
  // connection failure there is exactly the case worth showing plainly.
  //
  // The role is read straight from the account rather than resolved through
  // ensureSuperAdmin / ensureView963Owner: every role holds analytics:view, so
  // neither backend-only designation can change the answer.
  let data = null;
  let error = null;
  try {
    const user = await prisma.user.findUnique({
      where: { id: session.id },
      select: { isActive: true, role: true },
    });
    if (!user?.isActive || !can(user, "analytics:view")) notFound();
    data = await getAnalytics(30);
  } catch (e) {
    // notFound() signals by throwing, so its own error has to keep travelling:
    // swallowing it would turn an access refusal into an "analytics failed" card.
    if (e?.digest === "NEXT_NOT_FOUND") throw e;
    error = e?.message || "Could not load analytics";
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-gray-900">Traffic Analytics</h1>
        <div className="card p-6 text-sm text-red-700">
          <p className="font-semibold mb-1">Analytics could not be loaded.</p>
          <p className="text-xs text-gray-600 break-words">{error || "No data available."}</p>
        </div>
      </div>
    );
  }

  return <AnalyticsDashboard data={data} />;
}
