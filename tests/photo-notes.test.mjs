import test from "node:test";
import sharp from "sharp";
import assert from "node:assert/strict";
import { filterPhotoNotes, photoNoteOptions } from "../api-lib/photoNotes.js";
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
  const rows = photoNoteRows([issue], [photo, empty],
    [own, other, { ...own, deleted_at: "yesterday" }], { userId, admin: false, canAdd: true });
  assert.equal(rows.length, 3);
  const review = photoNoteRows([{ ...issue, status: "pending_review" }], [], [], { userId });
  assert.equal(review[0].status, "pending_review");
  const resolved = photoNoteRows([{ ...issue, status: "resolved", preview: { previewUrl: "completion.jpg" } }], [], [], { userId });
  assert.equal(resolved[0].status, "resolved");
  assert.equal(resolved[0].reviewPhoto, "completion.jpg");
  assert.equal(resolved[0].notes[0].note, "Roof");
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
  const reportPackage = { id: id(7), session_id: id(5), property_id: propertyId, org_id: orgId,
    session_completed_at: "2026-12-15T12:00:00Z" };
  const currentIssue = { issueID: issueId, currentReason: "Original issue", issueStatus: "pending_review" };
  let ready = true;
  const notes = [];
  const image = await sharp({ create: { width: 36, height: 20, channels: 3, background: "white" } }).jpeg().toBuffer();
  let unavailable = false;
  const profile = { id: userId, email: "tester@example.org" };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    const table = url.pathname.split("/").pop();
    const json = (body) => Response.json(body);
    const query = url.searchParams;
    if (table === "test.jpg") return new Response(image, {
      status: unavailable ? 404 : 200, headers: { "content-type": "image/jpeg" },
    });
    if (table === "orgs") return json([{ id: orgId, name: "Example Organization" }]);
    if (table === "user") return json(profile);
    if (table === "users_profile" && init.method === "GET") {
      const ids = query.get("id") || "";
      const profiles = [profile, { id: id(11), email: "field@example.org" },
        { id: id(12), email: "manager@example.org" }];
      return json(query.get("deleted_at") === "is.null" ? profiles.filter((p) => ids.includes(p.id)) : []);
    }
    if (table === "org_memberships") return json([{ org_id: orgId, role: "field", access_scope: "property" }]);
    if (table === "property_access_grants") return json([{ org_id: orgId, property_id: propertyId }]);
    if (table === "properties") return json([{ id: propertyId, org_id: orgId }]);
    if (table === "report_packages") return json(ready ? [reportPackage] : []);
    if (table === "session_snapshots") return json([{ ...reportPackage, id: reportPackage.snapshot_id,
      snapshot_kind: "completed", session_status: "completed", is_sealed: true,
      payload_storage_bucket: "snapshots", payload_storage_path: "visit.json" }]);
    if (table === "visit.json") return json({
      orgId, propertyId, sessionId: id(5), rawSessionJSON: {
        issues: [currentIssue, { issueID: id(91), currentReason: "Unrelated reason" }],
        shots: [{ shotID: flagged.id, issueID: issueId, isFlagged: true, captureKind: "resolved_capture",
          issueStatus: "pending_review", reason: "Original issue" }],
      },
    });
    if (table === "observations") return json([issue]);
    if (table === "observation_updates") return json([]);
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
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, send(data) { this.data = data; }, status(n) { this.code = n; return this; }, json(data) { this.data = data; } };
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
  assert.equal(read.data.rows[0].notes[0].actorEmail, profile.email);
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
  assert.equal(active.flagReason, "Window");
  assert.ok(active.photo);
  assert.equal(active.notes[0].actorEmail, profile.email);

  // Notes can come from another device, be edited on the portal, or outlive the author.
  notes.push(
    { ...notes[0], id: id(24), created_by: id(11), from_value: "scout_capture" },
    { ...notes[0], id: id(25), created_by: id(12) },
    { ...notes[0], id: id(26), created_by: null },
    { ...notes[0], id: id(27), created_by: id(13) },
  );
  activity.push({ ...activity[0], id: id(28), created_by: id(11), from_value: "scout_capture" });
  const attributed = (await run("GET")).data.rows.flatMap((row) => row.notes);
  const byId = (n) => attributed.find((item) => item.id === id(n));
  for (const n of [24, 28]) {
    assert.equal(byId(n).actorEmail, "field@example.org");
    assert.equal(byId(n).fromValue, "scout_capture");
    assert.equal(byId(n).canEdit, false);
  }
  assert.equal(byId(25).actorEmail, "manager@example.org");
  assert.equal(byId(26).actorEmail, "Deleted user");
  assert.equal(byId(27).actorEmail, "Author unavailable");

  const keys = (await run("GET")).data.rows.map((row) => row.reportKey);
  const generate = (values, property = propertyId) => run("POST", { keys: values }, property, "notes-report");
  assert.equal((await generate(keys, id(11))).code, 403);
  assert.equal((await generate([])).code, 400);
  assert.equal((await generate(keys.slice(1))).code, 409);
  const report = await generate(keys);
  assert.equal(report.code, 200, report.data?.error);
  assert.equal(report.headers["Content-Type"], "application/pdf");
  assert.match(report.headers["Cache-Control"], /no-store/);
  assert.equal(report.data.subarray(0, 5).toString(), "%PDF-");
  assert.equal(notes.length, 5);
  assert.equal(activity.length, 2);
  unavailable = true;
  assert.equal((await generate(keys)).code, 409);
  unavailable = false;
  notes[0].note = "Edited while selecting";
  assert.equal((await generate(keys)).code, 409);

  // Pending photos may have a newer reason than both the original
  // observation and the description saved in the report snapshot.
  reportPackage.snapshot_id = id(90);
  issue.title = issue.detail = currentIssue.currentReason;
  flagged.capture_kind = "resolved_capture";
  flagged.issue_status = "pending_review";
  flagged.reason = "Window latch repaired";
  const pendingRows = (await run("GET")).data.rows;
  const pending = pendingRows.find((row) => row.shotId === flagged.id);
  assert.equal(pending.status, "pending_review");
  assert.equal(pending.flagReason, flagged.reason);
  assert.equal(pending.notes.length, 2);
  assert.ok(pending.photo);
  const pendingKeys = pendingRows.map((row) => row.reportKey);
  assert.equal((await generate(pendingKeys)).code, 200);
  flagged.reason = "Latch and hinge repaired";
  assert.equal((await generate(pendingKeys)).code, 409);
});

