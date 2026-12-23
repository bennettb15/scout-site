import { clearPortalSelection, readPortalContext, writePortalContext } from "../src/lib/portalContext.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createPortalReads, freshMs, initialTabs, invalidateTabs, portalDestination, portalPath,
  portalTitles, visitTab } from "../src/lib/portalTabs.js";

const scope = { orgId: "a", propertyId: "one" };
const notes = "/notes";
const reports = "/reports";
const punch = "/punch-list";
const home = () => initialTabs(notes, 0);

test("normal tab links stay in the portal, while browser and deep-link behavior remain native", () => {
  const origin = "https://example.test";
  const dest = (options, href = notes, fields) => portalDestination({ button: 0, ...options },
    { href, hasAttribute: () => false, ...fields }, origin);
  for (const path of Object.keys(portalTitles)) {
    assert.equal(dest({}, path + "/"), path);
    assert.equal(portalPath(path), path);
  }
  assert.equal(portalPath("/map-preview"), null);
  assert.equal(portalPath("/insights-preview"), null);
  for (const key of ["metaKey", "ctrlKey", "altKey", "shiftKey", "defaultPrevented"]) {
    assert.equal(dest({ [key]: true }), null);
  }
  assert.equal(dest({ button: 1 }), null);
  assert.equal(dest({}, notes, { target: "_blank" }), null);
  assert.equal(dest({}, notes, { hasAttribute: () => true }), null);
  for (const href of ["https://external.test/notes", "/account", "/gallery?propertyId=x", "/notes#foo", "/admin/customers"]) {
    assert.equal(dest({}, href), null);
  }
});

test("revisiting fresh tabs does not restart a single view or request", () => {
  let state = home();
  for (let i = 0; i < 2; i++) for (const path of Object.keys(portalTitles)) {
    state = visitTab(state, path, scope, 20);
  }
  assert.equal(Object.keys(state.views).length, Object.keys(portalTitles).length);
  for (const [path, view] of Object.entries(state.views)) {
    assert.equal(view.key, path === notes ? 0 : 1);
    assert.equal(view.revision, 0);
  }
});

test("changing property or organization cannot reuse a previous property's view", () => {
  const other = visitTab(home(), punch, scope, 10);
  for (const destination of [{ ...scope, propertyId: "two" }, { ...scope, orgId: "b" }]) {
    assert.notEqual(visitTab(other, notes, destination, 20).views[notes].key, 0);
  }
  assert.notEqual(visitTab(other, notes, scope, 20, { deepLink: true }).views[notes].key, 0);
  assert.equal(visitTab(other, notes, scope, 20, { discard: true }).views[punch], undefined);
});

test("returning after 30 seconds rechecks in place without resetting filters", () => {
  const away = visitTab(home(), reports, scope, 10);
  const back = visitTab(away, notes, scope, freshMs);
  assert.equal(back.views[notes].revision, 1);
  assert.equal(back.views[notes].key, 0);
  assert.equal(visitTab(back, notes, scope, freshMs + 1).views[notes].revision, 1);
});

test("saves refresh the active view and coalesce changes to inactive views until they return", () => {
  let state = visitTab(visitTab(home(), reports, scope, 10), punch, scope, 20);
  state = invalidateTabs(state, [punch, notes], 30);
  state = invalidateTabs(state, [notes], 40);
  assert.equal(state.views[punch].revision, 1);
  assert.equal(state.views[notes].revision, 0);
  assert.equal(state.views[reports].dirty, undefined);
  state = visitTab(state, notes, scope, 50);
  assert.equal(state.views[notes].revision, 1);
  assert.equal(state.views[notes].dirty, false);
});

test("session-specific reads share one request and fresh copies, including differently ordered parameters", async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push([path, options.headers.Authorization]);
    assert.equal(options.cache, "no-store");
    return Response.json({ count: calls.length });
  };
  const a = createPortalReads("user-a", request);
  const b = createPortalReads("user-b", request);
  const path = "/api/report-packages?history=all&orgId=a";
  const responses = await Promise.all([a.read(path), a.read("/api/report-packages?orgId=a&history=all")]);
  assert.deepEqual(await Promise.all(responses.map((r) => r.json())), [{ count: 1 }, { count: 1 }]);
  await Promise.all([a.read(path + "2"), b.read(path)]);
  assert.equal(calls.length, 3);
  assert.equal(calls[2][1], "Bearer user-b");
  a.clear();
  await a.read(path);
  assert.equal(calls.length, 4);
});

test("access errors and failed reads are never reused, and delayed reads cannot restore a cleared cache", async () => {
  let release;
  let calls = 0;
  const cache = createPortalReads("test", async () => {
    calls++;
    if (calls === 1) return new Promise((resolve) => { release = resolve; });
    if (calls === 2) return new Response(null, { status: 403 });
    if (calls === 3) throw new Error("offline");
    return Response.json({ ok: true });
  });
  const path = "/api/report-orgs";
  const late = cache.read(path);
  cache.clear();
  assert.equal((await cache.read(path)).status, 403);
  await assert.rejects(cache.read(path), /offline/);
  await cache.read(path);
  release(Response.json({ ok: false }));
  await late;
  assert.deepEqual(await (await cache.read(path)).json(), { ok: true });
  assert.equal(calls, 4);
});

test("another window can change the next default without relabeling the current view", () => {
  const session = { user: { id: "test" } };
  let saved = JSON.stringify(scope);
  globalThis.window = { localStorage: {
    getItem: () => saved,
    setItem: (_, value) => { saved = value; },
  } };
  try {
    assert.deepEqual(readPortalContext(session), scope);
    saved = JSON.stringify({ orgId: "b", propertyId: "two" });
    assert.deepEqual(readPortalContext(session), scope);
    clearPortalSelection();
    assert.equal(readPortalContext(session).orgId, "b");
    writePortalContext(session, scope);
    assert.deepEqual(JSON.parse(saved), scope);
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
    writePortalContext(session, { propertyId: "three" });
    assert.equal(readPortalContext(session).propertyId, "three");
    assert.equal(readPortalContext({ user: { id: "other" } }).propertyId, "");
  } finally {
    clearPortalSelection();
    delete globalThis.window;
  }
});
