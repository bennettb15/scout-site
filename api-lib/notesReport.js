import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";

// Bind a choice to what the user actually reviewed, even across pagination.
// Signed URLs rotate, so use the underlying storage path without the signature.
function fingerprint(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("base64url");
}

export function reportRowKey(row) {
  return fingerprint(row.id, row.shotId, row.reviewPhoto?.split("?")[0], row.status, row.flagReason,
    row.building, row.elevation, row.detailType, row.angleIndex, row.capturedAt);
}

export function reportNoteKey(note) {
  return fingerprint(note.kind, note.id, note.shotId, note.createdAt, note.note);
}

// Resolve against fresh, authorized server rows only. Do not pass user profiles,
// internal activity fields, unselected text, or client-provided URLs to the PDF.
export function selectReportRows(rows, choices) {
  if (!Array.isArray(choices) || !choices.length || choices.length > rows.length) return null;
  const byKey = new Map(rows.map((row) => [reportRowKey(row), row]));
  const selected = [];
  for (const choice of choices) {
    const row = byKey.get(choice?.key);
    if (!row || !Array.isArray(choice.notes) || typeof choice.reason !== "boolean") return null;
    byKey.delete(choice.key);
    const keys = new Set(choice.notes);
    const notes = row.notes.filter((note) => keys.has(reportNoteKey(note)));
    if (keys.size !== choice.notes.length || notes.length !== keys.size || (choice.reason && !row.flagReason)) return null;
    selected.push({
      id: row.id, shotId: row.shotId, status: row.status, capturedAt: row.capturedAt,
      building: row.building, elevation: row.elevation, detailType: row.detailType, angleIndex: row.angleIndex,
      reason: choice.reason ? row.flagReason : "",
      notes: notes.map(({ note, createdAt }) => ({ text: note, createdAt })),
    });
  }
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return selected.sort((a, b) => collator.compare(a.building || "", b.building || "") ||
    collator.compare(a.elevation || "", b.elevation || "") ||
    Number(/^overview$/i.test(b.detailType)) - Number(/^overview$/i.test(a.detailType)) ||
    collator.compare(a.detailType || "", b.detailType || "") || a.angleIndex - b.angleIndex);
}

const navy = "#1c2742", blue = "#205bb2", gray = "#52647b", line = "#dbe3ed";
const states = {
  active: ["Flagged", "#b42327", "#ffeded"],
  pending_review: ["Pending review", "#6d28bb", "#f2ebff"],
  resolved: ["Resolved", "#146740", "#e1f6ec"],
};
const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
function stamp(value) {
  return value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : "";
}

// Measure before pagination, including hard breaks and strings with no spaces.
function wrap(doc, text, width) {
  const result = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let current = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = current ? current + " " + word : word;
      if (doc.widthOfString(next) <= width) { current = next; continue; }
      if (current) result.push(current);
      current = "";
      for (const char of word) {
        if (doc.widthOfString(current + char) > width) { result.push(current); current = ""; }
        current += char;
      }
    }
    result.push(current);
  }
  return result;
}

export async function buildNotesReport({ rows, name, address, orgName, logo, scoutLogo, generatedAt = new Date() }) {
  const doc = new PDFDocument({ size: "LETTER", autoFirstPage: false, margin: 0, bufferPages: true,
    info: { Title: "Property Report with Notes", Author: orgName || "Scout Systems" } });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const pdf = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const font = (size, bold) => doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  const text = (value, x, y, size, color, bold = false, options = {}) =>
    font(size, bold).fillColor(color).text(value, x, y, { lineBreak: false, ...options });
  const rule = (y) => doc.moveTo(36, y).lineTo(576, y).lineWidth(0.7).stroke(line);
  const top = 124, bottom = 732, right = 302, width = 274;
  let y;
  function newPage() {
    doc.addPage();
    doc.image(logo || scoutLogo, 36, 29, { fit: [109, 42], align: "left", valign: "center" });
    text("Property Report with Notes", 157, 30, 19, navy, true, { align: "right", width: 419 });
    text("Prepared " + stamp(generatedAt), 157, 56, 9, gray, false, { align: "right", width: 419 });
    text(name, 36, 78, 13, navy, true, { width: 540, height: 16, ellipsis: true, lineBreak: true });
    text(address, 36, 96, 9, gray, false, { width: 540, height: 12, ellipsis: true, lineBreak: true });
    rule(112);
    y = top;
  }
  for (const row of rows) {
    const state = states[row.status];
    const title = [row.detailType, row.angleIndex && "Angle " + row.angleIndex].filter(Boolean).join("  ·  ") || "Photo";
    const location = [row.building, row.elevation].filter(Boolean).join("  ·  ");
    const lines = [];
    function block(value, size, bold, color, gap, heading = false) {
      font(size, bold);
      wrap(doc, value, width).forEach((s, i) => lines.push({
        s, size, bold, color, gap: i ? 0 : gap, height: size + 4, heading,
      }));
    }
    if (row.reason) block(row.reason, 11, true, state?.[1] || navy, 0);
    for (const note of row.notes) {
      block(stamp(note.createdAt) || "Note", 9, true, blue, lines.length ? 12 : 0, true);
      block(note.text, 10.5, false, navy, 3);
    }
    const image = doc.openImage(row.image);
    const photoHeight = Math.min(246, 244 * image.height / image.width);
    const titleLines = wrap(font(14, true), title, width);
    const placeLines = location ? wrap(font(10, true), location, width) : [];
    const headingHeight = titleLines.length * 18 + placeLines.length * 14 + 10;
    const minHeight = photoHeight + (state ? 44 : 22);
    const contentHeight = headingHeight + lines.reduce((sum, l) => sum + l.height + l.gap, 0);
    if (!doc.page || y + Math.max(minHeight, contentHeight) > bottom) newPage();
    else rule(y - 13);
    const photoY = y;
    doc.image(image, 36, y, { fit: [244, photoHeight], align: "center", valign: "top" });
    if (row.capturedAt) text("Captured " + stamp(row.capturedAt), 36, y + photoHeight + 7, 9, gray);
    if (state) {
      const [label, color, fill] = state;
      const w = font(9, true).widthOfString(label) + 20;
      doc.roundedRect(36, y + photoHeight + 23, w, 18, 6).fill(fill);
      text(label, 46, y + photoHeight + 28, 9, color, true);
    }
    for (const s of placeLines) { text(s, right, y, 10, gray, true); y += 14; }
    for (const s of titleLines) { text(s, right, y, 14, navy, true); y += 18; }
    y += 10;
    let continued = false;
    for (const l of lines) {
      if (y + l.gap + l.height + (l.heading ? 18 : 0) > bottom) {
        newPage();
        continued = true;
        text("Notes continued", 36, y, 11, blue, true);
        text([location, title].filter(Boolean).join("  ·  "), 36, y + 20, 10, navy, true,
          { lineBreak: true, width: 244, height: 100, ellipsis: true });
      } else y += l.gap;
      text(l.s, right, y, l.size, l.color, l.bold);
      y += l.height;
    }
    y = Math.max(y, continued ? top + 120 : photoY + minHeight);
    y += 26;
  }
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    rule(745);
    text(orgName || "Scout Systems", 36, 756, 9, gray, true, { lineBreak: true, width: 340, height: 12, ellipsis: true });
    if (logo) doc.image(scoutLogo, 398, 752, { fit: [70, 16] });
    text("Page " + (i + 1) + " of " + count, 478, 756, 9, gray, false, { width: 98, align: "right" });
  }
  doc.end();
  return pdf;
}
