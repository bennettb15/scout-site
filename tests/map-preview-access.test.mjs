import test from "node:test";
import assert from "node:assert/strict";
import { canViewMapPreview } from "../api-lib/mapPreviewAccess.js";

test("map preview is available only to the two requested sign-in emails", () => {
  assert.equal(canViewMapPreview("bennettb15@gmail.com"), true);
  assert.equal(canViewMapPreview(" Brian@ScoutClear.com "), true);
  assert.equal(canViewMapPreview("other@scoutclear.com"), false);
  assert.equal(canViewMapPreview("bennettb15@other.com"), false);
  assert.equal(canViewMapPreview(undefined), false);
});
