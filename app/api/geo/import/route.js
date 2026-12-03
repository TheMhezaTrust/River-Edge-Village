import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables, ensurePlotOwnerDetailTable } from "@/lib/provision";
import { planGeometryImport, geometryWriteOps, reportOnly } from "@/lib/geo-import";
import { refitProject } from "@/lib/geo-fit";

// Imports the site geometry (GeoJSON) for River Edge. Moving where an erf is drawn
// is a records correction, so it needs plots:manage AND settings:manage — in
// practice an Administrator — plus a fresh password confirmation to write. A dry
// run (write: false) needs neither the confirmation nor settings:manage beyond the
// guard, so the report can be read before anyone commits.
export async function POST(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  if (!can(user, "settings:manage")) return forbidden();

  const b = await req.json().catch(() => null);
  if (!b || b.erven?.type !== "FeatureCollection") return bad("Upload the erven file as a GeoJSON FeatureCollection.");
  if (b.features && b.features.type !== "FeatureCollection") return bad("The features file must be a GeoJSON FeatureCollection.");
  if ((b.erven.features || []).length > 2000) return bad("That file has more erven than this estate could hold. Check it is the right file.");

  await Promise.all([ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  const project = await prisma.project.findFirst({ where: { slug: b.projectSlug || "river-edge" }, select: { id: true } });
  if (!project) return bad("Project not found", 404);
  const [plots, existing] = await Promise.all([
    prisma.plot.findMany({ where: { projectId: project.id }, select: { id: true, number: true, sizeSqm: true } }),
    prisma.plotGeometry.findMany({ where: { plot: { projectId: project.id } }, select: { plotId: true, geomSource: true } }),
  ]);
  const plan = planGeometryImport({ erven: b.erven, features: b.features, plots, existing });
  const report = reportOnly(plan);
  if (!b.write) return ok({ written: false, report });

  if (!(await verifyConfirmToken(b.confirmToken))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }
  const batch = `import-${new Date().toISOString()}`;
  try {
    await prisma.$transaction(geometryWriteOps(prisma, plan, { projectId: project.id, batch }));
    const fit = await refitProject(project.id, user);
    await audit(user, "GEOMETRY_IMPORTED", "Project", project.id, { batch, ...report.summary, fit: { kind: fit.kind, plotsUsed: fit.plotsUsed, rmsM: fit.rmsM } });
    return ok({ written: true, batch, report, fit });
  } catch (e) {
    return bad(e.message);
  }
}
