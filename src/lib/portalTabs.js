export const freshMs = 30_000;
export const portalTitles = {
  "/reports": "Reports", "/punch-list": "Punch List", "/notes": "Notes",
  "/gallery": "Gallery", "/clients": "Client Details",
  "/map-preview": "Portfolio Map & Insights",
  "/insights-preview": "Portfolio Map & Insights",
};

export function portalPath(pathname) {
  const path = pathname.replace(/\/+$/, "");
  return Object.hasOwn(portalTitles, path) ? path : null;
}

export function portalDestination(event, link, origin) {
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || link.target || link.hasAttribute("download")) return null;
  const url = new URL(link.href, origin);
  return url.origin === origin && !url.search && !url.hash ? portalPath(url.pathname) : null;
}

export function tabScope(path, { orgId, propertyId }) {
  return JSON.stringify([orgId, path === "/clients" ? "" : propertyId]);
}

export function initialTabs(path, now) {
  return { path, views: { [path]: { loaded: now, revision: 0, key: 0 } } };
}

// Only one mounted view per tab. Restore it only within the same access scope.
export function visitTab(state, path, scope, now, { discard = false, deepLink = false } = {}) {
  const views = { ...state.views };
  const previous = state.path;
  if (discard) delete views[previous];
  else views[previous] = { ...views[previous], scope: tabScope(previous, scope) };
  const prior = views[path];
  if (deepLink || !prior || prior.scope !== tabScope(path, scope)) {
    views[path] = { loaded: now, revision: 0, key: (state.views[path]?.key || 0) + 1 };
  } else if (prior.dirty || now - prior.loaded >= freshMs) {
    views[path] = { ...prior, loaded: now, dirty: false, revision: prior.revision + 1 };
  }
  return { path, views };
}

export function invalidateTabs(state, paths, now) {
  const views = { ...state.views };
  for (const path of paths) {
    const view = views[path];
    if (view) views[path] = path === state.path
      ? { ...view, revision: view.revision + 1, loaded: now, dirty: false }
      : { ...view, dirty: true };
  }
  return { ...state, views };
}

// Scoped to one signed-in session. Share short-lived, read-only lists and
// coalesce simultaneous requests without sharing a consumer's abort signal.
export function createPortalReads(token, request = fetch) {
  const entries = new Map();
  function clear() { entries.clear(); }
  async function read(path) {
    const url = new URL(path, "https://portal.invalid");
    url.searchParams.sort();
    const key = url.pathname + url.search;
    let entry = entries.get(key);
    if (!entry || Date.now() >= entry.expires) {
      const promise = request(key, {
        headers: { Authorization: "Bearer " + token }, cache: "no-store",
      });
      entry = { promise, expires: Date.now() + freshMs };
      entries.set(key, entry);
      if (entries.size > 24) entries.delete(entries.keys().next().value);
    }
    try {
      const response = await entry.promise;
      if (!response.ok && entries.get(key) === entry) entries.delete(key);
      return response.clone();
    } catch (error) {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    }
  }
  return { read, clear };
}
