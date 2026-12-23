import test from "node:test";
import assert from "node:assert/strict";
import { buildInsights } from "../src/lib/insightsModel.js";

test("linked camera angles count as one issue while rates use inspected properties", () => {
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
  assert.deepEqual(result.details[0], { name: "Foundation", issues: 2, affected: 2, cities: 1, rate: 1 });
  assert.equal(result.cities.find((city) => city.name === "Albany, NY").rate, 1);
  assert.equal(result.cities.find((city) => city.name === "Buffalo, NY").rate, null);
});
