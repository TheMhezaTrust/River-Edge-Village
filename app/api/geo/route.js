import { guard } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { staffSiteGeometry } from "@/lib/site-geo";

// The farm boundary, roads, dams and open space for the staff map. Per-erf shapes
// come with /api/plots, which already carries every plot row.
export async function GET(req) {
  const { error } = await guard("plots:view");
  if (error) return error;
  const slug = req.nextUrl.searchParams.get("project") || "river-edge";
  const site = await staffSiteGeometry(slug);
  if (!site) return bad("Project not found", 404);
  return ok({
    boundary: site.boundary,
    features: site.features,
  });
}
