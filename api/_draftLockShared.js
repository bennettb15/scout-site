import { canManageDraftLocks } from "../api-lib/draftLockAccess.js";
import { authenticateRequest, createServiceClient, sendJson } from "./_reportPortalShared.js";

export async function requireDraftLockOperator(req, res) {
  const auth = await authenticateRequest(req);
  if (auth.error) {
    sendJson(res, 401, { error: auth.error });
    return null;
  }
  if (!canManageDraftLocks(auth.user?.email)) {
    sendJson(res, 403, { error: "Draft Locks access required." });
    return null;
  }
  return { user: auth.user, service: createServiceClient() };
}

export function unwrap(result, message) {
  if (result.error) throw new Error(`${message}: ${result.error.message}`);
  return result.data;
}
