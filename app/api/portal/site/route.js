import { getActivePortalSession, unauthorized } from "@/lib/auth";
import { ok } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { memberSiteModel } from "@/lib/site-geo";
import { ensurePlotOwnerDetailTable } from "@/lib/provision";
import { memberView } from "@/lib/owner-detail";
import { previewRing } from "@/lib/geo-fit";

// The member's own erven in full, with what they entered about each, and every
// other erf only as an unlabelled shape so the 3D view can show the neighbours as
// blocks. The member id comes from the session, never from the request.
export async function GET() {
  const session = await getActivePortalSession();
  if (!session) return unauthorized();
  await ensurePlotOwnerDetailTable();
  const model = await memberSiteModel(session.id, "river-edge");
  if (!model) return ok({ ready: false, mine: [] });
  const rows = await prisma.plotOwnerDetail.findMany({
    where: { memberId: session.id, plotId: { in: model.mine.map((p) => p.id) } },
  });
  const byPlot = new Map(rows.map((r) => [r.plotId, r]));
  const mine = model.mine.map((p) => {
    const row = byPlot.get(p.id);
    const view = memberView(row);
    return {
      ...p,
      details: view,
      coordsLocked: Boolean(row?.coordsLockedAt),
      // Corners the member entered but staff have not locked yet: drawn as a dashed
      // outline on their own map only. Nothing else moves until staff lock them.
      pendingRing: row && !row.coordsLockedAt ? previewRing(view.corners) : null,
    };
  });
  return ok({ ready: true, boundary: model.boundary, features: model.features.filter((f) => f.kind !== "UNNUMBERED_ERF"), others: model.others, mine });
}
