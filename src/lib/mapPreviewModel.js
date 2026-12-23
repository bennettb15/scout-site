export function toggleCity(currentCity, clickedCity) {
  return currentCity === clickedCity ? "" : clickedCity;
}

export function cityMarkers(cities) {
  return cities.map((city) => {
    const points = city.properties.map((property) => property.point).filter(Boolean);
    if (!points.length) return null;
    return {
      id: city.name,
      label: city.name,
      count: city.issues.length,
      propertyCount: city.properties.length,
      kind: "city",
      point: {
        latitude: points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
        longitude: points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
      },
    };
  }).filter(Boolean);
}

export function propertyMarkers(properties, issuesByProperty) {
  const positions = new Map();
  return properties.map((property) => {
    if (!property.point) return null;
    const key = `${property.point.latitude}|${property.point.longitude}`;
    const index = positions.get(key) || 0;
    positions.set(key, index + 1);
    const ring = Math.floor(index / 8);
    const angle = (index % 8) * Math.PI / 4;
    const distance = index === 0 ? 0 : 0.004 * (ring + 1);
    const longitudeScale = Math.max(0.3, Math.cos(property.point.latitude * Math.PI / 180));
    return {
      id: property.id,
      label: property.name || property.addressLine1 || "Property",
      count: (issuesByProperty.get(property.id) || []).length,
      kind: "property",
      point: {
        latitude: property.point.latitude + Math.sin(angle) * distance,
        longitude: property.point.longitude + Math.cos(angle) * distance / longitudeScale,
      },
    };
  }).filter(Boolean);
}