test("most recent detail photo carries all older notes without moving their edit targets", () => {
  const first = { ...photo, building: "B1", elevation: "North Elevation", detail_type: "Window", angle_index: 1 };
  function later(n, overrides = {}) {
    return { ...first, id: id(n), storage_path: first.storage_path.replace(shotId, id(n)),
      session_id: id(5), captured_at: "2026-12-16T10:00:00-05:00", ...overrides };
  }
  const latest = later(30, { elevation: "north", detail_type: " window " });
  const sibling = later(31, { angle_index: 2 });
  const other = later(32, { building: "B2" });
  const old = { shot_id: shotId, id: id(33), note: "Earlier visit", created_by: userId, created_at: "2026-12-17" };
  const fresh = { ...old, id: id(34), created_at: "2026-12-16", shot_id: latest.id, note: "New capture" };
  const rows = photoNoteRows([], [latest, sibling, first, other], [fresh, old], { userId, canAdd: true });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].shotId, latest.id);
  assert.deepEqual(rows[0].notes.map((n) => n.shotId), [first.id, latest.id]);
  assert.ok(rows[0].notes[0].canEdit);
  const historyOnly = photoNoteRows([], [first, latest], [old], { userId, canAdd: true });
  assert.equal(filterPhotoNotes(historyOnly, { onlyNotes: true })[0].shotId, latest.id);
});

