import { requireDraftLockOperator, unwrap } from "../_draftLockShared.js";
import { methodAllowed, sendJson } from "../_reportPortalShared.js";
import { readJsonBody, validateUuid } from "../_portalAdminShared.js";

const REMOVE_BATCH = 50;

async function runCleanup(service, jobId) {
  const job = unwrap(await service.rpc("claim_draft_lock_cleanup", {
    target_job_id: jobId,
  }), "Claim draft cleanup");
  try {
    const objects = Array.isArray(job.objects) ? job.objects : [];
    for (let offset = 0; offset < objects.length; offset += REMOVE_BATCH) {
      const batch = objects.slice(offset, offset + REMOVE_BATCH);
      for (const bucket of new Set(batch.map((object) => object.bucket))) {
        if (!["scoutcapture-originals", "scoutcapture-deliverables", "scoutcapture-session-snapshots"].includes(bucket)) {
          throw new Error("Cleanup contains an unexpected storage bucket.");
        }
        const paths = batch.filter((object) => object.bucket === bucket)
          .map((object) => object.path);
        unwrap(await service.storage.from(bucket).remove(paths), "Delete draft photos");
      }
    }
    unwrap(await service.rpc("finish_draft_lock_cleanup", {
      target_job_id: jobId,
    }), "Verify and finish draft cleanup");
    return { status: "completed", jobId, removedObjectCount: objects.length };
  } catch (error) {
    const { error: journalError } = await service.from("draft_lock_cleanups").update({
      status: "failed", locked_at: null,
      last_error: String(error.message || error).slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq("id", jobId).eq("status", "processing");
    if (journalError) {
      throw new Error(`Draft cleanup failed and its journal could not be updated: ${journalError.message}`);
    }
    throw error;
  }
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") { methodAllowed(req, res, ["GET", "POST", "OPTIONS"]); return; }
  if (!methodAllowed(req, res, ["GET", "POST", "OPTIONS"])) return;
  try {
    const operator = await requireDraftLockOperator(req, res);
    if (!operator) return;
    const { service, user } = operator;
    if (req.method === "GET") {
      const rows = unwrap(await service.rpc("review_draft_locks"), "Load draft locks");
      return sendJson(res, 200, { drafts: rows || [] });
    }

    const body = await readJsonBody(req);
    if (body.action === "retry") {
      const jobId = validateUuid(body.jobId);
      if (!jobId) return sendJson(res, 400, { error: "A valid cleanup is required." });
      const { data: job, error } = await service.from("draft_lock_cleanups")
        .select("id,status").eq("id", jobId).maybeSingle();
      if (error) throw error;
      if (!job || job.status === "completed") {
        return sendJson(res, 404, { error: "Open cleanup not found." });
      }
      return sendJson(res, 200, await runCleanup(service, jobId));
    }
    if (body.action !== "clear") {
      return sendJson(res, 400, { error: "Unknown Draft Locks action." });
    }
    const propertyId = validateUuid(body.propertyId);
    const token = String(body.reviewToken || "");
    const cloudFingerprint = String(body.cloudFingerprint || "");
    const confirmation = String(body.confirmPropertyName || "").trim();
    if (!propertyId || !/^[a-f0-9]{32}$/.test(token) ||
        !/^[a-f0-9]{32}$/.test(cloudFingerprint) || !confirmation) {
      return sendJson(res, 400, { error: "Review the draft and type its property name first." });
    }
    const { data: property, error: propertyError } = await service.from("properties")
      .select("name").eq("id", propertyId).is("deleted_at", null).maybeSingle();
    if (propertyError) throw propertyError;
    if (!property || property.name.trim() !== confirmation) {
      return sendJson(res, 409, { error: "Property confirmation does not match." });
    }
    const jobId = unwrap(await service.rpc("request_draft_lock_cleanup", {
      target_property_id: propertyId,
      expected_review_token: token,
      expected_cloud_fingerprint: cloudFingerprint,
      actor_id: user.id,
    }), "Review draft for cleanup");
    return sendJson(res, 200, await runCleanup(service, jobId));
  } catch (error) {
    return sendJson(res, 409, { error: String(error.message || error) });
  }
}
