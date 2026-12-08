import { promises as fs } from "fs";
import path from "path";
import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { ringFromGeoJson, toWktPolygon, areaSqm } from "@/lib/geo";

// One-click load of the layout traced from the hand-drawn survey plan. The traced
// shapes ship with the app in data/geo so nobody has to find and upload a file; the
// button is the same password-confirmed, audited act as the GeoJSON import.
//
// What it writes, and what it deliberately does not:
//   - every traced erf becomes an UNNUMBERED_ERF PlanFeature: a blank shape with no
//     number. Numbers are typed in one by one from the map editor (/api/geo/label),
//     because the drawing carries none and guessing would tie a shape to the wrong
//     member.
//   - roads, open space and the dam become their own PlanFeatures.
//   - the traced outline becomes the FarmBoundary, but only for the Main
//     Administrator: moving the outer boundary says what the Trust owns.
//   - no Plot is created, no PlotGeometry is touched and no size is written. An erf
//     that is already mapped keeps its shape; loading the design only ever replaces
//     shapes that came from a design load, plus any unnumbered ones still waiting to
//     be labelled.
const ERVEN_FILE = "river-edge-design-erven.geojson";
const FEATURES_FILE = "river-edge-design-features.geojson";
const BATCH_PREFIX = "design";
const MAX_FEATURES = 4000;

async function readDesign(file) {
  const p = path.join(process.cwd(), "data", "geo", file);
  const raw = await fs.readFile(p, "utf8").catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function rowsOf(fc) {
  if (!fc || fc.type !== "FeatureCollection" || !Array.isArray(fc.features)) return [];
  const out = [];
  for (const f of fc.features) {
    const ring = ringFromGeoJson(f.geometry);
    if (!ring || ring.length < 4) continue;
    out.push({ props: f.properties || {}, ring, wkt: toWktPolygon(ring) });
  }
  return out;
}

export async function POST(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  if (!can(user, "settings:manage")) return forbidden();

  const b = await req.json().catch(() => ({}));
  const [ervenFc, featuresFc] = await Promise.all([readDesign(ERVEN_FILE), readDesign(FEATURES_FILE)]);
  if (!ervenFc || !featuresFc) return bad("The traced design files are missing from this deployment.", 500);

  const erven = rowsOf(ervenFc);
  const allFeatures = rowsOf(featuresFc);
  if (erven.length + allFeatures.length > MAX_FEATURES) return bad("The design file is far larger than this estate. Check it is the right file.");
  const boundary = allFeatures.find((f) => f.props.kind === "BOUNDARY") || null;
  const elements = allFeatures.filter((f) => f.props.kind !== "BOUNDARY");
  if (!erven.length) return bad("The traced design has no erven in it.", 400);

  const project = await prisma.project.findFirst({ where: { slug: b.projectSlug || "river-edge" }, select: { id: true, name: true } });
  if (!project) return bad("Project not found", 404);

  await ensureGeospatialTables();
  const [oldUnnumbered, oldDesign, oldBoundary, mapped] = await Promise.all([
    prisma.planFeature.count({ where: { projectId: project.id, kind: "UNNUMBERED_ERF" } }),
    prisma.planFeature.count({ where: { projectId: project.id, importBatch: { startsWith: BATCH_PREFIX } } }),
    prisma.farmBoundary.count({ where: { projectId: project.id, importBatch: { startsWith: BATCH_PREFIX } } }),
    prisma.plotGeometry.count({ where: { plot: { projectId: project.id } } }),
  ]);

  const areas = erven.map((e) => Math.round(areaSqm(e.ring)));
  const widths = elements.filter((f) => f.props.kind === "ROAD").map((f) => Number(f.props.widthM)).filter(Number.isFinite);
  const canBoundary = Boolean(boundary) && can(user, "geo:boundary");
  const report = {
    erven: erven.length,
    standardPlots: areas.filter((a) => Math.abs(a - 800) <= 120).length,
    smallest: areas.length ? Math.min(...areas) : 0,
    largest: areas.length ? Math.max(...areas) : 0,
    roads: widths.length,
    roadWidthsM: widths.length ? [Math.min(...widths), Math.max(...widths)] : [],
    openSpaces: elements.filter((f) => f.props.kind === "OPEN_SPACE").length,
    dams: elements.filter((f) => f.props.kind === "DAM").length,
    boundaryHa: boundary ? Math.round((areaSqm(boundary.ring) / 10000) * 10) / 10 : null,
    boundarySides: boundary ? boundary.ring.length - 1 : 0,
    replacesUnnumbered: oldUnnumbered,
    replacesDesignElements: oldDesign,
    mappedErvenKept: mapped,
    boundaryWritten: canBoundary,
    boundarySkipped: Boolean(boundary) && !can(user, "geo:boundary"),
  };
  if (!b.write) return ok({ written: false, report });

  if (!(await verifyConfirmToken(b.confirmToken))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }

  const batch = `${BATCH_PREFIX}-${new Date().toISOString()}`;
  try {
    const ops = [
      prisma.planFeature.deleteMany({
        where: { projectId: project.id, OR: [{ importBatch: { startsWith: BATCH_PREFIX } }, { kind: "UNNUMBERED_ERF" }] },
      }),
      prisma.planFeature.createMany({
        data: [
          ...erven.map((e) => ({
            projectId: project.id,
            kind: "UNNUMBERED_ERF",
            label: null,
            wkt: e.wkt,
            baseWkt: e.wkt,
            geomSource: "DERIVED",
            importBatch: batch,
          })),
          ...elements.map((f) => ({
            projectId: project.id,
            kind: String(f.props.kind),
            label: f.props.label ? String(f.props.label).slice(0, 120) : null,
            wkt: f.wkt,
            baseWkt: f.wkt,
            widthM: Number.isFinite(Number(f.props.widthM)) ? Number(f.props.widthM) : null,
            color: f.props.color ? String(f.props.color).slice(0, 20) : null,
            geomSource: "DERIVED",
            importBatch: batch,
          })),
        ],
      }),
    ];
    if (canBoundary) {
      ops.push(
        prisma.farmBoundary.deleteMany({ where: { projectId: project.id, importBatch: { startsWith: BATCH_PREFIX } } }),
        prisma.farmBoundary.create({
          data: {
            projectId: project.id,
            wkt: boundary.wkt,
            baseWkt: boundary.wkt,
            areaHa: Math.round((areaSqm(boundary.ring) / 10000) * 100) / 100,
            crs: "EPSG:4326",
            source: "Traced from the hand-drawn layout plan",
            geomSource: "DERIVED",
            importBatch: batch,
          },
        })
      );
    }
    await prisma.$transaction(ops);
    await audit(user, "SITE_DESIGN_LOADED", "Project", project.id, { batch, ...report });
    return ok({ written: true, batch, report });
  } catch (e) {
    return bad(e.message);
  }
}
