export const RECOVERY_BUCKET = "scoutcapture-recovered";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function recoveryPath(session, photo) {
  if (!uuid.test(session) || !uuid.test(photo.id) || !/^[0-9a-f]{64}$/.test(photo.sha256)) {
    throw new Error("Invalid recovered original.");
  }
  return session + "/" + photo.id + "-" + photo.sha256 + ".jpg";
}

export function recoveryLabel(photo) {
  return [photo.building, photo.elevation, photo.detailType || "Photo",
    photo.angleIndex && "– Angle " + photo.angleIndex].filter(Boolean).join(" ");
}

// Query only after the caller's property access has been verified.
export async function recoveries(service, property, ids = null) {
  let query = service.from("gallery_recoveries")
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
  const signed = new Map();
  for (let offset = 0; offset < photos.length; offset += 100) {
    const paths = photos.slice(offset,offset+100).map((photo) => recoveryPath(row.session_id, photo));
    const { data, error } = await service.storage.from(RECOVERY_BUCKET).createSignedUrls(paths, 600);
    if (error) throw error;
    for (const entry of data || []) if (entry.signedUrl) signed.set(entry.path,entry.signedUrl);
  }
  return photos.map((photo) => ({
    id: photo.id, displayName: recoveryLabel(photo), capturedAt: photo.capturedAt,
    previewUrl: signed.get(recoveryPath(row.session_id, photo)) || null,
    isFlagged: Boolean(photo.isFlagged), flagReason: photo.isFlagged ? photo.detailNote : null
  }));
}
