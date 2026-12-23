import test from "node:test";
import assert from "node:assert/strict";
import { approximatePropertyPoint } from "../api-lib/mapPostalPoints.js";
import { cityMarkers, propertyMarkers, toggleCity } from "../src/lib/mapPreviewModel.js";

test("looks up a public ZIP centroid locally without a network lookup", () => {
  assert.deepEqual(approximatePropertyPoint({ postal_code: "60152-1234", city: "Marengo", state: "IL" }),
    { latitude: 42.2442, longitude: -88.6074 });
  assert.deepEqual(approximatePropertyPoint({ postal_code: "", city: "Marengo", state: "IL" }),
    { latitude: 42.2442, longitude: -88.6074 });
  assert.deepEqual(approximatePropertyPoint({ postal_code: "60152", city: "Marengo", state: "OH" }),
    { latitude: 40.3895, longitude: -82.8121 });
  assert.equal(approximatePropertyPoint({ postal_code: "", city: "", state: "" }), null);
});

test("city cards toggle off and city markers drill into distinct property markers", () => {
  assert.equal(toggleCity("", "Marengo, IL"), "Marengo, IL");
  assert.equal(toggleCity("Marengo, IL", "Marengo, IL"), "");
  const point = { latitude: 42.2442, longitude: -88.6074 };
  const properties = [
    { id: "a", name: "First", point },
    { id: "b", name: "Second", point },
  ];
  const issuesByProperty = new Map([["a", [{ trade: "Roofing" }]], ["b", []]]);
  const cityMarker = cityMarkers([{ name: "Marengo, IL", properties, issues: [{ trade: "Roofing" }] }])[0];
  assert.equal(cityMarker.count, 2);
  assert.equal(cityMarker.issueCount, 1);
  const markers = propertyMarkers(properties, issuesByProperty);
  assert.deepEqual(markers.map((marker) => marker.count), [1, 0]);
  assert.notDeepEqual(markers[0].point, markers[1].point);
});
