// Each request is scoped to one property. Match the mobile Guided checklist's
// building, elevation, detail and angle, keeping unrelated incomplete labels apart.
function normalize(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function elevationKey(value) {
  return normalize(value).replace(/^(north|south|east|west) elevation$/, "$1");
}

function detailKey(building, elevation, detail, angle) {
  const parts = [normalize(building), elevationKey(elevation), normalize(detail)];
  if (!parts.every(Boolean)) return null;
  return JSON.stringify([...parts, Math.max(1, Number(angle) || 1)]);
}

function storedKey(value) {
  const parts = normalize(value).split("|");
  return parts.length === 4 ? detailKey(...parts) : null;
}

function timestamp(value) {
  return Date.parse(value) || 0;
}

// Process captures in visit order. The photo is chosen by capture time, even
// when the newest annotation belongs to an earlier visit.
export function latestDetailRows(rows, photos) {
  const shots = new Map(photos.map((shot) => [shot.id, shot]));
  const byShot = new Map();
  const byLabel = new Map();
  const groups = new Map();
  const ordered = [...rows].sort((a, b) =>
    timestamp(a.capturedAt) - timestamp(b.capturedAt) ||
    timestamp(shots.get(a.shotId)?.created_at) - timestamp(shots.get(b.shotId)?.created_at) ||
    a.id.localeCompare(b.id));

  for (const row of ordered) {
    const shot = shots.get(row.shotId);
    const current = detailKey(row.building, row.elevation, row.detailType, row.angleIndex)
      || storedKey(shot?.shot_key) || row.shotId || row.id;
    // A reclassified shot may retain the original capture label or explicitly
    // link to the photo it replaces. Later visits can use the corrected label.
    const original = storedKey(normalize(shot?.logical_shot_identity)
      .split(/\|normal\||\|flagged\|no-issue\|/)[1]) || current;
    const groupKey = byShot.get(shot?.supersedes_shot_id) || byShot.get(row.shotId) ||
      (groups.has(original) ? original : byLabel.get(original) || byLabel.get(current) || original);
    byLabel.set(current, groupKey);
    if (row.shotId) byShot.set(row.shotId, groupKey);

    const group = groups.get(groupKey) || { notes: new Map() };
    // An older replaced photo contributes notes but can never become the thumbnail.
    if (shot?.lifecycle_state !== "superseded") group.latest = row;
    for (const note of row.notes) {
      // Preserve the original edit target even if a later visit flagged or
      // resolved the same detail. New notes use the latest row instead.
      group.notes.set(row.kind + ":" + note.id, {
        ...note, kind: row.kind, shotId: row.shotId,
      });
    }
    groups.set(groupKey, group);
  }
  return [...groups.values()].filter((group) => group.latest).map(({ latest, notes }) => ({
    ...latest,
    notes: [...notes.values()].sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt)),
  })).sort((a, b) =>
    Number(Boolean(b.notes.length)) - Number(Boolean(a.notes.length)) ||
    timestamp(b.notes[0]?.createdAt || b.capturedAt) - timestamp(a.notes[0]?.createdAt || a.capturedAt) ||
    a.id.localeCompare(b.id));
}

// Build both lists from all current details before filtering or pagination.
// Selecting a status never removes an option from either dropdown.
export function photoNoteOptions(rows) {
  function options(field, canonical) {
    const labels = new Map();
    for (const row of rows) {
      const value = canonical(row[field]);
      if (!value || labels.has(value)) continue;
      const label = row[field].trim().replace(/\s+/g, " ");
      labels.set(value, { value, label });
    }
    return [...labels.values()].sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  }
  return { elevations: options("elevation", elevationKey), details: options("detailType", normalize) };
}

export function filterPhotoNotes(rows, { status, kind, onlyNotes, elevation, detail }) {
  const statuses = new Set((status || "").split(",").filter(Boolean));
  const location = elevationKey(elevation);
  const type = normalize(detail);
  return rows.filter((row) => (!kind || row.kind === kind) &&
    (!statuses.size || statuses.has(row.status)) && (!onlyNotes || row.notes.length) &&
    (!location || elevationKey(row.elevation) === location) &&
    (!type || normalize(row.detailType) === type));
}
