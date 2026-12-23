import test from "node:test";
import assert from "node:assert/strict";
import { createMapGesture } from "../src/lib/mapGesture.js";

test("one touch does not move the map; two touches pan together", () => {
  const gesture = createMapGesture();
  const view = { latitude: 40, longitude: -83, zoom: 12 };
  const first = { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100 };
  const second = { pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100 };
  assert.deepEqual(gesture.down(first, view), []);
  assert.equal(gesture.move({ ...first, clientX: 120 }), null);
  assert.deepEqual(gesture.down(second, view), [1, 2]);
  assert.deepEqual(gesture.move({ ...second, clientX: 220 }), { view, dx: 10, dy: 0 });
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
  assert.deepEqual(gesture.move({ ...mouse, clientX: 80, clientY: 70 }), { view, dx: 30, dy: 10 });
});
