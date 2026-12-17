import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { buildNotesReport, reportRowKey, reportNoteKey, selectReportRows } from "../api-lib/notesReport.js";
import { filterPhotoNotes } from "../api-lib/photoNotes.js";

const shared = { id: "1", shotId: "old", kind: "Guided", note: "Selected text",
  actorEmail: "internal@example.org", createdAt: "2026-12-03T16:00:00Z" };
const internal = { ...shared, kind: "Active Issue", note: "Office only" };
const row = { id: "current", shotId: "current-shot", status: "pending_review", angleIndex: 1,
  detailType: "Roof", building: "A", elevation: "North", flagReason: "Pending review text",
  reviewPhoto: "https://example.org/photo.jpg?token=original", notes: [internal, shared] };
const choice = { key: reportRowKey(row), notes: [reportNoteKey(shared)], reason: false };

test("only explicitly selected text is exported, even with mixed history and matching IDs", () => {
  const [item] = selectReportRows([row], [{ ...choice, image: "malicious", note: "untrusted" }]);
  assert.equal(item.shotId, row.shotId);
  assert.deepEqual(item.notes, [{ text: shared.note, createdAt: shared.createdAt }]);
  assert.equal(item.reason, "");
  assert.doesNotMatch(JSON.stringify(item), /@|Office only|Pending review text|token|malicious|untrusted/);
  const [reason] = selectReportRows([row], [{ ...choice, notes: [], reason: true }]);
  assert.equal(reason.reason, row.flagReason);
  assert.deepEqual(reason.notes, []);
  const [photo] = selectReportRows([row], [{ ...choice, notes: [] }]);
  assert.equal(photo.reason, "");
  assert.deepEqual(photo.notes, []);
});

test("rejects changes to the selected text, photo, status, or filters without rejecting refreshed signatures", () => {
  for (const changed of [
    { notes: [internal] }, { notes: [{ ...shared, note: "Private revision" }] },
    { shotId: "retake" }, { status: "resolved" }, { flagReason: "Changed reason" },
    { reviewPhoto: "https://example.org/different.jpg" }, { angleIndex: 2 },
  ]) assert.equal(selectReportRows([{ ...row, ...changed }], [choice]), null);
  assert.ok(selectReportRows([{ ...row, reviewPhoto: "https://example.org/photo.jpg?token=new" }], [choice]));
  assert.equal(selectReportRows(filterPhotoNotes([row], { elevation: "South" }), [choice]), null);
  assert.equal(selectReportRows([row], [choice, choice]), null);
  assert.equal(selectReportRows([row], [{ ...choice, notes: [...choice.notes, ...choice.notes] }]), null);
  assert.equal(selectReportRows([row], []), null);
});

test("reports can span multiple Notes pages and sort angles numerically", () => {
  const rows = Array.from({length: 51}, (_, i) => ({ ...row, angleIndex: 51 - i, id: String(i), shotId: String(i) }));
  const result = selectReportRows(rows, rows.map((item) => ({ key: reportRowKey(item), notes: [], reason: false })));
  assert.deepEqual(result.map((item) => item.angleIndex), rows.map((_, i) => i + 1));
});

test("long dated notes with hard breaks and long words flow onto continuation pages", async () => {
  const image = await sharp({ create: { width: 120, height: 160, channels: 3, background: "white" } }).jpeg().toBuffer();
  const notes = Array.from({ length: 8 }, (_, i) => ({ createdAt: shared.createdAt, text: i + "\n" + "a".repeat(980) }));
  const pdf = await buildNotesReport({
    rows: [{ ...row, image, notes }, { ...row, status: "resolved", notes: [], image }],
    name: "Sample", address: "1 Sample Way", orgName: "Example", logo: image, scoutLogo: image,
  });
  assert.ok((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 2);
  assert.ok(pdf.length < 4_300_000);
});
