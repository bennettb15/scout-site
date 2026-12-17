import { createServiceClient, sendJson } from "./_reportPortalShared.js";
import { processDiscardedDraft } from "../api-lib/discardDraftStorage.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  // The server consumes a single-use database ticket. This endpoint never
  // accepts a session, bucket or object path from the caller.
  const ticket = /^Bearer ([a-f0-9-]{36})$/.exec(req.headers.authorization || "")?.[1];
  if (!ticket) return sendJson(res, 401, { error: "Unauthorized" });
  try {
    const status = await processDiscardedDraft(createServiceClient(), ticket);
    if (status === "invalid") return sendJson(res, 401, { error: "Unauthorized" });
    if (status === "blocked") return sendJson(res, 409, { error: "Manual review required" });
    return sendJson(res, status === "completed" ? 200 : 202, { status });
  } catch {
    // Leave the existing retry armed. Never log the ticket or file paths.
    return sendJson(res, 500, { error: "Draft file cleanup incomplete" });
  }
}
