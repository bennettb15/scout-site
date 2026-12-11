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
    contactName: "  larry McDonald o'brien  ",
    contactPhone: "  +1 614 555 0123  ",
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].org_id, orgId);
  assert.equal(writes[0].updated_by, userId);
  assert.deepEqual(contact.name, "Larry McDonald O'Brien");
  assert.deepEqual(contact.phone, "(614) 555-0123");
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

test("a ten-digit contact phone is saved in the requested display format", async () => {
  const writes = [];
  const contact = await saveContact(contactService(writes), { id: userId }, {
    orgId,
    contactName: "Larry Collins",
    contactPhone: "7402071389",
  });
  assert.equal(contact.phone, "(740) 207-1389");
  assert.equal(writes[0].contact_phone, "(740) 207-1389");
});

test("an incomplete contact phone is rejected before any write", async () => {
  const writes = [];
  await assert.rejects(
    saveContact(contactService(writes), { id: userId }, {
      orgId,
      contactName: "Larry Collins",
      contactPhone: "7402071",
    }),
    { status: 400, message: "Phone number must have 10 digits." }
  );
  assert.equal(writes.length, 0);
});
