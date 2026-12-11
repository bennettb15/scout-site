import assert from "node:assert/strict";
import test from "node:test";
import { saveContact } from "../api/admin/customer-lifecycle.js";

const orgId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";

function contactService(writes) {
  return {
    from(table) {
      if (table === "orgs") {
        return {
          select() { return this; },
          eq() { return this; },
          is() { return this; },
          async maybeSingle() { return { data: { id: orgId }, error: null }; },
        };
      }
      assert.equal(table, "organization_contact_details");
      return {
        upsert(row) { writes.push(row); return this; },
        select() { return this; },
        async single() { return { data: writes.at(-1), error: null }; },
      };
    },
  };
}

test("saving an organization contact writes only contact details, leaving customer dates alone", async () => {
  const writes = [];
  const contact = await saveContact(contactService(writes), { id: userId }, {
    orgId,
    contactName: "  Jordan Lee  ",
    contactPhone: "  +1 614 555 0123  ",
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].org_id, orgId);
  assert.equal(writes[0].updated_by, userId);
  assert.deepEqual(contact.name, "Jordan Lee");
  assert.deepEqual(contact.phone, "+1 614 555 0123");
});

test("invalid contact input is rejected before any write", async () => {
  const writes = [];
  await assert.rejects(
    saveContact(contactService(writes), { id: userId }, {
      orgId,
      contactName: "x".repeat(121),
      contactPhone: "",
    }),
    { status: 400 }
  );
  assert.equal(writes.length, 0);
});
