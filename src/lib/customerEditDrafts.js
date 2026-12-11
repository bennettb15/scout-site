const PREFIX = "scout:customer-edit-draft:v1";

function browserStorage() {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function draftKey(userId, orgId, section) {
  return userId && orgId && section ? `${PREFIX}:${userId}:${orgId}:${section}` : "";
}

export function readCustomerEditDraft(userId, orgId, section, baseline, storage = browserStorage()) {
  const key = draftKey(userId, orgId, section);
  if (!key || !storage) return { ...baseline };
  try {
    const stored = JSON.parse(storage.getItem(key) || "null");
    if (!stored || typeof stored !== "object") return { ...baseline };
    return Object.fromEntries(Object.entries(baseline).map(([field, value]) =>
      [field, typeof stored[field] === "string" ? stored[field] : value]
    ));
  } catch {
    return { ...baseline };
  }
}

export function writeCustomerEditDraft(userId, orgId, section, value, baseline, storage = browserStorage()) {
  const key = draftKey(userId, orgId, section);
  if (!key || !storage) return;
  try {
    const fields = Object.keys(baseline);
    if (fields.every((field) => value[field] === baseline[field])) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify(Object.fromEntries(fields.map((field) => [field, value[field] ?? ""]))));
  } catch {
    // Browser storage is a convenience; the in-memory form remains editable.
  }
}

export function clearCustomerEditDraft(userId, orgId, section, storage = browserStorage()) {
  const key = draftKey(userId, orgId, section);
  if (!key || !storage) return;
  try { storage.removeItem(key); } catch { /* In-memory form remains editable. */ }
}
