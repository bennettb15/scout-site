export function cityMarkers(cities) {
  return cities.map((city) => {
    const points = city.properties.map((property) => property.point).filter(Boolean);
    if (!points.length) return null;
    return {
      id: city.name,
      label: city.name,
      count: city.properties.length,
      issueCount: city.issues.length,
      kind: "city",
      point: {
        latitude: points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
        longitude: points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
      },
    };
  }).filter(Boolean);
}

export function propertyMarkers(properties, issuesByProperty, inspectedIds = null) {
  const positions = new Map();
  return properties.map((property) => {
    if (!property.point) return null;
    const key = `${property.point.latitude}|${property.point.longitude}`;
    const index = positions.get(key) || 0;
    positions.set(key, index + 1);
    const ring = Math.floor(index / 8);
    const angle = (index % 8) * Math.PI / 4;
    const distance = index === 0 ? 0 : 0.006 * (ring + 1);
    const longitudeScale = Math.max(0.3, Math.cos(property.point.latitude * Math.PI / 180));
    const issueCount = (issuesByProperty.get(property.id) || []).length;
    const inspected = !inspectedIds || inspectedIds.has(property.id);
    return {
      id: property.id,
      label: property.name || property.addressLine1 || "Property",
      count: inspected || issueCount ? issueCount : "—",
      inspected,
      kind: "property",
      point: {
        latitude: property.point.latitude + Math.sin(angle) * distance,
        longitude: property.point.longitude + Math.cos(angle) * distance / longitudeScale,
      },
    };
  }).filter(Boolean);
}
