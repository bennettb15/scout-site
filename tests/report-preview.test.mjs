import test from "node:test";
import assert from "node:assert/strict";
import { fetchReportPdf, reportBlob } from "../src/lib/reportPdf.js";

test("preview accepts inline and attachment PDFs and preserves the download bytes", async () => {
  const bytes = new TextEncoder().encode("%PDF-1.7\npreview sample\n%%EOF");
  for (const type of ["application/pdf", "application/octet-stream"]) {
    const blob = await reportBlob(new Response(bytes, { headers: {
      "Content-Type": type, "Content-Disposition": "attachment",
    } }));
    assert.equal(blob.type, "application/pdf");
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  }
});

test("expired downloads, empty files and HTML errors cannot open as a preview", async () => {
  await assert.rejects(reportBlob(new Response("Expired", { status: 410 })), /Unable to load/);
  for (const data of ["", "<html>Sign in</html>", '{"error":"Missing file"}']) {
    await assert.rejects(reportBlob(new Response(data)), /valid PDF/);
  }
});

test("signed storage download uses no session credentials and respects cancellation", async (t) => {
  const controller = new AbortController();
  const link = { downloadUrl: "https://example.test/file?signature=temporary", filename: "Status.pdf" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, link.downloadUrl);
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    assert.equal(options.headers, undefined);
    assert.equal(options.signal, controller.signal);
    options.signal.throwIfAborted();
    return new Response("%PDF-1.7");
  });
  const file = await fetchReportPdf(link, controller.signal);
  assert.equal(file.name, link.filename);
  controller.abort();
  await assert.rejects(fetchReportPdf(link, controller.signal), { name: "AbortError" });
});
