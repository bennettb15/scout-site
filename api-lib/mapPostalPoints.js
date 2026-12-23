import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { zips, cities } = require("./usPostalPoints.json");

export function approximatePropertyPoint(property) {
  const postal = String(property.postal_code || "").match(/^\s*(\d{5})/)?.[1];
  const state = String(property.state || "").trim().toUpperCase();
  const city = String(property.city || "").trim().toLowerCase();
  const zip = postal && zips[postal];
  const coords = (zip && (!state || zip[2] === state) ? zip : null) || cities[`${state}|${city}`];
  return coords ? { latitude: coords[0], longitude: coords[1] } : null;
}
