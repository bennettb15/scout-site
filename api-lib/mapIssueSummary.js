export function mapIssueSummaryRows(rows) {
  return (rows || []).filter((row) => row.property?.id).map((row) => ({
    id: row.id,
    propertyId: row.property.id,
    detailType: row.detailType || "",
    issueId: row.issueId || null,
  }));
}