test("latest visible status controls filters across regular and flagged visits", () => {
  const first = { ...photo, building: "B1", elevation: "West", detail_type: "Door", angle_index: 1 };
  const note = { id: id(35), note: "Initial visit", shot_id: first.id, created_by: userId };
  const issue = { id: "issue", status: "active", shotId: id(36), building: "B1", elevation: "West",
    detailType: "Door", angleIndex: 1, capturedAt: "2026-12-16", canAddNote: true,
    activity: [{ id: id(37), note: "Repair", activityType: "note_added", createdAt: "2026-12-16", canEdit: true }] };
  const rows = photoNoteRows([issue], [first], [note], { userId, canAdd: true });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "active");
  assert.equal(rows[0].shotId, issue.shotId);
  assert.deepEqual(rows[0].notes.map((n) => n.kind), ["Active Issue", "Guided"]);
  assert.equal(rows[0].notes[1].shotId, first.id);
  const all = ["regular", "active", "pending_review", "resolved"].map((status, i) =>
    ({ status, notes: i === 0 ? [] : [note] }));
  assert.deepEqual(filterPhotoNotes(all, { status: "regular,active" }), all.slice(0, 2));
  assert.deepEqual(filterPhotoNotes(all, { status: "regular,active", onlyNotes: true }), [all[1]]);
  assert.deepEqual(filterPhotoNotes(all, { status: "pending_review,resolved" }), all.slice(2));
  assert.deepEqual(filterPhotoNotes(all, { status: "" }), all);
});

test("linked reclassifications preserve earlier notes and distinct angles", () => {
  const old = { ...photo, building: "B1", elevation: "West", detail_type: "Entry", angle_index: 1,
    lifecycle_state: "superseded" };
  assert.deepEqual(photoNoteRows([], [old], [], {}), []);
  const latest = { ...old, lifecycle_state: "active", supersedes_shot_id: old.id, id: id(40), detail_type: "Door",
    captured_at: "2026-12-16", storage_path: old.storage_path.replace(shotId, id(40)) };
  const rows = photoNoteRows([], [latest, old], [{ id: id(41), shot_id: old.id, note: "Keep" }], {});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].shotId, latest.id);
  assert.equal(rows[0].notes[0].note, "Keep");
});

test("elevation and shot detail use the full property and combine with statuses and notes", () => {
  const normal = { elevation: "West", detailType: "Entry", status: "regular", notes: [] };
  const rows = Array(25).fill(normal);
  const last = { elevation: "North", detailType: "Window", status: "active", notes: [{ id: "a" }] };
  rows.push(last, { ...last, elevation: "North Elevation", detailType: " ENTRY " });
  const options = photoNoteOptions(rows);
  assert.deepEqual(options.elevations.map((v) => v.value), ["north", "west"]);
  assert.deepEqual(options.details.map((v) => v.value), ["entry", "window"]);
  const filters = { elevation: "north elevation", detail: "window", status: "regular,active", onlyNotes: true };
  assert.deepEqual(filterPhotoNotes(rows, filters), [last]);
  assert.deepEqual(filterPhotoNotes(rows, { ...filters, elevation: "west" }), []);
  assert.deepEqual(filterPhotoNotes(rows, { ...filters, status: "resolved" }), []);
  assert.equal(filterPhotoNotes(rows, { detail: "entry" }).length, 26);
  assert.equal(filterPhotoNotes(rows, { elevation: "north" }).length, 2);
});


test("latest photo reason follows the issue, including field resolutions, separately from review comments", () => {
  const issueId = id(52);
  const issue = { id: "issue", issueId, shotId: id(53), capturedAt: "2026-12-14", activity: [],
    observationReason: "Older wording" };
  const flag = { id: id(54), issue_id: issueId, is_flagged: true, reason: "Loose trim", captured_at: "2026-12-13" };
  const photos = [
    { ...flag, id: issue.shotId, captured_at: "2026-12-14", capture_kind: "resolved_capture", reason: "Repaired" },
    { ...flag, id: id(55), captured_at: "2026-12-15", hidden_from_gallery: true, reason: "Hidden" },
    { ...flag, id: id(56), captured_at: "2026-12-15", issue_id: id(57), reason: "Unrelated" },
    flag, { ...flag, id: id(58), captured_at: "2026-12-12", reason: "Original" },
  ];
  for (const status of ["active", "pending_review", "resolved"]) {
    const rows = photoNoteRows([{ ...issue, status }], photos, [], {});
    assert.equal(rows[0].flagReason, "Repaired");
    const blank = [{ ...photos[0], reason: "  " }, ...photos.slice(1)];
    const fallback = photoNoteRows([{ ...issue, status }], blank, [], {});
    assert.equal(fallback[0].flagReason, "Loose trim");
    assert.deepEqual(filterPhotoNotes(rows, { onlyNotes: true }), []);
  }
});

