export function drawIndexFlagIcon(doc, x, y, color = '#dc2626') {
  const scale = 0.46;
  doc.save();
  doc.translate(x - 2.2, y - 3.9).scale(scale);
  doc
    .path("M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z")
    .fillColor(color)
    .fill();
  doc.restore();
}

export function drawPendingReviewIcon(doc, x, y, color = '#6d28d9') {
  doc.save();
  doc.lineWidth(1.6).strokeColor(color);
  doc.circle(x + 3, y + 2, 3).stroke();
  doc.moveTo(x + 5.3, y + 4.3).lineTo(x + 8.5, y + 7.5).stroke();
  doc.restore();
}

export function drawCompleteCheckIcon(doc, x, y, color) {
  doc.save();
  doc.translate(x - 2.6, y - 3.3).scale(0.55);
  doc.path('M5.2 12.6 L9.4 16.8 L18.8 7.2')
    .lineWidth(3.2).lineCap('round').lineJoin('round').strokeColor(color).stroke();
  doc.restore();
}
