// Imports erf polygons, the farm boundary and plan features from GeoJSON into a
// LOCAL database, then re-fits the derived map to any GPS-locked plots.
//
//   node prisma/import-geometry.mjs data/river-edge-erven.geojson data/river-edge-features.geojson
//   node prisma/import-geometry.mjs <erven> <features> --write
//
// Dry run by default: it prints the report and changes nothing. --write commits.
// Production imports go through Workstation > Plots > Import map (POST
// /api/geo/import), which needs an administrator and a password confirmation —
// this script refuses any database that is not on this machine.
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { planGeometryImport, geometryWriteOps, reportOnly } from "../lib/geo-import.js";

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

// Same guard as fixtures/demo-seed.mjs. Do not weaken it: the production
// database holds 146 real members and their plots.
function assertLocalDatabase(url) {
  if (!url) fail("DATABASE_URL is not set.");
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    fail("DATABASE_URL is not a parseable connection string.");
  }
  const LOCAL = ["localhost", "127.0.0.1", "::1", "[::1]"];
  const isLocal = LOCAL.includes(host) || host.endsWith(".local") || host.endsWith(".invalid");
  if (!isLocal) {
    fail(
      `Refusing to run: DATABASE_URL host is "${host}", which is not a local database.\n` +
        "Use Workstation > Plots > Import map for production; it shows the same report first.",
    );
  }
}

assertLocalDatabase(process.env.DATABASE_URL);

const args = process.argv.slice(2);
const write = args.includes("--write");
const [ervenPath, featuresPath] = args.filter((a) => !a.startsWith("--"));
if (!ervenPath) fail("Give the erven GeoJSON file, and optionally the features GeoJSON file.");

const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    fail(`Could not read ${p}: ${e.message}`);
  }
};
const erven = read(ervenPath);
const features = featuresPath ? read(featuresPath) : null;

const prisma = new PrismaClient();

async function main() {
  const { ensureGeospatialTables, ensurePlotOwnerDetailTable } = await import("../lib/provision.js");
  await ensureGeospatialTables();
  await ensurePlotOwnerDetailTable();

  const project = await prisma.project.findFirst({ where: { slug: "river-edge" }, select: { id: true } });
  if (!project) fail("No project with slug river-edge in this database.");
  const plots = await prisma.plot.findMany({ where: { projectId: project.id }, select: { id: true, number: true, sizeSqm: true } });
  const existing = await prisma.plotGeometry.findMany({ where: { plot: { projectId: project.id } }, select: { plotId: true, geomSource: true } });

  const plan = planGeometryImport({ erven, features, plots, existing });
  const r = reportOnly(plan);

  console.log("\nGeometry import —", write ? "WRITING" : "dry run (add --write to commit)");
  console.log(r.summary);
  if (r.unmatchedInFile.length) console.log(`\nIn the file but not in the database (${r.unmatchedInFile.length}) — add them in Workstation > Plots first:\n  ${r.unmatchedInFile.join(", ")}`);
  if (r.unmatchedInDb.length) console.log(`\nIn the database but not in the file (${r.unmatchedInDb.length}) — not on the updated plan:\n  ${r.unmatchedInDb.join(", ")}`);
  if (r.duplicatesInFile.length) console.log(`\nDuplicate numbers in the file (first kept): ${r.duplicatesInFile.join(", ")}`);
  if (r.invalid.length) console.log(`\nFeatures with unreadable geometry (skipped): ${r.invalid.join(", ")}`);
  if (r.areaWarnings.length) {
    console.log(`\nMapped area differs from the sold size by more than 5 % (${r.areaWarnings.length}):`);
    for (const w of r.areaWarnings) console.log(`  ${w.number.padEnd(5)} mapped ${String(Math.round(w.areaSqmMapped)).padStart(5)} m²  sold ${String(w.sizeSqm).padStart(4)} m²  (${w.diffPct > 0 ? "+" : ""}${w.diffPct} %)`);
  }
  console.log("\n⚠ Uncertain readings from the old layout plan (lib/plan-layout.js):");
  console.log(`  in this file:     ${r.uncertainInFile.join(", ") || "none"}`);
  console.log(`  not in this file: ${r.uncertainNotInFile.join(", ") || "none"}`);
  console.log("  Confirm each against the updated plan before it is used as a legal identifier.");
  console.log("\nFeatures:", r.featureKinds);

  if (!write) return;
  const batch = `import-${new Date().toISOString()}`;
  await prisma.$transaction(geometryWriteOps(prisma, plan, { projectId: project.id, batch }));
  const { refitProject } = await import("../lib/geo-fit.js");
  const fit = await refitProject(project.id, null);
  console.log(`\n✔ Written as ${batch}. Re-fit: ${fit.kind}, ${fit.plotsUsed} locked plot(s), RMS ${fit.rmsM} m.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
