import {
  canManageCustomerLifecycle,
  lifecycleExpiry,
  lifecycleStatus,
  pilotEndFromSignature,
} from "../../api-lib/customerLifecycle.js";
import { adminEmailSet } from "../../api-lib/portalAdminAccess.js";
import { capitalizeContactName, formatUsPhoneNumber } from "../../api-lib/customerContactFormatting.js";
import { readJsonBody, validateUuid } from "../_portalAdminShared.js";
import {
  authenticateRequest,
  createServiceClient,
  methodAllowed,
  sendJson,
} from "../_reportPortalShared.js";

function parseDate(value, label) {
  if (value === null || value === undefined || value === "") return null;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) {
    throw Object.assign(new Error(`${label} must be a valid date and time.`), { status: 400 });
  }
  return new Date(time).toISOString();
}

function publicLifecycle(row) {
  return {
    orgId: row.org_id,
    pilotSignedAt: row.pilot_signed_at,
    pilotExpiresAt: row.pilot_expires_at,
    ongoingStartedAt: row.ongoing_started_at,
    ongoingExpiresAt: row.ongoing_expires_at,
    accessEndedAt: row.access_ended_at,
    internalNotes: row.internal_notes || "",
    updatedAt: row.updated_at,
    status: lifecycleStatus(row),
    effectiveExpiresAt: lifecycleExpiry(row),
  };
}

function publicContact(row) {
  return {
    name: capitalizeContactName(row.contact_name || ""),
    phone: formatUsPhoneNumber(row.contact_phone || ""),
    updatedAt: row.updated_at,
  };
}

function contactText(value, label, maxLength) {
  if (typeof value !== "string") {
    throw Object.assign(new Error(`${label} must be text.`), { status: 400 });
  }
  const text = value.trim();
  if (text.length > maxLength) {
    throw Object.assign(new Error(`${label} must be ${maxLength} characters or fewer.`), { status: 400 });
  }
  return text;
}

async function readAll(service) {
  const [{ data: orgs, error: orgError }, { data: lifecycles, error: lifecycleError },
    { data: schedules, error: scheduleError }, { data: contacts, error: contactError }] =
    await Promise.all([
      service.from("orgs").select("id,name,deleted_at").order("name"),
      service.from("customer_lifecycle").select("*").order("updated_at", { ascending: false }),
      service.from("organization_retention_schedule").select("org_id,status,last_error,updated_at"),
      service.from("organization_contact_details").select("org_id,contact_name,contact_phone,updated_at"),
    ]);
  if (orgError || lifecycleError || scheduleError || contactError) {
    throw orgError || lifecycleError || scheduleError || contactError;
  }
  const byOrg = new Map((lifecycles || []).map((row) => [row.org_id, row]));
  const scheduleByOrg = new Map((schedules || []).map((row) => [row.org_id, row]));
  const contactByOrg = new Map((contacts || []).map((row) => [row.org_id, row]));
  return (orgs || []).filter((org) => !org.deleted_at || scheduleByOrg.has(org.id)).map((org) => {
    const schedule = scheduleByOrg.get(org.id);
    return {
      id: org.id,
      name: org.name,
      lifecycle: byOrg.has(org.id) ? publicLifecycle(byOrg.get(org.id)) : null,
      contact: contactByOrg.has(org.id) ? publicContact(contactByOrg.get(org.id)) : null,
      deletion: org.deleted_at ? {
        status: schedule?.status || "queued",
        error: Boolean(schedule?.last_error) || (
          schedule && new Date(schedule.updated_at).getTime() < Date.now() - 15 * 60_000
        ),
      } : null,
    };
  });
}

export async function saveContact(service, user, body) {
  const orgId = validateUuid(body.orgId);
  if (!orgId) throw Object.assign(new Error("A valid organization is required."), { status: 400 });
  const { data: org, error: orgError } = await service
    .from("orgs").select("id").eq("id", orgId).is("deleted_at", null).maybeSingle();
  if (orgError) throw orgError;
  if (!org) throw Object.assign(new Error("Organization not found."), { status: 404 });

  const contactName = capitalizeContactName(contactText(body.contactName, "Contact name", 120));
  const contactPhone = formatUsPhoneNumber(contactText(body.contactPhone, "Phone number", 40));
  if (contactPhone && !/^\(\d{3}\) \d{3}-\d{4}$/.test(contactPhone)) {
    throw Object.assign(new Error("Phone number must have 10 digits."), { status: 400 });
  }
  const { data, error } = await service.from("organization_contact_details").upsert({
    org_id: orgId,
    contact_name: contactName,
    contact_phone: contactPhone,
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  }, { onConflict: "org_id" }).select("org_id,contact_name,contact_phone,updated_at").single();
  if (error) throw error;
  return publicContact(data);
}

