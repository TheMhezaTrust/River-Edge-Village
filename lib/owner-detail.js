// The member's own description of their erf. Stored as JSON strings on
// PlotOwnerDetail (like Member.beneficiaries), so every write goes through these
// validators and every read through the parsers — legacy or hand-edited rows must
// not break a page.

export const ROOF_TYPES = ["FLAT", "MONO", "GABLE"];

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
  if (!row) return { state: "OPEN", building: null, notes: null, modelUrl: null };
  return {
    state: detailState(row),
    building: parseJson(row.building),
    notes: row.notes,
    modelUrl: row.modelUrl,
    submittedAt: row.submittedAt,
    lockedAt: row.lockedAt,
    unlockedAt: row.unlockedAt,
    unlockNote: row.unlockNote,
  };
}
