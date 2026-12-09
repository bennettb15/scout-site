import test from "node:test";
import assert from "node:assert/strict";
import { selectPortalOrganizationId } from "../src/lib/portalContext.js";

const organizations = [
  { id: "11111111-1111-1111-1111-111111111111" },
  { id: "22222222-2222-2222-2222-222222222222" },
];

test("a permitted organization in the link overrides the browser's saved selection", () => {
  assert.equal(
    selectPortalOrganizationId(organizations, organizations[1].id, organizations[0].id),
    organizations[1].id
  );
});

test("an inaccessible organization in the link falls back to the saved permitted one", () => {
  assert.equal(
    selectPortalOrganizationId(organizations, "33333333-3333-3333-3333-333333333333", organizations[0].id),
    organizations[0].id
  );
});

test("no available organizations leaves the selection empty", () => {
  assert.equal(selectPortalOrganizationId([], organizations[1].id, organizations[0].id), "");
});
