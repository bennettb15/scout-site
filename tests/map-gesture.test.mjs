import test from "node:test";
import assert from "node:assert/strict";
import { createMapGesture } from "../src/lib/mapGesture.js";
import { viewForGesture, worldPoint } from "../src/lib/mapProjection.js";

test("one touch does not move the map; two touches pan together", () => {
  const gesture = createMapGesture();
  const view = { latitude: 40, longitude: -83, zoom: 12 };
  const first = { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100 };
  const second = { pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100 };
  assert.deepEqual(gesture.down(first, view), []);
  assert.equal(gesture.move({ ...first, clientX: 120 }), null);
  assert.deepEqual(gesture.down(second, view), [1, 2]);
  assert.deepEqual(gesture.move({ ...second, clientX: 220 }), {
    view, origin: { x: 160, y: 100 }, current: { x: 170, y: 100 }, scale: 1.25,
  });
  gesture.up(second);
  assert.equal(gesture.move({ ...first, clientX: 140 }), null);
});

test("mouse drag remains available away from buttons", () => {
  const gesture = createMapGesture();
  const view = { latitude: 40, longitude: -83, zoom: 12 };
  const mouse = { pointerType: "mouse", pointerId: 4, clientX: 50, clientY: 60 };
  assert.deepEqual(gesture.down(mouse, view, true), []);
  assert.equal(gesture.move({ ...mouse, clientX: 80 }), null);
  assert.deepEqual(gesture.down(mouse, view), [4]);
  assert.deepEqual(gesture.move({ ...mouse, clientX: 80, clientY: 70 }), {
    view, origin: { x: 50, y: 60 }, current: { x: 80, y: 70 }, scale: 1,
  });
});

test("pinching zooms continuously around the fingers' midpoint", () => {
  const bounds = { left: 0, top: 0, width: 400, height: 300 };
  const view = { latitude: 40, longitude: -83, zoom: 10 };
  const gesture = { view, origin: { x: 240, y: 120 }, current: { x: 260, y: 125 }, scale: 1.5 };
  const next = viewForGesture(gesture, bounds);
  assert.ok(next.zoom > 10 && next.zoom < 11);
  const oldCenter = worldPoint(view.latitude, view.longitude, view.zoom);
  const oldAnchor = { x: oldCenter.x + 40, y: oldCenter.y - 30 };
  const nextCenter = worldPoint(next.latitude, next.longitude, next.zoom);
  const nextAnchor = { x: nextCenter.x + 60, y: nextCenter.y - 25 };
  const factor = 2 ** (next.zoom - view.zoom);
  assert.ok(Math.abs(nextAnchor.x - oldAnchor.x * factor) < 0.001);
  assert.ok(Math.abs(nextAnchor.y - oldAnchor.y * factor) < 0.001);
});
