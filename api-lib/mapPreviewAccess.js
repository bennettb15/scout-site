const MAP_PREVIEW_EMAILS = new Set([
  "bennettb15@gmail.com",
  "brian@scoutclear.com",
]);

export function canViewMapPreview(email) {
  return MAP_PREVIEW_EMAILS.has(String(email || "").trim().toLowerCase());
}
