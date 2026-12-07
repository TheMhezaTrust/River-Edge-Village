import { prisma } from "./prisma.js";
import { ensureGeospatialTables } from "./provision.js";
import { parseWktPolygon, geomRank } from "./geo.js";

// One loader for the three audiences that see the map, each with its own
// projection. Which fields leave the server is decided here, where the rows are
// selected, so a page cannot show what its audience was never sent:
//
//   PUBLIC  — erf number and "available or not". An available erf also carries
//             its block, sold size and asking price, which the enquiry form shows
//             and the project page already publishes. A taken erf carries nothing
//             more: no holder, no price, and no reserved/sold distinction (a
//             reservation is a buyer's private business until it is a sale).
//   MEMBER  — the member's own erven in full; every other erf only as an
//             unlabelled shape, so the 3D village shows neighbours as blocks
//             without saying whose or which they are.
//   STAFF   — number, block, status and geometry source. Holders and prices
//             stay on the plots list, which already decides who may see them.

export async function loadProjectGeometry(slug = "river-edge") {
  await ensureGeospatialTables();
  const project = await prisma.project.findFirst({ where: { slug }, select: { id: true, name: true } });
  if (!project) return null;
  const [boundaries, features] = await Promise.all([
    prisma.farmBoundary.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "desc" } }),
    prisma.planFeature.findMany({ where: { projectId: project.id }, orderBy: { id: "asc" } }),
  ]);
  // The best boundary wins, newest first within the same source, so a surveyed
  // outline replaces the satellite fit the moment it is imported.
  const boundary = [...boundaries].sort((a, b) => geomRank(b.geomSource) - geomRank(a.geomSource))[0] || null;
  return {
    project,
    boundary: boundary
      ? { ring: parseWktPolygon(boundary.wkt), areaHa: boundary.areaHa, source: boundary.source, geomSource: boundary.geomSource }
      : null,
    features: features
      .map((f) => ({ id: f.id, kind: f.kind, label: f.label, widthM: f.widthM, color: f.color, ring: parseWktPolygon(f.wkt) }))
      .filter((f) => f.ring),
  };
}

async function loadErven(projectId, extraPlotSelect = {}) {
  const plots = await prisma.plot.findMany({
    where: { projectId },
    select: {
      id: true,
      number: true,
      status: true,
      ...extraPlotSelect,
      geometry: { select: { boundaryWkt: true, centroidLat: true, centroidLng: true, areaSqmMapped: true, geomSource: true } },
    },
  });
  return plots;
}

export async function publicSiteMap(slug) {
  const base = await loadProjectGeometry(slug);
  if (!base) return null;
  const plots = await loadErven(base.project.id, { block: true, sizeSqm: true, price: true });
  const erven = plots
    .filter((p) => p.geometry)
    .map((p) => {
      const available = p.status === "AVAILABLE";
      return {
        id: p.id,
        number: p.number,
        available,
        ring: parseWktPolygon(p.geometry.boundaryWkt),
        ...(available ? { block: p.block, sizeSqm: p.sizeSqm, price: p.price } : {}),
      };
    })
    .filter((e) => e.ring);
  return { ...base, erven };
}

export async function memberSiteModel(memberId, slug) {
  const base = await loadProjectGeometry(slug);
  if (!base) return null;
  const plots = await loadErven(base.project.id, { memberId: true, sizeSqm: true, block: true, certificateIssuedAt: true });
  const mine = [];
  const others = [];
  for (const p of plots) {
    if (!p.geometry) continue;
    const ring = parseWktPolygon(p.geometry.boundaryWkt);
    if (!ring) continue;
    if (p.memberId === memberId) {
      mine.push({
        id: p.id,
        number: p.number,
        block: p.block,
        sizeSqm: p.sizeSqm,
        areaSqmMapped: p.geometry.areaSqmMapped,
        geomSource: p.geometry.geomSource,
        certificateIssuedAt: p.certificateIssuedAt,
        centroid: [p.geometry.centroidLng, p.geometry.centroidLat],
        ring,
      });
    } else {
      others.push({ ring });
    }
  }
  return { boundary: base.boundary, features: base.features, mine, others };
}

export async function staffSiteGeometry(slug) {
  return loadProjectGeometry(slug);
}
