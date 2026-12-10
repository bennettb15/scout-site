import test from "node:test";
import assert from "node:assert/strict";
import { canManageDraftLocks } from "../api-lib/draftLockAccess.js";

test("Draft Locks access is limited to the two named operators", () => {
  assert.equal(canManageDraftLocks("brian@scoutclear.com"), true);
  assert.equal(canManageDraftLocks(" BENNETTB15@GMAIL.COM "), true);
  assert.equal(canManageDraftLocks("other@scoutclear.com"), false);
  assert.equal(canManageDraftLocks(""), false);
});
