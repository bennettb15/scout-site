import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { processDiscardedDraft } from "../api-lib/discardDraftStorage.js";

const session = randomUUID(), org = randomUUID(), property = randomUUID();
const root = `orgs/${org}/properties/${property}/sessions/${session}/`;
const original = (id) => ({
  bucket: "scoutcapture-originals", path: `sessions/${session}/shots/${id}/original.jpg`,
});
const preview = { bucket: "scoutcapture-deliverables", path: root + "previews/original-jpg/photo.jpg" };
const snapshot = { bucket: "scoutcapture-session-snapshots", path: root + "snapshots/draft/a.json" };
const ticket = randomUUID();
const claim = (objects) => ({ session, org, property, token: randomUUID(), objects });

function mock(jobs, { failAt, verify = true } = {}) {
  const calls = [], checks = [];
  return {
    calls, checks,
    async rpc(name, params) {
      if (name === "claim_discarded_draft_files") {
        assert.deepEqual(params, { ticket });
        return { data: jobs.shift() ?? null };
      }
      assert.equal(name, "verify_discarded_draft_files");
      checks.push(params);
      return { data: verify };
    },
    storage: { from: (bucket) => ({
      async remove(paths) {
        calls.push({ bucket, paths });
        return calls.length === failAt ? { error: new Error("temporary outage") } : {};
      },
    }) },
  };
}

test("only the claimed session's originals, previews and draft payloads are removed", async () => {
  const originals = Array.from({ length: 51 }, (_, i) => original(i));
  const job = claim([...originals, preview, snapshot]);
  const service = mock([job]);
  assert.equal(await processDiscardedDraft(service, ticket), "completed");
  assert.deepEqual(service.calls.map((c) => c.paths.length), [50, 1, 1, 1]);
  assert.deepEqual(service.calls.flatMap(({ bucket, paths }) => paths.map((path) => ({ bucket, path }))), job.objects);
  assert.deepEqual(service.checks, [{ target_session: session, claim_token: job.token }]);
});

test("malformed and cross-session paths reject the entire batch before deletion", async () => {
  for (const object of [
    { ...preview, path: root + "reports/report.pdf" },
    { ...preview, path: preview.path.replace(property, randomUUID()) },
    { ...snapshot, path: snapshot.path.replace("draft", "completed") },
    { ...snapshot, path: snapshot.path.replace(org, randomUUID()) },
    { ...original(1), bucket: "other" }, original(".."), original("%2e%2e"),
    { ...original(1), path: original(1).path.replace(session, randomUUID()) },
  ]) {
    const service = mock([claim([original(2), object])]);
    await assert.rejects(processDiscardedDraft(service, ticket), /Unsafe draft storage path/);
    assert.equal(service.calls.length, 0);
    assert.equal(service.checks.length, 0);
  }
});

test("partial failures leave the claim unfinished and a new claim retries only missing files", async () => {
  const service = mock([claim([original(1), preview, snapshot])], { failAt: 2 });
  await assert.rejects(processDiscardedDraft(service, ticket), /temporary outage/);
  assert.equal(service.checks.length, 0);
  const retry = mock([claim([preview, snapshot])]);
  assert.equal(await processDiscardedDraft(retry, ticket), "completed");
  assert.deepEqual(retry.calls.map((c) => c.bucket), [preview.bucket, snapshot.bucket]);
});

test("a successful API response cannot complete a nonempty listing", async () => {
  const service = mock([claim([original(1)])], { verify: false });
  assert.equal(await processDiscardedDraft(service, ticket), "pending");
});

test("blocked, expired and duplicate claims never reach Storage", async () => {
  const service = mock([{ blocked: true }, claim([])]);
  assert.equal(await processDiscardedDraft(service, "not-a-ticket"), "invalid");
  assert.equal(await processDiscardedDraft(service, ticket), "blocked");
  assert.equal(await processDiscardedDraft(service, ticket), "completed");
  assert.equal(await processDiscardedDraft(service, ticket), "invalid");
  assert.equal(service.calls.length, 0);
  assert.equal(service.checks.length, 1);
});

test("endpoint rejects GET and caller-provided paths without a ticket", async () => {
  const { default: handler } = await import("../api/discard-draft-files.js");
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json() {} };
  for (const [method, code] of [["GET", 405], ["POST", 401]]) {
    await handler({ method, headers: {}, body: { session, objects: [preview] } }, res);
    assert.equal(res.code, code);
  }
});
