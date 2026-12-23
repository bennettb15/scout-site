// Approximate state centers for the private map concept. No property address
// leaves Scout's server to place these markers.
const CENTERS = {
  AL: [32.8, -86.8], AK: [64.2, -152.5], AZ: [34.3, -111.7], AR: [34.8, -92.2],
  CA: [37.2, -119.5], CO: [39.0, -105.5], CT: [41.6, -72.7], DE: [39.0, -75.5],
  DC: [38.9, -77.0], FL: [28.6, -82.4], GA: [32.6, -83.4], HI: [20.8, -156.3],
  ID: [44.2, -114.5], IL: [40.0, -89.2], IN: [39.9, -86.3], IA: [42.1, -93.5],
  KS: [38.5, -98.3], KY: [37.8, -85.7], LA: [31.0, -92.0], ME: [45.3, -69.0],
  MD: [39.0, -76.7], MA: [42.3, -71.8], MI: [44.3, -85.6], MN: [46.3, -94.2],
  MS: [32.7, -89.7], MO: [38.5, -92.5], MT: [46.8, -110.3], NE: [41.5, -99.8],
  NV: [39.3, -116.6], NH: [43.7, -71.6], NJ: [40.1, -74.7], NM: [34.4, -106.1],
  NY: [42.9, -75.5], NC: [35.6, -79.8], ND: [47.5, -100.5], OH: [40.4, -82.8],
  OK: [35.6, -97.5], OR: [44.0, -120.5], PA: [41.0, -77.8], RI: [41.7, -71.6],
  SC: [33.8, -80.9], SD: [44.4, -100.2], TN: [35.8, -86.4], TX: [31.0, -99.3],
  UT: [39.3, -111.7], VT: [44.0, -72.7], VA: [37.5, -78.8], WA: [47.4, -120.7],
  WV: [38.6, -80.6], WI: [44.6, -89.8], WY: [43.0, -107.6],
};

export function pointForState(state) {
  const coords = CENTERS[String(state || "").trim().toUpperCase()];
  return coords ? { latitude: coords[0], longitude: coords[1] } : null;
}
