function detailLabel(value) {
  const raw = String(value || "").trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!raw) return "Unspecified detail";
  return raw.split(" ").map((part) => {
    if (part.toLowerCase() === "hvac") return "HVAC";
    return part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase();
  }).join(" ");
}

export function issueBreakdown(rows) {
  const counts = new Map();
  for (const row of rows || []) {
    const label = detailLabel(row.detailType);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const max = Math.max(1, ...counts.values());
  return [...counts].map(([label, count]) => ({ label, count, width: count / max * 100 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
