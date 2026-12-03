import { ok, bad } from "@/lib/api";
import { publicSiteMap } from "@/lib/site-geo";
import { rateLimit, clientIp } from "@/lib/rate-limit";

// The public site plan: where each erf is and whether it can still be bought.
// The Trust decided on 3 Dec 2026 to publish availability; holders, prices and the
// difference between reserved and sold stay private (see lib/site-geo.js). No
// staff or member session is read here, so this answer is the same for everyone.
export async function GET(req) {
  const limit = rateLimit(`site-map:${clientIp(req)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.allowed) return bad("Too many requests. Please wait a moment and try again.", 429);
  const map = await publicSiteMap("river-edge");
  if (!map || !map.erven.length) return ok({ ready: false });
  const res = ok({
    ready: true,
    boundary: map.boundary ? { ring: map.boundary.ring, geomSource: map.boundary.geomSource } : null,
    features: map.features.filter((f) => f.kind !== "UNNUMBERED_ERF"),
    erven: map.erven,
  });
  res.headers.set("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  return res;
}
