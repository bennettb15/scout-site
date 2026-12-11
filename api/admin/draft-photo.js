import sharp from "sharp";
import { requireDraftLockOperator } from "../_draftLockShared.js";
import { ORIGINALS_BUCKET, methodAllowed, originalPathIsExpected, sendJson } from "../_reportPortalShared.js";
import { validateUuid } from "../_portalAdminShared.js";

export default async function handler(req, res) {
  if (req.method === "OPTIONS") { methodAllowed(req, res, ["GET", "OPTIONS"]); return; }
  if (!methodAllowed(req, res, ["GET", "OPTIONS"])) return;
  try {
    const operator = await requireDraftLockOperator(req, res);
    if (!operator) return;
    const photoId = validateUuid(new URL(req.url, "http://localhost").searchParams.get("photoId"));
    if (!photoId) return sendJson(res, 400, { error: "Photo ID required." });
    const { service } = operator;
    const { data: shot, error: shotError } = await service.from("shots")
      .select("id,org_id,property_id,session_id,storage_bucket,storage_path,upload_state,deleted_at")
      .eq("id", photoId).is("deleted_at", null).maybeSingle();
    if (shotError) throw shotError;
    if (!shot || shot.storage_bucket !== ORIGINALS_BUCKET ||
        shot.upload_state !== "uploaded" || !originalPathIsExpected(shot)) {
      return sendJson(res, 404, { error: "Draft photo unavailable." });
    }
    const { data: status, error: statusError } = await service.from("property_status")
      .select("draft_session_id,status").eq("property_id", shot.property_id)
      .eq("org_id", shot.org_id).maybeSingle();
    if (statusError) throw statusError;
    if (status?.status !== "draft" || status.draft_session_id !== shot.session_id) {
      return sendJson(res, 404, { error: "Draft photo unavailable." });
    }
    const { data, error } = await service.storage.from(ORIGINALS_BUCKET)
      .download(shot.storage_path);
    if (error || !data) throw error || new Error("Cloud photo unavailable.");
    const input = Buffer.from(await data.arrayBuffer());
    const jpeg = await sharp(input, { failOn: "error", limitInputPixels: 50_000_000 })
      .rotate().resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 75 }).toBuffer();
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).send(jpeg);
  } catch {
    return sendJson(res, 500, { error: "Unable to preview draft photo." });
  }
}
