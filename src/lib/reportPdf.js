// Storage can return a download attachment or an octet stream. Only open
// actual PDF bytes, and keep portal credentials off the signed storage URL.
export async function reportBlob(response) {
  if (!response.ok) throw new Error("Unable to load the report. Try downloading it again.");
  const blob = await response.blob();
  if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("The report did not return a valid PDF.");
  return blob.type === "application/pdf" ? blob : blob.slice(0, blob.size, "application/pdf");
}

export async function fetchReportPdf(link, signal) {
  const response = await fetch(link.downloadUrl, { signal, credentials: "omit", cache: "no-store" });
  return { blob: await reportBlob(response), name: link.filename || "Report.pdf" };
}
