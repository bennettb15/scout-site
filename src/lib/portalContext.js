const PORTAL_CONTEXT_KEY_PREFIX = "scout:client-portal-context:v1";

function contextKey(session) {
  const scope = session?.user?.id || session?.user?.email || "";
  return scope ? `${PORTAL_CONTEXT_KEY_PREFIX}:${scope}` : "";
}

function cleanId(value) {
  const text = String(value || "").trim();
  return text || "";
}

export function selectPortalOrganizationId(organizations, requestedOrgId, savedOrgId) {
  const availableById = new Map(
    organizations.filter((org) => org?.id).map((org) => [org.id.toLowerCase(), org.id])
  );
  for (const candidate of [requestedOrgId, savedOrgId]) {
    const availableId = availableById.get(cleanId(candidate).toLowerCase());
    if (availableId) return availableId;
  }
  return organizations[0]?.id || "";
}

// Storage seeds a new window. After that its mounted pages must keep their
// own selection even when another window changes the saved default.
let selection;
export function clearPortalSelection() {
  selection = undefined;
}

export function readPortalContext(session) {
  const key = contextKey(session);
  const empty = { orgId: "", propertyId: "" };
  if (!key || typeof window === "undefined") return empty;
  if (selection?.key === key) return selection.value;
  let value = empty;
  try {
    const saved = JSON.parse(window.localStorage.getItem(key));
    if (saved) value = { orgId: cleanId(saved.orgId), propertyId: cleanId(saved.propertyId) };
  } catch {
    // Keep switching tabs usable when browser storage is disabled.
  }
  selection = { key, value };
  return value;
}

export function writePortalContext(session, nextContext) {
  const key = contextKey(session);
  if (!key || typeof window === "undefined") return;

  const currentContext = readPortalContext(session);
  const orgId =
    nextContext?.orgId === undefined ? currentContext.orgId : cleanId(nextContext.orgId);
  const propertyId =
    nextContext?.propertyId === undefined
      ? currentContext.propertyId
      : cleanId(nextContext.propertyId);

  selection = { key, value: { orgId, propertyId } };
  try {
    window.localStorage.setItem(key, JSON.stringify(selection.value));
  } catch {
    // Browser storage is a convenience only; selection still falls back safely.
  }
}
