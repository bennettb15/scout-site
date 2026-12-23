const TILE = 256;

export function worldPoint(latitude, longitude, zoom) {
  const scale = TILE * 2 ** zoom;
  const lat = Math.max(-85.0511, Math.min(85.0511, latitude)) * Math.PI / 180;
  return {
    x: (longitude + 180) / 360 * scale,
    y: (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * scale,
  };
}

export function pointWorld(x, y, zoom) {
  const scale = TILE * 2 ** zoom;
  return {
    longitude: x / scale * 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI,
  };
}

export function viewForGesture({ view, origin, current, scale }, bounds) {
  const zoom = Math.max(3, Math.min(17, view.zoom + Math.log2(Math.max(0.01, scale))));
  const factor = 2 ** (zoom - view.zoom);
  const center = worldPoint(view.latitude, view.longitude, view.zoom);
  const anchor = {
    x: center.x + origin.x - bounds.left - bounds.width / 2,
    y: center.y + origin.y - bounds.top - bounds.height / 2,
  };
  return {
    ...pointWorld(
      anchor.x * factor - (current.x - bounds.left - bounds.width / 2),
      anchor.y * factor - (current.y - bounds.top - bounds.height / 2),
      zoom
    ),
    zoom,
  };
}