export async function saveLifecycle(service, user, body) {
  const orgId = validateUuid(body.orgId);
  if (!orgId) throw Object.assign(new Error("A valid organization is required."), { status: 400 });
  const { data: org, error: orgError } = await service
    .from("orgs").select("id").eq("id", orgId).is("deleted_at", null).maybeSingle();
  if (orgError) throw orgError;
  if (!org) throw Object.assign(new Error("Organization not found."), { status: 404 });
  const { data: existing, error: existingError } = await service.from("customer_lifecycle")
    .select("access_ended_at,pilot_expires_at,ongoing_started_at,updated_at")
    .eq("org_id", orgId).maybeSingle();
  if (existingError) throw existingError;

  const pilotSignedAt = parseDate(body.pilotSignedAt, "Pilot signed date");
  const pilotExpiresAt = parseDate(body.pilotExpiresAt, "Pilot expiration")
    || (pilotSignedAt ? pilotEndFromSignature(pilotSignedAt) : null);
  const ongoingStartedAt = parseDate(body.ongoingStartedAt, "Ongoing start");
  const ongoingExpiresAt = parseDate(body.ongoingExpiresAt, "Ongoing expiration");
  const internalNotes = String(body.internalNotes || "").trim();
  if (internalNotes.length > 2000) {
    throw Object.assign(new Error("Internal notes must be under 2,000 characters."), { status: 400 });
  }
  if (Boolean(pilotSignedAt) !== Boolean(pilotExpiresAt) ||
      (pilotSignedAt && new Date(pilotExpiresAt) <= new Date(pilotSignedAt))) {
    throw Object.assign(new Error("Pilot expiration must be after the signed date."), { status: 400 });
  }
  if ((ongoingExpiresAt && !ongoingStartedAt) ||
      (ongoingStartedAt && ongoingExpiresAt && new Date(ongoingExpiresAt) <= new Date(ongoingStartedAt))) {
    throw Object.assign(new Error("Ongoing access needs a start date; an optional end date must be later."), { status: 400 });
  }
  if (pilotExpiresAt && ongoingStartedAt && new Date(ongoingStartedAt) > new Date(pilotExpiresAt)) {
    throw Object.assign(new Error("Ongoing access must start by the pilot cutoff. Extend the pilot first if needed."), { status: 400 });
  }
  const proposed = {
    pilot_signed_at: pilotSignedAt,
    pilot_expires_at: pilotExpiresAt,
    ongoing_started_at: ongoingStartedAt,
    ongoing_expires_at: ongoingExpiresAt,
  };
  const effective = lifecycleExpiry(proposed);
  if (effective && new Date(effective) <= new Date() && body.confirmImmediateExpiration !== true) {
    throw Object.assign(new Error("This date has passed. Confirm that saving should end customer access."), { status: 409 });
  }
  const clearingExpiredPilot = !pilotSignedAt && existing?.access_ended_at &&
    existing?.pilot_expires_at &&
    new Date(existing.pilot_expires_at) <= new Date(existing.access_ended_at) &&
    (!existing.ongoing_started_at || new Date(existing.ongoing_started_at) > new Date(existing.access_ended_at)) &&
    (!effective || new Date(effective) > new Date());
  let restoration = { restoredMemberships: 0, restoredInvites: 0 };
  if (clearingExpiredPilot) {
    const { data, error } = await service.rpc("clear_expired_customer_pilot", {
      target_org_id: orgId,
      expected_access_ended_at: existing.access_ended_at,
      expected_updated_at: existing.updated_at,
      actor_user_id: user.id,
      next_ongoing_started_at: ongoingStartedAt,
      next_ongoing_expires_at: ongoingExpiresAt,
      next_internal_notes: internalNotes,
      trusted_admin_emails: [...adminEmailSet()],
    });
    if (error?.message?.includes("Pilot expiration changed")) {
      throw Object.assign(new Error("Pilot details changed. Refresh this customer and try again."), { status: 409 });
    }
    if (error) throw error;
    restoration = { ...data, pilotClearedAfterExpiration: true };
  } else {
    const { error } = await service.from("customer_lifecycle").upsert({
      org_id: orgId,
      ...proposed,
      internal_notes: internalNotes,
      access_ended_at: existing?.access_ended_at || null,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }, { onConflict: "org_id" });
    if (error) throw error;
  }

  if (effective && new Date(effective) <= new Date()) {
    const { error: expireError } = await service.rpc("expire_due_customer_access", {
      trusted_admin_emails: [...adminEmailSet()],
    });
    if (expireError) throw expireError;
    const { error: retentionError } = await service.rpc("reconcile_org_retention_schedule", {
      trusted_admin_emails: [...adminEmailSet()],
    });
    if (retentionError) throw retentionError;
  }
  const { data: saved, error: savedError } = await service.from("customer_lifecycle")
    .select("*").eq("org_id", orgId).single();
  if (savedError) throw savedError;
  return { lifecycle: publicLifecycle(saved), ...restoration };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    methodAllowed(req, res, ["GET", "PATCH", "OPTIONS"]);
    return;
  }
  if (!methodAllowed(req, res, ["GET", "PATCH", "OPTIONS"])) return;
  res.setHeader("Cache-Control", "no-store");
  const auth = await authenticateRequest(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  if (!canManageCustomerLifecycle(auth.user.email)) {
    return sendJson(res, 403, { error: "Private customer access required." });
  }

  try {
    const service = createServiceClient();
    if (req.method === "GET") {
      return sendJson(res, 200, { organizations: await readAll(service) });
    }
    const body = await readJsonBody(req);
    if (body.action === "contact") {
      const contact = await saveContact(service, auth.user, body);
      return sendJson(res, 200, { contact });
    }
    if (body.action) {
      return sendJson(res, 400, { error: "Unknown customer admin action." });
    }
    return sendJson(res, 200, await saveLifecycle(service, auth.user, body));
  } catch (error) {
    return sendJson(res, error.status || 500, {
      error: error.status ? error.message : "Unable to load or save customer details.",
    });
  }
}
