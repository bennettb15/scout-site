import assert from "node:assert/strict";
import test from "node:test";
import { saveLifecycle } from "../api/admin/customer-lifecycle.js";

const orgId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const endedAt = "2026-01-02T00:00:00.000Z";

function lifecycleService({ existing, rpcError = null }) {
  const calls = { rpc: [], upsert: [] };
  const saved = {
    org_id: orgId,
    pilot_signed_at: null,
    pilot_expires_at: null,
    ongoing_started_at: null,
    ongoing_expires_at: null,
    access_ended_at: endedAt,
    internal_notes: "",
    updated_at: "2026-01-03T00:00:00.000Z",
  };
  const service = {
    from(table) {
      if (table === "orgs") {
        return {
          select() { return this; }, eq() { return this; }, is() { return this; },
          async maybeSingle() { return { data: { id: orgId }, error: null }; },
        };
      }
      assert.equal(table, "customer_lifecycle");
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: existing, error: null }; },
        upsert(row) { calls.upsert.push(row); return { error: null }; },
        async single() { return { data: saved, error: null }; },
      };
    },
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      return rpcError
        ? { data: null, error: rpcError }
        : { data: { restoredMemberships: 2, restoredInvites: 1 }, error: null };
    },
  };
  return { service, calls };
}

test("clearing a pilot ended by expiration uses the atomic restoration path", async () => {
  const { service, calls } = lifecycleService({ existing: {
    access_ended_at: endedAt,
    pilot_expires_at: "2026-01-01T00:00:00.000Z",
    ongoing_started_at: null,
    updated_at: "2026-01-02T00:00:00.000Z",
  } });
  const result = await saveLifecycle(service, { id: userId }, { orgId,
    pilotSignedAt: null, pilotExpiresAt: null, ongoingStartedAt: null,
    ongoingExpiresAt: null, internalNotes: "" });
  assert.equal(calls.upsert.length, 0);
  assert.equal(calls.rpc[0].name, "clear_expired_customer_pilot");
  assert.equal(calls.rpc[0].args.expected_access_ended_at, endedAt);
  assert.equal(result.pilotClearedAfterExpiration, true);
  assert.equal(result.restoredMemberships, 2);
});

test("clearing an ongoing expiration does not restore the earlier pilot access", async () => {
  const { service, calls } = lifecycleService({ existing: {
    access_ended_at: endedAt,
    pilot_expires_at: "2026-01-01T00:00:00.000Z",
    ongoing_started_at: "2026-01-01T12:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  } });
  const result = await saveLifecycle(service, { id: userId }, { orgId,
    pilotSignedAt: null, pilotExpiresAt: null, ongoingStartedAt: null,
    ongoingExpiresAt: null, internalNotes: "" });
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.upsert.length, 1);
  assert.equal(result.restoredMemberships, 0);
});

test("restoration failure does not report a successful save", async () => {
  const { service, calls } = lifecycleService({ existing: {
    access_ended_at: endedAt,
    pilot_expires_at: "2026-01-01T00:00:00.000Z",
    ongoing_started_at: null,
    updated_at: "2026-01-02T00:00:00.000Z",
  }, rpcError: new Error("Database unavailable") });
  await assert.rejects(saveLifecycle(service, { id: userId }, { orgId,
    pilotSignedAt: null, pilotExpiresAt: null, ongoingStartedAt: null,
    ongoingExpiresAt: null, internalNotes: "" }), /Database unavailable/);
  assert.equal(calls.upsert.length, 0);
});