test("a later property report retires resolved details without a retake and preserves history for a future shot", () => {
  const first = { ...photo, building: "B1", elevation: "West", detail_type: "Door", angle_index: 1 };
  const old = { id: id(62), note: "First visit", shot_id: first.id, created_at: "2026-12-15" };
  const issue = { id: "issue", shotId: id(63), packageId: id(64), status: "resolved", building: "B1",
    elevation: "West", detailType: "Door", angleIndex: 1, capturedAt: "2026-12-16T10:00:00Z",
    observationReason: "Damaged hinge", activity: [{ id: id(65), note: "Repaired", activityType: "note_added",
      createdAt: "2026-12-19" }] };
  const report = { id: issue.packageId, session_id: id(66), session_completed_at: "2026-12-16T15:00:00Z" };
  const next = { id: id(67), session_id: id(68), session_completed_at: "2026-12-17T15:00:00Z" };
  const packages = [next, report, { ...report, id: id(69), completed_at: "2026-12-18" }];
  const read = (updates = {}) => photoNoteRows([{ ...issue, ...updates }], [first], [old], { packages });
  assert.equal(photoNoteRows([issue], [first], [old], { packages: [report] })[0].status, "resolved");
  assert.deepEqual(read(), []);
  assert.equal(read({ status: "pending_review" })[0].status, "pending_review");
  assert.equal(read({ status: "active" })[0].status, "active");
  assert.equal(read({ resolvedAt: "2026-12-17T16:00:00Z" })[0].status, "resolved");
  const latest = { ...first, id: id(70), captured_at: "2026-12-20", storage_path: first.storage_path.replace(shotId, id(70)) };
  const rows = photoNoteRows([issue], [first, latest], [old], { packages });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].shotId, latest.id);
  assert.equal(rows[0].status, "regular");
  assert.equal(rows[0].flagReason, undefined);
  assert.deepEqual(rows[0].notes.map((n) => n.note), ["Repaired", "First visit"]);
  assert.deepEqual(filterPhotoNotes(rows, { status: "resolved" }), []);
});

test("all pending photos use their own reasons when the original observation still has the old wording", () => {
  const issues = [], photos = [];
  for (let i = 0; i < 10; i++) {
    const issueId = id(100 + i), shotId = id(200 + i);
    const original = { id: id(300 + i), issue_id: issueId, capture_kind: "follow_up_capture",
      is_flagged: true, reason: "Original " + i, captured_at: "2026-11-04T11:00:00Z" };
    const current = { ...original, id: shotId, capture_kind: "resolved_capture", issue_status: "pending_review",
      captured_at: "2026-11-04T13:00:00Z", reason: "Latest " + i };
    photos.push(current, original, { ...current, id: id(400 + i), lifecycle_state: "superseded",
      reason: "Replaced", captured_at: "2026-11-04T14:00:00Z" });
    issues.push({ id: "issue-" + i, issueId, shotId, status: "pending_review", observationReason: original.reason,
      activity: [{ id: id(500 + i), activityType: "completion_submitted", note: "Review comment" }] });
  }
  const rows = photoNoteRows(issues, photos, [], {});
  assert.equal(rows.length, 10);
  for (const row of rows) {
    assert.equal(row.flagReason, "Latest " + row.id.split("-")[1]);
    assert.equal(row.notes[0].note, "Review comment");
  }
});
