function midpoint(points) {
  const [first, second] = [...points.values()];
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

export function createMapGesture() {
  const touches = new Map();
  let touchOrigin = null;
  let mouseOrigin = null;

  return {
    down(pointer, view, onButton = false) {
      if (pointer.pointerType === "touch") {
        touches.set(pointer.pointerId, { x: pointer.clientX, y: pointer.clientY });
        touchOrigin = touches.size === 2 ? { ...midpoint(touches), view } : null;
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
        const current = midpoint(touches);
        return { view: touchOrigin.view, dx: current.x - touchOrigin.x, dy: current.y - touchOrigin.y };
      }
      if (!mouseOrigin || mouseOrigin.id !== pointer.pointerId) return null;
      return { view: mouseOrigin.view,
        dx: pointer.clientX - mouseOrigin.x, dy: pointer.clientY - mouseOrigin.y };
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
