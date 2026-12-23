import test from "node:test";
import assert from "node:assert/strict";
import { mapIssueSummaryRows } from "../api-lib/mapIssueSummary.js";

test("map summary retains resolved issue details and excludes photos", () => {
  const rows = mapIssueSummaryRows([{
    id: "issue-1", property: { id: "property-1", name: "Private name" },
    detailType: "Foundation", issueId: "defect-1", status: "resolved", capturedAt: "2026-01-01",
    preview: { previewUrl: "private-url" }, reason: "private note",
  }]);
  assert.deepEqual(rows, [{
    id: "issue-1", propertyId: "property-1", detailType: "Foundation", issueId: "defect-1",
  }]);
});
