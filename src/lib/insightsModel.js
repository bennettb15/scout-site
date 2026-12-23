export function detailLabel(value) {
  const raw = String(value || "").trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!raw) return "Unspecified detail";
  return raw.split(" ").map((word) => word.toLowerCase() === "hvac"
    ? "HVAC" : word[0].toUpperCase() + word.slice(1).toLowerCase()).join(" ");
}

export function cityName(property) {
  return [property.city, property.state].filter(Boolean).join(", ") || "City unavailable";
}

// An issue ID ties multiple camera angles to one physical finding. Rows without
// that link stay separate; location and detail alone are too weak to merge them.
export function buildInsights(properties, rows, inspectedIds) {
  const inspected = new Set(inspectedIds || []);
  const propertyById = new Map((properties || []).map((property) => [property.id, property]));
  const issues = new Map();
  let unlinkedRows = 0;
  for (const row of rows || []) {
    if (!propertyById.has(row.propertyId)) continue;
    if (!row.issueId) unlinkedRows++;
    const key = `${row.propertyId}:${row.issueId || row.id}`;
    if (!issues.has(key)) issues.set(key, {
      id: key, propertyId: row.propertyId, detail: detailLabel(row.detailType), linked: Boolean(row.issueId),
    });
  }
  const issueList = [...issues.values()];
  const byDetail = new Map();
  const byCity = new Map();
  for (const property of properties || []) {
    const name = cityName(property);
    if (!byCity.has(name)) byCity.set(name, { name, propertyIds: new Set(), inspectedIds: new Set(), affectedIds: new Set(), issues: [], details: new Map() });
    const city = byCity.get(name);
    city.propertyIds.add(property.id);
    if (inspected.has(property.id)) city.inspectedIds.add(property.id);
  }
  for (const issue of issueList) {
    const city = byCity.get(cityName(propertyById.get(issue.propertyId)));
    city.issues.push(issue);
    if (inspected.has(issue.propertyId)) city.affectedIds.add(issue.propertyId);
    city.details.set(issue.detail, (city.details.get(issue.detail) || 0) + 1);
    if (!byDetail.has(issue.detail)) byDetail.set(issue.detail, { name: issue.detail, issues: 0, affectedIds: new Set(), cities: new Set() });
    const detail = byDetail.get(issue.detail);
    detail.issues++;
    if (inspected.has(issue.propertyId)) detail.affectedIds.add(issue.propertyId);
    detail.cities.add(city.name);
  }
  const inspectedCount = (properties || []).filter((property) => inspected.has(property.id)).length;
  const details = [...byDetail.values()].map((detail) => ({
    name: detail.name, issues: detail.issues, affected: detail.affectedIds.size,
    cities: detail.cities.size, rate: inspectedCount ? detail.affectedIds.size / inspectedCount : null,
  })).sort((a, b) => b.affected - a.affected || b.issues - a.issues || a.name.localeCompare(b.name));
  const cities = [...byCity.values()].map((city) => ({
    name: city.name, propertyCount: city.propertyIds.size, inspected: city.inspectedIds.size,
    affected: city.affectedIds.size, issues: city.issues.length,
    rate: city.inspectedIds.size ? city.affectedIds.size / city.inspectedIds.size : null,
    topDetail: [...city.details].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "—",
  })).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.issues - a.issues || a.name.localeCompare(b.name));
  const affected = new Set(issueList.filter((issue) => inspected.has(issue.propertyId)).map((issue) => issue.propertyId)).size;
  return { details, cities, issues: issueList, inspected: inspectedCount, affected,
    tracked: (properties || []).length, unlinkedRows,
    linkedIssues: issueList.filter((issue) => issue.linked).length };
}
