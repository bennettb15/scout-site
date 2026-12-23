import test from "node:test";
import assert from "node:assert/strict";
import { buildInsights } from "../src/lib/insightsModel.js";

test("linked camera angles count as one issue and coverage uses completed reports", () => {
  const properties = [
    { id: "a", city: "Albany", state: "NY" },
    { id: "b", city: "Albany", state: "NY" },
    { id: "c", city: "Buffalo", state: "NY" },
  ];
  const rows = [
    { id: "angle-1", issueId: "foundation-1", propertyId: "a", detailType: "foundation" },
    { id: "angle-2", issueId: "foundation-1", propertyId: "a", detailType: "foundation" },
    { id: "angle-3", issueId: "foundation-2", propertyId: "b", detailType: "foundation" },
    { id: "angle-4", propertyId: "c", detailType: "siding" },
  ];
  const result = buildInsights(properties, rows, ["a", "b"]);
  assert.equal(result.issues.length, 3);
  assert.equal(result.unlinkedRows, 1);
  assert.equal(result.inspected, 2);
  assert.equal(result.affected, 2);
  assert.equal(result.tracked, 3);
  assert.deepEqual(result.issues.map((issue) => issue.propertyId).sort(), ["a", "b", "c"]);
});
