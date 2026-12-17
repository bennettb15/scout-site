import { drawIndexFlagIcon, drawPendingReviewIcon, drawCompleteCheckIcon } from "./reportStatusIcons.js";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";

// Compare the filtered page with a fresh server read. Ignore rotating URL
// signatures and author details, since neither is printed in the PDF.
export function reportRowKey(row) {
  return createHash("sha256").update(JSON.stringify([
    row.id, row.shotId, row.reviewPhoto?.split("?")[0], row.status, row.flagReason,
    row.building, row.elevation, row.detailType, row.angleIndex, row.capturedAt,
    row.notes.map((n) => [n.kind, n.id, n.shotId, n.createdAt, n.note]),
  ])).digest("base64url");
}

export function filteredReportRows(rows, keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length !== rows.length) return null;
  const expected = new Set(keys);
  if (expected.size !== keys.length || !rows.every((r) => expected.delete(reportRowKey(r)))) return null;
  const selected = rows.map((row) => ({
    id: row.id, shotId: row.shotId, status: row.status, capturedAt: row.capturedAt,
    building: row.building, elevation: row.elevation, detailType: row.detailType, angleIndex: row.angleIndex,
    reason: row.flagReason || "",
    notes: row.notes.map(({ note, createdAt }) => ({ text: note, createdAt })),
  }));
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return selected.sort((a, b) => collator.compare(a.building || "", b.building || "") ||
    collator.compare(a.elevation || "", b.elevation || "") ||
    Number(/^overview$/i.test(b.detailType)) - Number(/^overview$/i.test(a.detailType)) ||
    collator.compare(a.detailType || "", b.detailType || "") || a.angleIndex - b.angleIndex);
}

// A Notes report can span several visits. A follow-up with no Overview
// keeps the lead photo from the last ready visit that supplied one.
export function notesCoverShot(photos, packages) {
  const visits = new Map();
  for (const pkg of packages) {
    const when = Date.parse(pkg.session_completed_at || pkg.completed_at) || 0;
    visits.set(pkg.session_id, Math.max(when, visits.get(pkg.session_id) || 0));
  }
  const captured = (shot) => Date.parse(shot.captured_at || shot.created_at) || Number.MAX_SAFE_INTEGER;
  return photos.filter((shot) =>
    visits.has(shot.session_id) && !shot.deleted_at && !shot.hidden_from_gallery &&
    shot.upload_state === "uploaded" && (!shot.lifecycle_state || shot.lifecycle_state === "active") &&
    shot.capture_kind !== "reference" && /^overview$/i.test(shot.detail_type?.trim())
  ).sort((a, b) => visits.get(b.session_id) - visits.get(a.session_id) ||
    captured(a) - captured(b) || (a.angle_index || 1) - (b.angle_index || 1) ||
    a.id.localeCompare(b.id))[0] || null;
}

