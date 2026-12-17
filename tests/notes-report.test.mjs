import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { buildNotesReport, reportRowKey, filteredReportRows, notesCoverShot } from "../api-lib/notesReport.js";
import { filterPhotoNotes } from "../api-lib/photoNotes.js";

const shared = { id: "1", shotId: "old", kind: "Guided", note: "Selected text",
  actorEmail: "internal@example.org", createdAt: "2026-12-03T16:00:00Z" };
const internal = { ...shared, kind: "Active Issue", note: "Office only" };
const row = { id: "current", shotId: "current-shot", status: "pending_review", angleIndex: 1,
  detailType: "Roof", building: "A", elevation: "North", flagReason: "Pending review text",
  reviewPhoto: "https://example.org/photo.jpg?token=original", notes: [internal, shared] };
const key = reportRowKey(row);

test("all notes, including older visits and matching IDs, appear without author metadata", () => {
  const [item] = filteredReportRows([row], [key]);
  assert.equal(item.shotId, row.shotId);
  assert.deepEqual(item.notes, row.notes.map((n) => ({ text: n.note, createdAt: n.createdAt })));
  assert.equal(item.reason, row.flagReason);
  assert.doesNotMatch(JSON.stringify(item), /@|actorEmail|token/);
  const empty = { ...row, notes: [], flagReason: null };
  const [photo] = filteredReportRows([empty], [reportRowKey(empty)]);
  assert.equal(photo.reason, "");
  assert.deepEqual(photo.notes, []);
});

test("use the complete filtered set and reject changed photos or notes, ignoring signature renewal", () => {
  for (const changed of [
    { notes: [internal] }, { notes: [internal, { ...shared, note: "Edited" }] },
    { notes: [...row.notes, { ...shared, id: "new" }] },
    { shotId: "retake" }, { status: "resolved" }, { flagReason: "Changed reason" },
    { reviewPhoto: "https://example.org/different.jpg" }, { angleIndex: 2 },
  ]) assert.equal(filteredReportRows([{ ...row, ...changed }], [key]), null);
  assert.ok(filteredReportRows([{ ...row, reviewPhoto: "https://example.org/photo.jpg?token=new" }], [key]));
  const other = { ...row, id: "2", elevation: "South" };
  const both = [row, other];
  assert.equal(filteredReportRows(both, [key]), null);
  assert.equal(filteredReportRows(both, [key, key]), null);
  assert.equal(filteredReportRows([row], []), null);
  const filtered = filterPhotoNotes(both, { elevation: "North" });
  assert.deepEqual(filteredReportRows(filtered, [key]).map((r) => r.id), [row.id]);
});

test("reports include every batch of notes and sort angles numerically", () => {
  const rows = Array.from({length: 51}, (_, i) => ({ ...row, angleIndex: 51 - i, id: String(i), shotId: String(i) }));
  const result = filteredReportRows(rows, rows.map(reportRowKey));
  assert.deepEqual(result.map((item) => item.angleIndex), rows.map((_, i) => i + 1));
});

test("long dated notes with hard breaks and long words flow onto continuation pages", async () => {
  const image = await sharp({ create: { width: 120, height: 160, channels: 3, background: "white" } }).jpeg().toBuffer();
  const notes = Array.from({ length: 8 }, (_, i) => ({ createdAt: shared.createdAt, text: i + "\n" + "a".repeat(980) }));
  const pdf = await buildNotesReport({
    rows: [{ ...row, image, notes }, { ...row, status: "resolved", notes: [], image }],
    name: "Sample", address: "1 Sample Way", orgName: "Example", logo: image, scoutLogo: image,
  });
  assert.ok((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 3);
  assert.ok(pdf.length < 4_300_000);
});

test("short landscape photos still print two per page, with a final single for odd counts", async () => {
  const image = await sharp({ create: { width: 300, height: 70, channels: 3, background: "white" } }).jpeg().toBuffer();
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const pdf = await buildNotesReport({
      rows: Array.from({ length: n }, () => ({ ...row, notes: [], image })),
      name: "Sample", address: "1 Sample Way", orgName: "Example", scoutLogo: image,
    });
    assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g).length, 2 + Math.ceil(n / 2));
  }
});

test("cover uses the first available Overview of the latest ready visit with one", () => {
  const visits = ["first", "second", "third"].map((session_id, i) =>
    ({ session_id, session_completed_at: `2026-12-0${i + 1}T12:00:00Z` }));
  const photo = { id: "hero", session_id: "second", detail_type: "Overview",
    captured_at: "2026-12-02T11:00:00Z", upload_state: "uploaded" };
  const rows = [
    { ...photo, id: "other", session_id: "first" },
    { ...photo, id: "later", captured_at: "2026-12-02T11:01:00Z" },
    { ...photo, id: "detail", detail_type: "Entry", session_id: "third" },
    { ...photo, id: "hidden", hidden_from_gallery: true, session_id: "third" },
    { ...photo, id: "replaced", lifecycle_state: "superseded", session_id: "third" },
    { ...photo, id: "draft", session_id: "draft" },
    photo,
  ];
  assert.equal(notesCoverShot(rows, visits).id, "hero");
  assert.equal(notesCoverShot(rows, visits.slice(0, 1)).id, "other");
  assert.equal(notesCoverShot(rows, visits.slice(-1)), null);
});

test("compact Property Report index fits 30 short entries and links every photo", async () => {
  const image = await sharp({ create: { width: 64, height: 48, channels: 3, background: "white" } }).jpeg().toBuffer();
  for (const n of [30, 31]) {
    const pdf = await buildNotesReport({
      rows: Array.from({ length: n }, (_, i) => ({
        ...row, image, notes: [], building: "B1", angleIndex: i + 1,
        status: ["active", "pending_review", "resolved", "regular"][i % 4],
      })),
      name: "Sample", scoutLogo: image,
    });
    const raw = pdf.toString("latin1");
    assert.equal(raw.match(/\/Type \/Page\b/g).length, 1 + Math.ceil(n / 30) + Math.ceil(n / 2));
    assert.equal(raw.match(/\/Subtype \/Link\b/g).length, n);
  }
});
