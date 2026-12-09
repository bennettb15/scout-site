import { waitUntil } from "@vercel/functions";
import { canManageCustomerLifecycle } from "../../api-lib/customerLifecycle.js";
import { processNextOrganizationPurge } from "../../api-lib/organizationPurgeProcessor.js";
import { adminEmailSet } from "../../api-lib/portalAdminAccess.js";
import { readJsonBody, validateUuid } from "../_portalAdminShared.js";
import {
  authenticateRequest,
  createServiceClient,
  methodAllowed,
  sendJson,
} from "../_reportPortalShared.js";

export function startOrganizationPurge(service, orgId, {
  schedule = waitUntil,
  runWorker = processNextOrganizationPurge,
  logError = console.error,
} = {}) {
  try {
    schedule(Promise.resolve().then(() => runWorker(service, orgId)).catch((error) => {
      logError("Owner-requested organization purge failed; the scheduled worker will retry:", error);
    }));
    return true;
  } catch (error) {
    logError("Could not start organization purge; the scheduled worker will retry:", error);
    return false;
  }
}

async function deletionStatus(service, orgId) {
  const [{ data: org, error: orgError }, { data: schedule, error: scheduleError }] = await Promise.all([
    service.from("orgs").select("id,deleted_at").eq("id", orgId).maybeSingle(),
    service.from("organization_retention_schedule")
      .select("status,last_error,updated_at").eq("org_id", orgId).maybeSingle(),
  ]);
  if (orgError || scheduleError) throw orgError || scheduleError;
  if (!org && !schedule) return { status: "completed" };
  if (!org?.deleted_at) return { status: "none" };
  return {
    status: schedule?.status === "purging" ? "purging" : "queued",
    error: Boolean(schedule?.last_error) || Boolean(
      schedule && new Date(schedule.updated_at).getTime() < Date.now() - 15 * 60_000
    ),
  };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    methodAllowed(req, res, ["GET", "POST", "OPTIONS"]);
    return;
  }
  if (!methodAllowed(req, res, ["GET", "POST", "OPTIONS"])) return;
  res.setHeader("Cache-Control", "no-store");
  const auth = await authenticateRequest(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  if (!canManageCustomerLifecycle(auth.user.email)) {
    return sendJson(res, 403, { error: "Private customer access required." });
  }

  try {
    const service = createServiceClient();
    if (req.method === "GET") {
      const orgId = validateUuid(req.query?.orgId);
      if (!orgId) return sendJson(res, 400, { error: "A valid organization is required." });
      return sendJson(res, 200, await deletionStatus(service, orgId));
    }
    const body = await readJsonBody(req);
    const orgId = validateUuid(body.orgId);
    const organizationName = String(body.organizationName || "");
    if (!orgId || !organizationName || body.confirmation !== "DELETE") {
      return sendJson(res, 400, { error: "Confirm the organization name and deletion." });
    }
    const { error } = await service.rpc("request_manual_organization_purge", {
      target_org_id: orgId,
      expected_name: organizationName,
      trusted_admin_emails: [...adminEmailSet()],
    });
    if (error) {
      if (error.message.includes("name does not match")) {
        return sendJson(res, 409, { error: "The organization name changed. Refresh and try again." });
      }
      if (error.message.includes("not found") || error.message.includes("already deleted")) {
        return sendJson(res, 404, { error: "Organization not found." });
      }
      throw error;
    }
    startOrganizationPurge(service, orgId);
    return sendJson(res, 202, { status: "queued" });
  } catch (error) {
    console.error("Organization deletion failed:", error);
    return sendJson(res, 500, { error: "Unable to delete this organization. Please try again." });
  }
}
