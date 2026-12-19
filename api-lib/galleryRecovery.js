export const RECOVERY_BUCKET = "scoutcapture-recovered";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function recoveryPath(session, photo) {
  if (!uuid.test(session) || !uuid.test(photo.id) || !/^[0-9a-f]{64}$/.test(photo.sha256)) {
    throw new Error("Invalid recovered original.");
  }
  return session + "/" + photo.id + "-" + photo.sha256 + ".jpg";
}

export function recoveryObject(session, photo) {
  const path = recoveryPath(session, photo);
  if (photo.originalPath == null) return { bucket: RECOVERY_BUCKET, path };
  const original = photo.originalPath;
  if (typeof original !== "string" || !original.startsWith(`sessions/${session}/shots/${photo.id}/`) ||
      original.split("/").some(part => !part || part === "." || part === ".." || /[\\%?#]/.test(part))) {
    throw new Error("Invalid original path.");
  }
  return { bucket: "scoutcapture-originals", path: original };
}

export function recoveryLabel(photo) {
  return [photo.building, photo.elevation, photo.detailType || "Photo",
    photo.angleIndex && "– Angle " + photo.angleIndex].filter(Boolean).join(" ");
}

// Query only after the caller's property access has been verified.
export async function recoveries(service, property, ids = null) {
  let query = service.from("gallery_recovery_entries")
    .select("session_id,org_id,property_id,manifest,verified_at")
    .eq("org_id", property.org_id).eq("property_id", property.id)
    .not("verified_at", "is", null).order("verified_at", { ascending: false });
  if (ids) query = query.in("session_id", ids);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).filter((row) => row.verified_at && row.org_id === property.org_id &&
    row.property_id === property.id && Array.isArray(row.manifest) && row.manifest.length);
}

export function recoverySummary(row) {
  const startedAt = row.manifest.map((shot) => shot.capturedAt)
    .sort((a,b) => Date.parse(a) - Date.parse(b))[0];
  return { id: row.session_id, property: { id: row.property_id }, recovered: true,
    session: { id: row.session_id, title: "Recovered photos", startedAt },
    originalPhotoCount: row.manifest.length };
}

export async function recoveryPhotos(service, row) {
  const photos = [...row.manifest].sort((a,b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const byBucket = new Map();
  for (const photo of photos) {
    const { bucket, path } = recoveryObject(row.session_id, photo);
    if (!byBucket.has(bucket)) byBucket.set(bucket, []);
    byBucket.get(bucket).push(path);
  }
  const signed = new Map();
  for (const [bucket, paths] of byBucket) {
    for (let offset = 0; offset < paths.length; offset += 100) {
      const { data, error } = await service.storage.from(bucket).createSignedUrls(paths.slice(offset, offset + 100), 600);
      if (error) throw error;
      for (const entry of data || []) if (entry.signedUrl) signed.set(entry.path,entry.signedUrl);
    }
  }
  return photos.map((photo) => ({
    id: photo.id, displayName: recoveryLabel(photo), capturedAt: photo.capturedAt,
    previewUrl: signed.get(recoveryObject(row.session_id, photo).path) || null,
    isFlagged: Boolean(photo.isFlagged), flagReason: photo.isFlagged ? photo.detailNote : null
  }));
}
