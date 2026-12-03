import { guard } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { staffSiteGeometry } from "@/lib/site-geo";
import { latestFit } from "@/lib/geo-fit";

// The farm boundary, roads, dams and open space for the staff map, plus the last
// re-fit so the screen can say how far the derived map is from the GPS evidence.
// Per-erf shapes come with /api/plots, which already carries every plot row.
export async function GET(req) {
  const { error } = await guard("plots:view");
  if (error) return error;
  const slug = req.nextUrl.searchParams.get("project") || "river-edge";
  const site = await staffSiteGeometry(slug);
  if (!site) return bad("Project not found", 404);
  const fit = await latestFit(site.project.id);
  return ok({
    boundary: site.boundary,
    features: site.features,
    fit: fit ? { kind: fit.kind, plotsUsed: fit.plotsUsed, pairs: fit.pairs, rmsM: fit.rmsM, maxShiftM: fit.maxShiftM, at: fit.createdAt } : null,
  });
}
