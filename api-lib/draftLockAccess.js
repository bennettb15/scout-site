import { normalizeEmail } from "./portalAdminAccess.js";

const DRAFT_LOCK_OPERATORS = new Set([
  "brian@scoutcapture.com",
  "brian@scoutclear.com",
  "bennettb15@gmail.com",
]);

export function canManageDraftLocks(email) {
  return DRAFT_LOCK_OPERATORS.has(normalizeEmail(email));
}
