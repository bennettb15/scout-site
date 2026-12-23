function midpoint(points) {
  const [first, second] = [...points.values()];
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function distance(points) {
  const [first, second] = [...points.values()];
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function createMapGesture() {
  const touches = new Map();
  let touchOrigin = null;
  let mouseOrigin = null;

  return {
    down(pointer, view, onButton = false) {
      if (pointer.pointerType === "touch") {
        touches.set(pointer.pointerId, { x: pointer.clientX, y: pointer.clientY });
        touchOrigin = touches.size === 2
          ? { midpoint: midpoint(touches), distance: Math.max(12, distance(touches)), view }
          : null;
        return touches.size === 2 ? [...touches.keys()] : [];
      }
      if (onButton) return [];
      mouseOrigin = { id: pointer.pointerId, x: pointer.clientX, y: pointer.clientY, view };
      return [pointer.pointerId];
    },
    move(pointer) {
      if (pointer.pointerType === "touch") {
        if (!touches.has(pointer.pointerId)) return null;
        touches.set(pointer.pointerId, { x: pointer.clientX, y: pointer.clientY });
        if (touches.size !== 2 || !touchOrigin) return null;
        return { view: touchOrigin.view, origin: touchOrigin.midpoint,
          current: midpoint(touches), scale: Math.max(12, distance(touches)) / touchOrigin.distance };
      }
      if (!mouseOrigin || mouseOrigin.id !== pointer.pointerId) return null;
      return { view: mouseOrigin.view,
        origin: { x: mouseOrigin.x, y: mouseOrigin.y },
        current: { x: pointer.clientX, y: pointer.clientY }, scale: 1 };
    },
    up(pointer) {
      if (pointer.pointerType === "touch") {
        touches.delete(pointer.pointerId);
        touchOrigin = null;
      } else if (mouseOrigin?.id === pointer.pointerId) {
        mouseOrigin = null;
      }
    },
  };
}
