export function cityName(property) {
  return [property.city, property.state].filter(Boolean).join(", ") || "City unavailable";
}

// Issue IDs connect multiple photos of one finding. Without a shared ID,
// retain separate records rather than merging unrelated findings by location.
export function buildInsights(properties, rows, inspectedIds) {
  const knownProperties = new Set((properties || []).map((property) => property.id));
  const inspected = new Set(inspectedIds || []);
  const issuesById = new Map();
  let unlinkedRows = 0;
  for (const row of rows || []) {
    if (!knownProperties.has(row.propertyId)) continue;
    if (!row.issueId) unlinkedRows++;
    const key = `${row.propertyId}:${row.issueId || row.id}`;
    if (!issuesById.has(key)) issuesById.set(key, {
      id: key, propertyId: row.propertyId, linked: Boolean(row.issueId),
    });
  }
  const issues = [...issuesById.values()];
  const inspectedCount = [...knownProperties].filter((id) => inspected.has(id)).length;
  const affected = new Set(issues.filter((issue) => inspected.has(issue.propertyId))
    .map((issue) => issue.propertyId)).size;
  return { issues, tracked: knownProperties.size, inspected: inspectedCount, affected, unlinkedRows };
}
