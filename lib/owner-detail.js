// The member's own description of their erf. Stored as JSON strings on
// PlotOwnerDetail (like Member.beneficiaries), so every write goes through these
// validators and every read through the parsers — legacy or hand-edited rows must
// not break a page.

export const ROOF_TYPES = ["FLAT", "MONO", "GABLE"];
export const CORNER_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H"];

const num = (v) => (v === "" || v == null ? null : Number(v));

// Sizes are bounded to what an erf can physically hold, so a typo of 120 for 12
// cannot draw a house over the neighbours in everybody's 3D view.
export function validateBuilding(b) {
  if (b == null) return { value: null };
  const widthM = num(b.widthM);
  const depthM = num(b.depthM);
  const storeys = num(b.storeys);
  const heightM = num(b.heightM);
  const rotationDeg = num(b.rotationDeg) ?? 0;
  const offsetXM = num(b.offsetXM) ?? 0;
  const offsetYM = num(b.offsetYM) ?? 0;
  const roof = String(b.roof || "FLAT").toUpperCase();
  if (!(widthM > 0 && widthM <= 60)) return { error: "House width must be between 1 and 60 metres." };
  if (!(depthM > 0 && depthM <= 60)) return { error: "House depth must be between 1 and 60 metres." };
  if (!Number.isInteger(storeys) || storeys < 1 || storeys > 3) return { error: "Storeys must be 1, 2 or 3." };
  if (heightM != null && !(heightM >= 2.4 && heightM <= 12)) return { error: "Height must be between 2.4 and 12 metres." };
  if (!ROOF_TYPES.includes(roof)) return { error: "Roof must be flat, mono-pitch or gable." };
  if (!Number.isFinite(rotationDeg) || Math.abs(rotationDeg) > 180) return { error: "Rotation must be between -180 and 180 degrees." };
  if (!Number.isFinite(offsetXM) || !Number.isFinite(offsetYM) || Math.abs(offsetXM) > 80 || Math.abs(offsetYM) > 80) {
    return { error: "The house must sit within 80 metres of the middle of the plot." };
  }
  const use = String(b.use || "").trim().slice(0, 120) || null;
  return { value: { widthM, depthM, storeys, roof, heightM, rotationDeg, offsetXM, offsetYM, use } };
}

// Readings are kept as entered, several per corner, so the office can see the
// spread rather than a single averaged point that hides a bad reading.
export function validateCorners(list) {
  if (list == null) return { value: null };
  if (!Array.isArray(list) || list.length > CORNER_LABELS.length) return { error: "Corner readings are not in the expected form." };
  const out = [];
  for (const c of list) {
    const label = String(c?.label || "").toUpperCase();
    if (!CORNER_LABELS.includes(label)) return { error: "Each corner must be labelled A to H." };
    const readings = Array.isArray(c.readings) ? c.readings.slice(0, 10) : [];
    const clean = [];
    for (const r of readings) {
      const lat = num(r?.lat);
      const lng = num(r?.lng);
      const accuracyM = num(r?.accuracyM);
      // A reading outside the Eastern Cape is a swapped or mistyped coordinate.
      if (!(lat < -30 && lat > -35 && lng > 25 && lng < 30)) return { error: `Corner ${label} has a reading that is not near the farm. Check the latitude and longitude.` };
      if (accuracyM != null && !(accuracyM > 0 && accuracyM < 100)) return { error: `Corner ${label} has an accuracy that is not a number of metres.` };
      clean.push({ lat, lng, accuracyM, at: r?.at ? String(r.at).slice(0, 30) : null });
    }
    if (clean.length) out.push({ label, readings: clean });
  }
  return { value: out.length ? out : null };
}

export function parseJson(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

// A row nobody has submitted is open; a submitted row is locked until staff
// unlock it; an unlocked row is open again until the member submits.
export function detailState(row) {
  if (!row || !row.submittedAt) return "OPEN";
  return row.lockedAt ? "LOCKED" : "UNLOCKED";
}

export function memberCanEdit(row) {
  return detailState(row) !== "LOCKED";
}

// What a member is sent. modelUrl is included only once staff have set it; the
// unlock note is theirs to read. Staff ids are not.
export function memberView(row) {
  if (!row) return { state: "OPEN", building: null, corners: null, notes: null, modelUrl: null };
  return {
    state: detailState(row),
    building: parseJson(row.building),
    corners: parseJson(row.corners, []),
    notes: row.notes,
    modelUrl: row.modelUrl,
    submittedAt: row.submittedAt,
    lockedAt: row.lockedAt,
    unlockedAt: row.unlockedAt,
    unlockNote: row.unlockNote,
  };
}
