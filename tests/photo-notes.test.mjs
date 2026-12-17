import test from "node:test";
import assert from "node:assert/strict";
import handler, { isGuidedNotePhoto, photoNoteRows } from "../api/punch-list.js";

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const orgId = id(1), propertyId = id(2), userId = id(3), shotId = id(4);
const photo = {
  id: shotId, org_id: orgId, property_id: propertyId, session_id: id(5),
  storage_bucket: "scoutcapture-originals", storage_path: `sessions/${id(5)}/shots/${shotId}/original.jpg`,
  is_guided: true, upload_state: "uploaded", created_at: "2026-12-15T10:00:00Z",
};
test("Guided notes require an eligible, visible original", () => {
  assert.ok(isGuidedNotePhoto(photo));
  assert.ok(isGuidedNotePhoto({ ...photo, is_guided: false }));
  for (const excluded of [{ is_flagged: true }, { issue_id: id(8) }, { storage_path: "wrong" },
    { lifecycle_state: "superseded" }, { hidden_from_gallery: true }, { capture_kind: "reference" },
    { upload_state: "pending" }, { deleted_at: "yesterday" }, { is_guided: false, reason: "Issue" }]) {
    assert.equal(isGuidedNotePhoto({ ...photo, ...excluded }), false);
  }
});

test("notes follow exact photo IDs, preserve empty add targets, and respect authorship", () => {
  const own = { shot_id: shotId, created_by: userId, note: "Flashing", id: id(7) };
  const other = { ...own, created_by: id(6), id: id(8) };
  const issue = { status: "active", id: id(9), activity: [{ activityType: "note_added", note: "Roof" },
    { activityType: "trade_changed", note: "Ignore" }] };
  const empty = { ...photo, id: id(10), storage_path: photo.storage_path.replace(shotId, id(10)) };
  const rows = photoNoteRows([issue, { ...issue, status: "resolved" }], [photo, empty],
    [own, other, { ...own, deleted_at: "yesterday" }], { userId, admin: false, canAdd: true });
  assert.equal(rows.length, 3);
  const review = photoNoteRows([{ ...issue, status: "pending_review" }], [], [], { userId });
  assert.equal(review[0].kind, "Active Issue");
  assert.deepEqual(rows.find((r) => r.shotId === shotId).notes.map((n) => n.canEdit), [true, false]);
  assert.equal(rows.find((r) => r.kind === "Active Issue").notes.length, 1);
  assert.equal(rows.at(-1).notes.length, 0);
  assert.ok(rows.at(-1).canAddNote);
});

test("portal handler scopes Guided writes by property, report, author and prior text", async (t) => {
  process.env.SUPABASE_URL = "http://127.0.0.1:54889";
  process.env.SUPABASE_ANON_KEY = "fixture";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-fixture";
  const issueId = id(20);
  const issue = { id: issueId, org_id: orgId, property_id: propertyId, status: "active",
    shot_id: id(21), session_id: id(5), title: "Window", created_at: photo.created_at };
  const flagged = { ...photo, id: id(21), issue_id: issueId, is_flagged: true, is_guided: false,
    storage_path: photo.storage_path.replace(shotId, id(21)), issue_status: "active" };
  const activity = [];
  let ready = true;
  const notes = [];
  const profile = { id: userId, email: "tester@example.org" };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    const table = url.pathname.split("/").pop();
    const json = (body) => Response.json(body);
    const query = url.searchParams;
    if (table === "user") return json(profile);
    if (table === "org_memberships") return json([{ org_id: orgId, role: "field", access_scope: "property" }]);
    if (table === "property_access_grants") return json([{ org_id: orgId, property_id: propertyId }]);
    if (table === "properties") return json([{ id: propertyId, org_id: orgId }]);
    if (table === "report_packages") return json(ready ? [{ id: id(7), session_id: id(5), property_id: propertyId, org_id: orgId }] : []);
    if (table === "observations") return json([issue]);
    if (table === "shots") return json([photo, flagged]);
    if (table === "punchlist_activity") {
      if (init.method === "POST") {
        activity.push({ ...JSON.parse(init.body), id: id(22), created_at: photo.created_at });
        return json(activity[0]);
      }
      if (init.method === "PATCH") {
        if (query.get("note") !== "eq." + activity[0].note) return json([]);
        Object.assign(activity[0], JSON.parse(init.body));
      }
      return json(activity);
    }
    if (table === "guided_photo_notes") {
      if (init.method === "POST") {
        notes.push({ ...JSON.parse(init.body), id: id(9) });
        return json(null);
      }
      if (init.method === "PATCH") {
        const matching = notes.filter((row) => ["id", "shot_id", "property_id", "org_id", "created_by", "note"]
          .every((key) => query.get(key) === "eq." + row[key]));
        for (const row of matching) row.note = JSON.parse(init.body).note;
        return json(matching);
      }
      return json(notes);
    }
    if (url.pathname.includes("/storage/")) return json({ signedURL: "/test.jpg" });
    return json([]);
  });
  async function run(method, body, property = propertyId, mode = "notes") {
    const req = { method, query: { mode, orgId, propertyId: property },
      headers: { authorization: "Bearer fixture" }, body };
    const res = { setHeader() {}, status(n) { this.code = n; return this; }, json(data) { this.data = data; } };
    await handler(req, res);
    return res;
  }
  const body = { shotId, note: "Before" };
  assert.equal((await run("POST", body, id(11))).code, 403);
  assert.equal((await run("POST", { ...body, note: " " })).code, 400);
  ready = false;
  assert.equal((await run("POST", body)).code, 404);
  ready = true;
  assert.equal((await run("POST", body)).code, 200);
  const patch = { shotId, noteId: id(9), previous: "Before", note: "Updated" };
  notes[0].created_by = id(11);
  assert.equal((await run("PATCH", patch)).code, 409);
  notes[0].created_by = userId;
  assert.equal((await run("PATCH", patch)).code, 200);
  assert.equal((await run("PATCH", patch)).code, 409);
  assert.equal(notes[0].note, "Updated");
  const read = await run("GET");
  assert.equal(read.code, 200);
  assert.equal(read.data.rows[0].notes[0].note, "Updated");
  assert.ok(read.data.rows[0].photo);
  const add = await run("POST", { observationId: issueId, note: "Loose" }, propertyId, "");
  assert.equal(add.code, 200);
  const edit = { noteId: id(22), previous: "Loose", note: "Loose hinge" };
  assert.equal((await run("PATCH", edit, propertyId, "")).code, 200);
  assert.equal((await run("PATCH", { ...edit, note: "Stale" }, propertyId, "")).code, 409);
  const result = await run("GET");
  const active = result.data.rows.find((row) => row.kind === "Active Issue");
  assert.equal(active.notes[0].note, "Loose hinge");
  assert.ok(active.notes[0].canEdit);
  assert.equal(active.shotId, flagged.id);
  assert.ok(active.photo);
});