const navy = "#1c2742", blue = "#205bb2", gray = "#52647b", line = "#dbe3ed";
const states = {
  active: ["Flagged", "#b42327", "#ffeded", "#d32f2f"],
  pending_review: ["Pending review", "#6d28bb", "#f2ebff", "#8b5cf6"],
  resolved: ["Resolved", "#146740", "#e1f6ec", "#26ad56"],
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

export async function buildNotesReport({ rows, name, address, orgName, logo, scoutLogo, coverImage, coverStatus, coverCapturedAt, generatedAt = new Date() }) {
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
  // Match the standard Property Report's logo positions and photo treatment.
  const brand = doc.openImage(logo || scoutLogo);
  const scout = logo ? doc.openImage(scoutLogo) : brand;
  const coverRow = coverImage ? rows.find((row) => row.image === coverImage)
    : rows.find((row) => /^overview$/i.test(row.detailType)) || rows[0];
  const cover = coverImage || coverRow.image;
  const hero = doc.openImage(cover);
  function photo(buffer, x, y, w, h, state) {
    const image = buffer === cover ? hero : doc.openImage(buffer);
    const scale = Math.min(w / image.width, h / image.height);
    const width = image.width * scale, height = image.height * scale;
    const left = x + (w - width) / 2;
    const radius = Math.min(12, width / 2, height / 2);
    doc.save().roundedRect(left, y, width, height, radius).clip();
    doc.image(image, left, y, { width, height });
    doc.restore();
    if (state) {
      doc.save().lineWidth(3).roundedRect(left - 0.5, y - 0.5, width + 1, height + 1, radius + 0.5)
        .stroke(state[3]).restore();
    }
    return height;
  }
  function centered(value, y, size, bold = false, color = navy) {
    text(value, 72, y, size, color, bold, { width: 468, align: "center" });
  }
  function captureCaption(value, x, y, width) {
    const captured = stamp(value);
    text(captured ? "Captured " + captured : "Capture date unavailable", x, y, 9, gray, false,
      { width, align: "center" });
  }
  function drawCover() {
    doc.addPage();
    doc.image(brand, 72, 80, { fit: [468, 80], align: "center", valign: "center" });
    const height = photo(cover, 126, 178, 360, 182, states[coverStatus || coverRow?.status]);
    captureCaption(coverImage && coverCapturedAt || coverRow?.capturedAt, 126, 178 + height + 7, 360);
    centered("Property Report with Notes", 389, 20, true);
    const count = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
    centered([count(rows.length, "photo"), count(rows.reduce((n, row) => n + row.notes.length, 0), "note")].join("   ·   "), 422, 11, true, blue);
    const dates = rows.map((r) => Date.parse(r.capturedAt)).filter(Number.isFinite).sort((a, b) => a - b);
    const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium" });
    const range = dates.length ? [...new Set([day.format(dates[0]), day.format(dates.at(-1))])].join(" – ") : "";
    let cursor = 463;
    for (const [label, value] of [["Property Name", name], ["Property Address", address],
      ["Photo Dates", range], ["Prepared by", orgName], ["Report Date", stamp(generatedAt)]]) {
      if (!value) continue;
      const lines = wrap(font(11, false), label + ": " + value, 468);
      for (const entry of lines) {
        centered(entry, cursor, 11);
        cursor += 17;
      }
      cursor += 4;
    }
    centered("Capture dates identify when photos were taken. Notes may come from earlier visits.", 696, 9, false, gray);
  }
  function newPage() {
    doc.addPage();
    doc.image(brand, 221, 20, { fit: [170, logo ? 48 : 34], align: "center", valign: "center" });
  }
  drawCover();
  // Reserve the Property Report index first, then fill in ranges and links
  // once the photo pages and any note continuations have been laid out.
  const indexEntries = [];
  const buildingName = (row) => row.building?.trim().replace(/^B(\d+)$/i, "Building $1") || "";
  const singleDefault = rows.every((row) => !buildingName(row) || /^Building 1$/i.test(buildingName(row)));
  let section, indexY;
  rows.forEach((row, i) => {
    const building = singleDefault ? "" : buildingName(row);
    const elevation = row.elevation?.trim().replace(/\s+elevation$/i, "");
    const title = [building, elevation && elevation + " Elevation"].filter(Boolean).join(" ") || "Property";
    const state = states[row.status];
    const caption = [building, elevation, row.detailType, row.angleIndex && "Angle " + row.angleIndex]
      .filter(Boolean).join(" | ").toUpperCase() || "PHOTO";
    const label = caption + (state ? " | " + state[0] : "");
    const lines = wrap(font(9, false), label, state ? 427 : 440);
    if (lines.length > 4) lines.splice(2, lines.length - 3, "…");
    const height = 15 + (lines.length - 1) * 12;
    const changed = section?.title !== title;
    if (changed) section = { title, first: i, headers: [] };
    const newIndex = !i || indexY + (changed ? 34 : 0) + height > 696;
    if (newIndex) {
      newPage();
      text("Documentation Index", 64, 79, 24, "#000000", true);
      indexY = 120;
    }
    const page = doc.bufferedPageRange().count - 1;
    if (newIndex || changed) {
      if (!newIndex) indexY += 12;
      section.headers.push({ page, y: indexY });
      indexY += 22;
    }
    const color = state?.[1] || "#000000";
    if (state) {
      const marker = { active: drawIndexFlagIcon, pending_review: drawPendingReviewIcon, resolved: drawCompleteCheckIcon };
      marker[row.status](doc, 64, indexY + 4, state[3]);
    }
    lines.forEach((s, j) => text(s, state ? 77 : 64, indexY + 3 + j * 12, 9, color));
    doc.save().lineWidth(0.6).dash(1.5, { space: 2.5 })
      .moveTo(506, indexY + 7.5).lineTo(510, indexY + 7.5).stroke("#a6a6a6").restore();
    const destination = "detail-" + i;
    doc.goTo(64, indexY, 484, height, destination);
    indexEntries.push({ page, y: indexY + 3, destination, section });
    indexY += height + 3;
  });
  const top = 85, bottom = 723, right = 302, width = 274;
  // Reserve one half-page per photo. Overflow belongs to this pair and
  // continues before the next pair, without duplicating a photo or its notes.
  const gap = 26;
  const half = (bottom - top - gap) / 2;
  function drawLines(lines, start, limit) {
    let cursor = start;
    for (const [index, l] of lines.entries()) {
      const space = index ? l.gap : 0;
      // Keep a note's date with at least the first line of its text.
      if (cursor + space + l.height + (l.heading ? 18 : 0) > limit) return lines.slice(index);
      cursor += space;
      text(l.s, right, cursor, l.size, l.color, l.bold);
      cursor += l.height;
    }
    return [];
  }
  function drawRow(row, start, end) {
    const state = states[row.status];
    const title = [row.detailType, row.angleIndex && "Angle " + row.angleIndex].filter(Boolean).join("  ·  ") || "Photo";
    const location = [row.building, row.elevation].filter(Boolean).join("  ·  ");
    const lines = [];
    function block(value, size, bold, color, space, heading = false) {
      font(size, bold);
      wrap(doc, value, width).forEach((s, i) => lines.push({
        s, size, bold, color, gap: i ? 0 : space, height: size + 4, heading,
      }));
    }
    if (location) block(location, 10, true, gray, 0);
    block(title, 14, true, navy, 0);
    if (row.reason) block(row.reason, 11, true, state?.[1] || navy, 10);
    for (const note of row.notes) {
      block(stamp(note.createdAt) || "Note", 9, true, blue, 12, true);
      block(note.text, 10.5, false, navy, 3);
    }
    const photoHeight = photo(row.image, 36, start, 244, 246, state);
    captureCaption(row.capturedAt, 36, start + photoHeight + 8, 244);
    if (state) {
      const [label, color, fill] = state;
      const w = font(9, true).widthOfString(label) + 20;
      doc.roundedRect(158 - w / 2, start + photoHeight + 24, w, 18, 6).fill(fill);
      text(label, 168 - w / 2, start + photoHeight + 29, 9, color, true);
    }
    const height = lines.reduce((sum, l) => sum + l.height + l.gap, 0);
    const remaining = drawLines(lines, start, height > end - start ? end - 20 : end);
    if (!remaining.length) return null;
    text("Notes continue after this page", right, end - 12, 9, blue, true);
    return { label: [location, title].filter(Boolean).join("  ·  "), remaining };
  }
  for (let i = 0; i < rows.length; i += 2) {
    newPage();
    const pair = rows.slice(i, i + 2);
    const overflow = pair.map((row, index) => {
      const start = top + index * (half + gap);
      const entry = indexEntries[i + index];
      entry.target = entry.section.end = doc.bufferedPageRange().count;
      doc.addNamedDestination(entry.destination, "XYZ", 0, start - 8, null);
      if (index) rule(start - gap / 2);
      return drawRow(row, start, pair.length === 1 ? bottom : start + half);
    });
    for (const [index, part] of overflow.entries()) {
      if (!part) continue;
      let lines = part.remaining;
      while (lines.length) {
        newPage();
        text("Notes continued", 36, top, 11, blue, true);
        text(part.label, 36, top + 20, 10, navy, true,
          { lineBreak: true, width: 244, height: 100, ellipsis: true });
        lines = drawLines(lines, top, bottom);
      }
      indexEntries[i + index].section.end = doc.bufferedPageRange().count;
    }
  }
  for (const [i, entry] of indexEntries.entries()) {
    const { section } = entry;
    if (i === section.first) {
      const first = entry.target, last = section.end;
      const range = first === last ? " page " + first : " pages " + first + "-" + last;
      for (const header of section.headers) {
        doc.switchToPage(header.page);
        const titleWidth = 484 - font(11, true).widthOfString(range);
        const title = section.title;
        text(title, 64, header.y, 11, "#000000", true,
          { lineBreak: true, width: titleWidth, height: 14, ellipsis: true });
        text(range, 64 + Math.min(titleWidth, font(11, true).widthOfString(title)), header.y, 11, "#000000", true);
      }
    }
    doc.switchToPage(entry.page);
    text(String(entry.target), 514, entry.y, 9, "#000000", false, { width: 34, align: "right" });
  }
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    const footerY = logo ? 735 : 770;
    if (i > 0) text(address || name, 64, footerY, 9, gray, false, { lineBreak: true, width: 395, height: 12, ellipsis: true });
    if (logo) {
      text("Generated with", 64, 757, 8, gray);
      doc.image(scout, 124, 754, { fit: [52, 12] });
    }
    text("Page " + (i + 1) + " of " + count, 464, footerY, 9, gray, false, { width: 84, align: "right" });
  }
  doc.end();
  return pdf;
}
