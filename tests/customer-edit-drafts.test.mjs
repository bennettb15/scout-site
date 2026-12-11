import assert from "node:assert/strict";
import test from "node:test";
import { clearCustomerEditDraft, readCustomerEditDraft, writeCustomerEditDraft } from "../src/lib/customerEditDrafts.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

test("unsaved edits restore only for their user, organization, and section", () => {
  const storage = memoryStorage();
  const baseline = { name: "", phone: "" };
  writeCustomerEditDraft("owner-a", "org-a", "contact", { name: "Larry Collins", phone: "7402071389" }, baseline, storage);
  assert.deepEqual(readCustomerEditDraft("owner-a", "org-a", "contact", baseline, storage),
    { name: "Larry Collins", phone: "7402071389" });
  assert.deepEqual(readCustomerEditDraft("owner-b", "org-a", "contact", baseline, storage), baseline);
  assert.deepEqual(readCustomerEditDraft("owner-a", "org-b", "contact", baseline, storage), baseline);
  assert.deepEqual(readCustomerEditDraft("owner-a", "org-a", "dates", baseline, storage), baseline);
  clearCustomerEditDraft("owner-a", "org-a", "contact", storage);
  assert.deepEqual(readCustomerEditDraft("owner-a", "org-a", "contact", baseline, storage), baseline);
});

test("returning to the saved value removes its draft", () => {
  const storage = memoryStorage();
  const baseline = { internalNotes: "Original" };
  writeCustomerEditDraft("owner-a", "org-a", "notes", { internalNotes: "Changed" }, baseline, storage);
  writeCustomerEditDraft("owner-a", "org-a", "notes", baseline, baseline, storage);
  assert.deepEqual(readCustomerEditDraft("owner-a", "org-a", "notes", baseline, storage), baseline);
});
