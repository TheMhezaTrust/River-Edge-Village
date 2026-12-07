// Geometry for River Edge Rural Village. Every polygon in the database is a WKT
// POLYGON in EPSG:4326 (longitude first, as WKT and GeoJSON both require), and
// every area or distance is computed in a local metre plane tangent to the farm.
// At 600 m across, that plane is off the ellipsoid by well under 0.1 %, which is
// smaller than the error in any geometry the Trust holds today. A surveyor's
// boundary dispute would need proj4 and the SG diagram's own figures; nothing
// here is meant for that.

const R = 6371008.8; // mean Earth radius (IUGG), metres
const D2R = Math.PI / 180;

// ---------- WKT ----------

// Only POLYGON is accepted. A MULTIPOLYGON for one erf would mean the erf is in
// two pieces, which is a records question for a person, not something to flatten.
export function parseWktPolygon(wkt) {
  if (typeof wkt !== "string") return null;
  const m = wkt.trim().match(/^POLYGON\s*\(\s*\((.+?)\)/i);
  if (!m) return null;
  const ring = m[1].split(",").map((pair) => pair.trim().split(/\s+/).map(Number));
  if (ring.length < 4 || ring.some((p) => p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  return closeRing(ring.map(([lng, lat]) => [lng, lat]));
}

export function toWktPolygon(ring) {
  const closed = closeRing(ring);
  return `POLYGON((${closed.map(([lng, lat]) => `${round7(lng)} ${round7(lat)}`).join(", ")}))`;
}

// GeoJSON keeps the exterior ring first; holes are dropped because no erf has one.
export function ringFromGeoJson(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Polygon") return closeRing(geometry.coordinates[0]);
  return null;
}

function closeRing(ring) {
  if (!ring.length) return ring;
  const [a, b] = [ring[0], ring[ring.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}

const round7 = (n) => Math.round(n * 1e7) / 1e7;

// ---------- local metre plane ----------

// Equirectangular projection about an origin. Inputs are [lng, lat]; outputs are
// [east, north] in metres.
export function toLocal([lng, lat], [lng0, lat0]) {
  return [(lng - lng0) * D2R * R * Math.cos(lat0 * D2R), (lat - lat0) * D2R * R];
}

export function fromLocal([x, y], [lng0, lat0]) {
  return [lng0 + x / (D2R * R * Math.cos(lat0 * D2R)), lat0 + y / (D2R * R)];
}

export function ringToLocal(ring, origin) {
  return ring.map((p) => toLocal(p, origin));
}

// Shoelace. Positive when the ring runs anticlockwise, which is the GeoJSON order.
export function signedArea(xy) {
  let s = 0;
  for (let i = 0; i < xy.length - 1; i++) s += xy[i][0] * xy[i + 1][1] - xy[i + 1][0] * xy[i][1];
  return s / 2;
}

export function areaSqm(ring) {
  const origin = bboxCentre(ring);
  return Math.abs(signedArea(ringToLocal(closeRing(ring), origin)));
}

// Area-weighted centroid, so an L-shaped erf's centre falls where its area is,
// not at the average of its corners.
export function centroid(ring) {
  const closed = closeRing(ring);
  const origin = bboxCentre(closed);
  const xy = ringToLocal(closed, origin);
  const a = signedArea(xy);
  if (Math.abs(a) < 1e-9) return origin;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < xy.length - 1; i++) {
    const f = xy[i][0] * xy[i + 1][1] - xy[i + 1][0] * xy[i][1];
    cx += (xy[i][0] + xy[i + 1][0]) * f;
    cy += (xy[i][1] + xy[i + 1][1]) * f;
  }
  return fromLocal([cx / (6 * a), cy / (6 * a)], origin);
}

export function bbox(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function bboxCentre(ring) {
  const [a, b, c, d] = bbox(ring);
  return [(a + c) / 2, (b + d) / 2];
}

// Ray casting. Works in any planar coordinates, including lng/lat over a 600 m site.
export function pointInPolygon([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distanceM(a, b) {
  const [x, y] = toLocal(b, a);
  return Math.hypot(x, y);
}

// ---------- South African Lo27 ----------
//
// Surveyors in the Eastern Cape give beacon coordinates on the Lo27 system:
// Transverse Mercator on WGS84 (Hartebeesthoek94), central meridian 27° E, scale
// factor 1, with Y measured westward and X southward from the origin. These two
// functions read a beacon table without proj4; they agree with proj4 to a few
// millimetres within a degree of the meridian, which covers the whole farm.

const A_WGS = 6378137;
const F_WGS = 1 / 298.257223563;
const E2 = F_WGS * (2 - F_WGS);
const EP2 = E2 / (1 - E2);

function meridianArc(phi) {
  const e4 = E2 * E2, e6 = e4 * E2;
  return A_WGS * (
    (1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
    ((3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
    ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
    ((35 * e6) / 3072) * Math.sin(6 * phi)
  );
}

export function latLngToLo27([lng, lat], cm = 27) {
  const phi = lat * D2R;
  const dl = (lng - cm) * D2R;
  const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = A_WGS / Math.sqrt(1 - E2 * s * s);
  const T = t * t, C = EP2 * c * c, A = dl * c;
  const east = N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * A ** 5) / 120);
  const north = meridianArc(phi) + N * t * (A * A / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * A ** 6) / 720);
  return { Y: -east, X: -north };
}

export function lo27ToLatLng({ Y, X }, cm = 27) {
  const east = -Y;
  const north = -X;
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const mu = north / (A_WGS * (1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 ** 3) / 256));
  const phi1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const s = Math.sin(phi1), c = Math.cos(phi1), t = Math.tan(phi1);
  const N1 = A_WGS / Math.sqrt(1 - E2 * s * s);
  const R1 = (A_WGS * (1 - E2)) / (1 - E2 * s * s) ** 1.5;
  const T1 = t * t, C1 = EP2 * c * c, D = east / N1;
  const lat = phi1 - ((N1 * t) / R1) * (D * D / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const lng = cm * D2R + (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) / c;
  return [lng / D2R, lat / D2R];
}

// ---------- labels ----------

// SURVEYED outranks GPS outranks DERIVED. An import never replaces geometry with a
// weaker source, so a surveyor's polygon cannot be overwritten by a re-run of the
// satellite fit.
export const GEOM_SOURCES = ["DERIVED", "GPS", "SURVEYED"];

export function geomRank(source) {
  return GEOM_SOURCES.indexOf(source);
}

export const GEOM_SOURCE_LABELS = {
  DERIVED: "Derived (satellite fit, not surveyed)",
  GPS: "Corners checked by GPS on site",
  SURVEYED: "From the surveyor's diagram",
};
