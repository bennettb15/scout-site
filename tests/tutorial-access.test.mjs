import test from "node:test";
import assert from "node:assert/strict";
import { TUTORIALS, TUTORIAL_FILES } from "../api-lib/tutorialCatalog.js";
import handler from "../api/tutorials.js";

test("tutorial catalog contains exactly the seven allowed images in order", () => {
  assert.equal(TUTORIALS.length, 7);
  assert.deepEqual(TUTORIALS.map(({ file }) => file), [...TUTORIAL_FILES]);
  assert.ok(TUTORIALS.every(({ alt }) => alt.length > 30));
  assert.ok(TUTORIALS.every(({ steps }) => steps.length > 0 && steps.every((step) =>
    step.title && step.description)));
  assert.ok(TUTORIALS.every(({ steps, hotspots }) =>
    hotspots.length === steps.length && hotspots.every(([x, y, width, height]) =>
      x >= 52 && y >= 194 && width > 0 && height > 0 && x + width <= 1272 && y + height <= 2810)));
});

test("tutorial API rejects anonymous image and catalog requests", async () => {
  for (const url of ["/api/tutorials", "/api/tutorials?image=01-session-view.png"]) {
    const response = { headers: {}, code: 0, body: null,
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await handler({ method: "GET", headers: {}, url }, response);
    assert.equal(response.code, 401);
    assert.equal(response.headers["Cache-Control"], "no-store");
  }
});
