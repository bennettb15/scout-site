import test from "node:test";
import assert from "node:assert/strict";
import { issueBreakdown } from "../src/lib/mapIssueBreakdown.js";

test("fifteen flagged issues break down by detail regardless of resolution", () => {
  const rows = [
    ...Array.from({ length: 7 }, (_, i) => ({ detailType: i % 2 ? "siding" : "Siding", status: "active" })),
    ...Array.from({ length: 5 }, () => ({ detailType: "foundation", status: "resolved" })),
    ...Array.from({ length: 3 }, () => ({ detailType: "roof", status: "pending_review" })),
  ];
  const bars = issueBreakdown(rows);
  assert.deepEqual(bars.map(({ label, count }) => [label, count]), [
    ["Siding", 7], ["Foundation", 5], ["Roof", 3],
  ]);
  assert.equal(bars.reduce((total, bar) => total + bar.count, 0), 15);
});

test("missing capture detail remains visible in the total", () => {
  assert.deepEqual(issueBreakdown([{ detailType: "" }]).map(({ label, count }) => [label, count]),
    [["Unspecified detail", 1]]);
});
