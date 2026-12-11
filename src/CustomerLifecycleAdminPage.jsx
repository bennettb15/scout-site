import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Clock, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import { hasSupabaseConfig, supabase } from "./lib/supabaseClient";
import { readPortalContext, writePortalContext } from "./lib/portalContext";
import AccountMenu from "./components/AccountMenu";
import PortalNavigation from "./components/PortalNavigation";
import AdminSectionNavigation from "./components/AdminSectionNavigation";
import { capitalizeContactName, formatUsPhoneNumber } from "../api-lib/customerContactFormatting.js";
import { clearCustomerEditDraft, readCustomerEditDraft, writeCustomerEditDraft } from "./lib/customerEditDrafts.js";

const EMPTY_DRAFT = {
  pilotSignedAt: "",
  pilotExpiresAt: "",
  ongoingStartedAt: "",
  ongoingExpiresAt: "",
  internalNotes: "",
};

const EMPTY_CONTACT = { name: "", phone: "" };

function contactFor(contact) {
  return contact ? {
    name: capitalizeContactName(contact.name || ""),
    phone: formatUsPhoneNumber(contact.phone || ""),
  } : { ...EMPTY_CONTACT };
}

function localInput(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function isoValue(local) {
  if (!local) return null;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function thirtyDaysAfter(local) {
  const date = new Date(local);
  if (Number.isNaN(date.getTime())) return "";
  return localInput(new Date(date.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString());
}

function draftFor(lifecycle) {
  if (!lifecycle) return { ...EMPTY_DRAFT };
  return {
    pilotSignedAt: localInput(lifecycle.pilotSignedAt),
    pilotExpiresAt: localInput(lifecycle.pilotExpiresAt),
    ongoingStartedAt: localInput(lifecycle.ongoingStartedAt),
    ongoingExpiresAt: localInput(lifecycle.ongoingExpiresAt),
    internalNotes: lifecycle.internalNotes || "",
  };
}

const DATE_FIELDS = ["pilotSignedAt", "pilotExpiresAt", "ongoingStartedAt", "ongoingExpiresAt"];

function dateValues(dates) {
  return Object.fromEntries(DATE_FIELDS.map((field) => [field, dates[field] || ""]));
}

function editableDatesFor(userId, org) {
  const baseline = draftFor(org?.lifecycle);
  if (!org) return baseline;
  return {
    ...baseline,
    ...readCustomerEditDraft(userId, org.id, "dates", dateValues(baseline)),
    ...readCustomerEditDraft(userId, org.id, "notes", { internalNotes: baseline.internalNotes }),
  };
}

function editableContactFor(userId, org) {
  const baseline = contactFor(org?.contact);
  return org ? readCustomerEditDraft(userId, org.id, "contact", baseline) : baseline;
}

function dateLabel(iso) {
  if (!iso) return "Not set";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Not set";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function isExpiredDate(value) {
  return Boolean(value) && new Date(value).getTime() <= Date.now();
}

const STATUS_LABELS = {
  untracked: "No dates set",
  pilot: "Pilot active",
  ongoing: "Ongoing active",
  expired: "Expiration passed",
  "access-ended": "Access ended",
};

const STATUS_CLASSES = {
  untracked: "border-slate-200 bg-slate-100 text-slate-700",
  pilot: "border-blue-700 bg-blue-700 text-white",
  ongoing: "border-emerald-200 bg-emerald-50 text-emerald-800",
  expired: "border-red-200 bg-red-50 text-red-800",
  "access-ended": "border-red-200 bg-red-50 text-red-800",
  deleting: "border-slate-200 bg-slate-100 text-slate-700",
};

function pilotRestorationNotice(memberships, invites) {
  const parts = ["Pilot dates cleared."];
  parts.push(memberships > 0
    ? `Access restored for ${memberships} customer account${memberships === 1 ? "" : "s"}.`
    : "No existing customer accounts were restored.");
  if (invites > 0) parts.push(`${invites} pending invite${invites === 1 ? " was" : "s were"} reopened.`);
  return parts.join(" ");
}

function DateField({ label, value, onChange, onClear, detail, expired = false }) {
  return (
    <div className="grid min-w-0 gap-1.5 text-sm font-semibold text-foreground">
      <span>{label}{expired && <span className="ml-2 font-semibold text-red-800">Expired</span>}</span>
      <div className="flex min-w-0 items-center gap-2">
        <input
          aria-label={label}
          type="datetime-local"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={`h-11 min-w-0 flex-1 rounded-lg border px-3 text-base font-normal outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/15 ${expired ? "border-red-400 bg-red-50 text-red-900" : "border-border bg-background"}`}
        />
        {value && <button type="button" onClick={onClear}
          className="h-11 rounded-lg border border-border bg-background px-3 text-sm font-semibold">Clear</button>}
      </div>
      {detail && <span className="text-xs font-normal text-foreground/60">{detail}</span>}
    </div>
  );
}

function CustomerTableRow({ org, session, onUpdated, onOpenDetails }) {
  const userId = session?.user?.id;
  const [contact, setContact] = useState(() => editableContactFor(userId, org));
  const [dates, setDates] = useState(() => editableDatesFor(userId, org));
  const [saving, setSaving] = useState(false);
  const [confirmEnding, setConfirmEnding] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const contactContext = useRef({ userId, orgId: org.id, baseline: org.contact });
  const datesContext = useRef({ userId, orgId: org.id, baseline: org.lifecycle });

  useEffect(() => { setContact(editableContactFor(userId, org)); }, [userId, org.id, org.contact]);
  useEffect(() => { setDates(editableDatesFor(userId, org)); }, [userId, org.id, org.lifecycle]);
  useEffect(() => {
    const context = contactContext.current;
    if (context.userId !== userId || context.orgId !== org.id || context.baseline !== org.contact) {
      contactContext.current = { userId, orgId: org.id, baseline: org.contact };
      return;
    }
    writeCustomerEditDraft(userId, org.id, "contact", contact, contactFor(org.contact));
  }, [userId, org.id, org.contact, contact]);
  useEffect(() => {
    const context = datesContext.current;
    if (context.userId !== userId || context.orgId !== org.id || context.baseline !== org.lifecycle) {
      datesContext.current = { userId, orgId: org.id, baseline: org.lifecycle };
      return;
    }
    writeCustomerEditDraft(userId, org.id, "dates", dateValues(dates), dateValues(draftFor(org.lifecycle)));
  }, [userId, org.id, org.lifecycle, dates]);

  const originalContact = contactFor(org.contact);
  const originalDates = draftFor(org.lifecycle);
  const contactChanged = contact.name !== originalContact.name || contact.phone !== originalContact.phone;
  const datesChanged = DATE_FIELDS.some((field) => dates[field] !== originalDates[field]);
  const statusKey = org.deletion ? "deleting" : org.lifecycle?.status || "untracked";
  const status = org.deletion ? "Deleting" : STATUS_LABELS[statusKey];

  function updateContact(field, value) {
    setContact((current) => ({ ...current, [field]: value }));
    setError("");
    setSaved(false);
  }

  function updateDate(field, value) {
    setDates((current) => {
      if (!value && (field === "pilotSignedAt" || field === "pilotExpiresAt")) {
        return { ...current, pilotSignedAt: "", pilotExpiresAt: "" };
      }
      if (!value && field === "ongoingStartedAt") {
        return { ...current, ongoingStartedAt: "", ongoingExpiresAt: "" };
      }
      if (field === "pilotSignedAt") {
        return {
          ...current,
          pilotSignedAt: value,
          pilotExpiresAt: !current.pilotExpiresAt || current.pilotExpiresAt === thirtyDaysAfter(current.pilotSignedAt)
            ? thirtyDaysAfter(value) : current.pilotExpiresAt,
        };
      }
      return { ...current, [field]: value };
    });
    setConfirmEnding(false);
    setError("");
    setSaved(false);
  }

  async function saveRow() {
    if (!session?.access_token || (!contactChanged && !datesChanged)) return;
    setSaving(true);
    setError("");
    setSaved(false);
    let savedMessage = "Saved";
    try {
      const headers = {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      };
      if (contactChanged) {
        const response = await fetch("/api/admin/customer-lifecycle", {
          method: "PATCH", headers,
          body: JSON.stringify({
            action: "contact", orgId: org.id,
            contactName: contact.name, contactPhone: contact.phone,
          }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Unable to save contact details.");
        clearCustomerEditDraft(userId, org.id, "contact");
        setContact(contactFor(body.contact));
        onUpdated(org.id, { contact: body.contact });
      }
      if (datesChanged) {
        const response = await fetch("/api/admin/customer-lifecycle", {
          method: "PATCH", headers,
          body: JSON.stringify({
            orgId: org.id,
            pilotSignedAt: isoValue(dates.pilotSignedAt),
            pilotExpiresAt: isoValue(dates.pilotExpiresAt),
            ongoingStartedAt: isoValue(dates.ongoingStartedAt),
            ongoingExpiresAt: isoValue(dates.ongoingExpiresAt),
            internalNotes: org.lifecycle?.internalNotes || "",
            confirmImmediateExpiration: confirmEnding,
          }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 409 && /confirm/i.test(body.error || "")) setConfirmEnding(true);
          throw new Error(body.error || "Unable to save customer dates.");
        }
        clearCustomerEditDraft(userId, org.id, "dates");
        setDates((current) => ({ ...current, ...dateValues(draftFor(body.lifecycle)) }));
        onUpdated(org.id, { lifecycle: body.lifecycle });
        if (body.pilotClearedAfterExpiration) {
          savedMessage = body.restoredMemberships > 0
            ? `Restored ${body.restoredMemberships} account${body.restoredMemberships === 1 ? "" : "s"}`
            : body.restoredInvites > 0
              ? `Reopened ${body.restoredInvites} invite${body.restoredInvites === 1 ? "" : "s"}`
              : "No accounts restored";
        }
      }
      setConfirmEnding(false);
      setSaved(savedMessage);
    } catch (saveError) {
      setError(saveError.message || "Unable to save this row.");
    } finally {
      setSaving(false);
    }
  }

  const inputClass = "h-9 min-w-0 w-full rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-[var(--brand)]";
  return (
    <>
      <tr className="border-t border-border align-middle">
        <th scope="row" className="sticky left-0 z-10 min-w-56 max-w-64 bg-background px-3 py-2 text-left text-sm font-semibold">
          <button type="button" aria-label={`Open details for ${org.name}`}
            onClick={() => {
              writeCustomerEditDraft(userId, org.id, "contact", contact, originalContact);
              writeCustomerEditDraft(userId, org.id, "dates", dateValues(dates), dateValues(originalDates));
              onOpenDetails(org);
            }}
            className="whitespace-normal break-words text-left hover:underline focus-visible:underline">{org.name}</button>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLASSES[statusKey]}`}>{status}</span>
            <button type="button" onClick={saveRow} disabled={saving || Boolean(org.deletion) || (!contactChanged && !datesChanged)}
              className="h-7 whitespace-nowrap rounded-md bg-[var(--brand)] px-2 text-xs font-semibold text-white disabled:opacity-40">
              {saving ? "Saving..." : confirmEnding ? "Confirm end access" : "Save"}
            </button>
            {(contactChanged || datesChanged) && !saving
              ? <span className="text-[11px] text-amber-800">Draft</span>
              : saved && <span role="status" className="text-[11px] text-emerald-700">{saved}</span>}
          </div>
        </th>
        <td className="min-w-72 px-2 py-2">
          <div className="grid gap-1">
            <label className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-1">
              <span className="text-[11px] font-semibold text-foreground/65">Name</span>
              <input aria-label={`${org.name} contact name`} value={contact.name}
                maxLength={120} autoCapitalize="words"
                onChange={(event) => updateContact("name", event.target.value)}
                onBlur={() => setContact((current) => ({ ...current, name: capitalizeContactName(current.name) }))}
                disabled={saving || Boolean(org.deletion)} className={inputClass} />
            </label>
            <label className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-1">
              <span className="text-[11px] font-semibold text-foreground/65">Phone</span>
              <input aria-label={`${org.name} phone number`} type="tel"
                inputMode="tel" value={contact.phone} maxLength={40} placeholder="(555) 555-5555"
                onChange={(event) => updateContact("phone", event.target.value)}
                onBlur={() => setContact((current) => ({ ...current, phone: formatUsPhoneNumber(current.phone) }))}
                disabled={saving || Boolean(org.deletion)} className={inputClass} />
            </label>
          </div>
        </td>
        {[
          ["Pilot", [["pilotSignedAt", "Signed"], ["pilotExpiresAt", "Expires"]]],
          ["Ongoing", [["ongoingStartedAt", "Starts"], ["ongoingExpiresAt", "Ends"]]],
        ].map(([group, fields]) => (
          <td key={group} className="min-w-64 px-2 py-2">
            <div className="grid gap-1">
              {fields.map(([field, label]) => {
                const expired = (field === "pilotExpiresAt" || field === "ongoingExpiresAt") &&
                  isExpiredDate(dates[field]);
                return <div key={field} className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-1">
                  <span className={`text-[11px] font-semibold ${expired ? "text-red-800" : "text-foreground/65"}`}>
                    {expired ? "Expired" : label}
                  </span>
                  <div className="flex min-w-0 items-center gap-1">
                    <input aria-label={`${org.name} ${group.toLowerCase()} ${label.toLowerCase()}`} type="datetime-local" value={dates[field]}
                      onChange={(event) => updateDate(field, event.target.value)}
                      disabled={saving || Boolean(org.deletion)}
                      className={`${inputClass} ${expired ? "border-red-400 bg-red-50 text-red-900" : ""}`} />
                    {dates[field] && <button type="button" onClick={() => updateDate(field, "")}
                      disabled={saving || Boolean(org.deletion)}
                      aria-label={field.startsWith("pilot") ? `Clear ${org.name} pilot dates` :
                        field === "ongoingStartedAt" ? `Clear ${org.name} ongoing dates` : `Clear ${org.name} ongoing end`}
                      title={field.startsWith("pilot") ? "Clear both pilot dates" :
                        field === "ongoingStartedAt" ? "Clear ongoing start and end" : "Clear ongoing end"}
                      className="flex h-9 w-7 shrink-0 items-center justify-center rounded-md border border-border hover:bg-slate-50">
                      <X className="h-3.5 w-3.5" />
                    </button>}
                  </div>
                </div>;
              })}
            </div>
          </td>
        ))}
      </tr>
      {error && <tr><td colSpan={4} role="alert" className="bg-red-50 px-3 py-2 text-sm text-red-800">
        {org.name}: {error}
      </td></tr>}
    </>
  );
}

export default function CustomerLifecycleAdminPage({ hidden = false }) {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [accessState, setAccessState] = useState("signed-out");
  const [organizations, setOrganizations] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [organizationSearch, setOrganizationSearch] = useState("");
  const [customerView, setCustomerView] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches ? "table" : "details");
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);
  const desktopListRef = useRef(null);
  const selectedOptionRef = useRef(null);
  const mobilePickerRef = useRef(null);
  const tableScrollRef = useRef(null);
  const [draft, setDraft] = useState({ ...EMPTY_DRAFT });
  const [contactDraft, setContactDraft] = useState({ ...EMPTY_CONTACT });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingContact, setSavingContact] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [contactNotice, setContactNotice] = useState("");
  const [confirmImmediateExpiration, setConfirmImmediateExpiration] = useState(false);
  const [confirmDeletion, setConfirmDeletion] = useState(false);
  const [deletionName, setDeletionName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deletionNotice, setDeletionNotice] = useState("");

  useEffect(() => {
    document.documentElement.style.setProperty("--brand", "#1C2742");
    if (!hasSupabaseConfig || !supabase) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session || null);
      setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
    });
    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!hidden) document.title = "Customers | SCOUT Admin";
  }, [hidden]);

  const loadCustomers = useCallback(async (activeSession, preferredOrgId = "") => {
    if (!activeSession?.access_token) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/customer-lifecycle", {
        headers: { Authorization: `Bearer ${activeSession.access_token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 403) {
        setAccessState("denied");
        setOrganizations([]);
        return;
      }
      if (!response.ok) throw new Error(body.error || "Unable to load customers.");
      const rows = body.organizations || [];
      setOrganizations(rows);
      const savedContext = readPortalContext(activeSession);
      const nextId = rows.some((row) => row.id === preferredOrgId)
        ? preferredOrgId
        : rows.some((row) => row.id === savedContext.orgId)
          ? savedContext.orgId
          : rows[0]?.id || "";
      setSelectedOrgId(nextId);
      if (nextId && nextId !== savedContext.orgId) {
        writePortalContext(activeSession, { orgId: nextId, propertyId: "all" });
      }
      const selectedRow = rows.find((row) => row.id === nextId);
      setDraft(editableDatesFor(activeSession.user?.id, selectedRow));
      setContactDraft(editableContactFor(activeSession.user?.id, selectedRow));
      setContactNotice("");
      setConfirmImmediateExpiration(false);
      setAccessState("authorized");
    } catch (loadError) {
      setError(loadError.message || "Unable to load customers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const token = session?.access_token;
    if (!token) {
      setAccessState("signed-out");
      setOrganizations([]);
      setSelectedOrgId("");
      setContactDraft({ ...EMPTY_CONTACT });
      return;
    }
    setAccessState("checking");
    loadCustomers(session);
  }, [session, loadCustomers]);

  const selectedOrg = useMemo(
    () => organizations.find((org) => org.id === selectedOrgId) || null,
    [organizations, selectedOrgId]
  );
  const filteredOrganizations = useMemo(() => {
    const query = organizationSearch.trim().toLocaleLowerCase();
    return query ? organizations.filter((org) => org.name.toLocaleLowerCase().includes(query)) : organizations;
  }, [organizations, organizationSearch]);
  const detailContext = useRef(null);

  const detailHasUnsavedEdits = Boolean(selectedOrg && (
    contactDraft.name !== contactFor(selectedOrg.contact).name ||
    contactDraft.phone !== contactFor(selectedOrg.contact).phone ||
    DATE_FIELDS.some((field) => draft[field] !== draftFor(selectedOrg.lifecycle)[field]) ||
    draft.internalNotes !== (selectedOrg.lifecycle?.internalNotes || "")
  ));

  useEffect(() => {
    if (customerView !== "details" || !selectedOrg || !session?.user?.id) return;
    const userId = session.user.id;
    const context = detailContext.current;
    if (context && (context.userId !== userId || context.orgId !== selectedOrg.id ||
      context.contact !== selectedOrg.contact || context.lifecycle !== selectedOrg.lifecycle)) {
      detailContext.current = { userId, orgId: selectedOrg.id,
        contact: selectedOrg.contact, lifecycle: selectedOrg.lifecycle };
      return;
    }
    detailContext.current = { userId, orgId: selectedOrg.id,
      contact: selectedOrg.contact, lifecycle: selectedOrg.lifecycle };
    writeCustomerEditDraft(userId, selectedOrg.id, "contact", contactDraft, contactFor(selectedOrg.contact));
    writeCustomerEditDraft(userId, selectedOrg.id, "dates", dateValues(draft), dateValues(draftFor(selectedOrg.lifecycle)));
    writeCustomerEditDraft(userId, selectedOrg.id, "notes",
      { internalNotes: draft.internalNotes }, { internalNotes: selectedOrg.lifecycle?.internalNotes || "" });
  }, [customerView, selectedOrg, session?.user?.id, contactDraft, draft]);

  useEffect(() => {
    const list = desktopListRef.current;
    const selected = selectedOptionRef.current;
    if (!list || !selected) return;
    const listRect = list.getBoundingClientRect();
    const selectedRect = selected.getBoundingClientRect();
    if (selectedRect.top < listRect.top) list.scrollTop -= listRect.top - selectedRect.top;
    else if (selectedRect.bottom > listRect.bottom) list.scrollTop += selectedRect.bottom - listRect.bottom;
  }, [selectedOrgId, filteredOrganizations]);

  useEffect(() => {
    if (customerView !== "table" || accessState !== "authorized") return undefined;
    const container = tableScrollRef.current;
    if (!container) return undefined;
    let axis = null;
    let lastWheelTime = 0;
    const lockWheelAxis = (event) => {
      const now = performance.now();
      if (now - lastWheelTime > 180) axis = null;
      lastWheelTime = now;
      if (!axis) {
        axis = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) ? "x" : "y";
      }
      event.preventDefault();
      const rawDelta = axis === "x" ? (event.deltaX || (event.shiftKey ? event.deltaY : 0)) : event.deltaY;
      const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
      const delta = rawDelta * factor;
      if (axis === "x") {
        container.scrollLeft += delta;
      } else {
        const before = container.scrollTop;
        container.scrollTop += delta;
        if (container.scrollTop === before) window.scrollBy(0, delta);
      }
    };
    container.addEventListener("wheel", lockWheelAxis, { passive: false });
    return () => container.removeEventListener("wheel", lockWheelAxis);
  }, [customerView, accessState]);

  useEffect(() => {
    if (!mobilePickerOpen) return undefined;
    const closeOutside = (event) => {
      if (!mobilePickerRef.current?.contains(event.target)) setMobilePickerOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setMobilePickerOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobilePickerOpen]);

  useEffect(() => {
    if (!session?.access_token || !organizations.some((org) => org.deletion)) return;
    const timer = setInterval(async () => {
      const deletingOrgs = organizations.filter((org) => org.deletion);
      try {
        const updates = await Promise.all(deletingOrgs.map(async (org) => {
          const response = await fetch(`/api/admin/organization-deletion?orgId=${encodeURIComponent(org.id)}`, {
            headers: { Authorization: `Bearer ${session.access_token}` },
          });
          if (!response.ok) return null;
          return { id: org.id, status: await response.json() };
        }));
        const completed = updates.some((update) => update?.status?.status === "completed");
        if (completed) {
          await loadCustomers(session, selectedOrgId);
          setDeletionNotice("Organization and its data have been deleted.");
        } else {
          setOrganizations((current) => current.map((org) => {
            const update = updates.find((item) => item?.id === org.id);
            return update ? { ...org, deletion: update.status } : org;
          }));
        }
      } catch {
        // The next poll or a manual refresh can still retrieve progress.
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [session, organizations, selectedOrgId, loadCustomers]);

  const ongoingHasStarted = Boolean(draft.ongoingStartedAt && new Date(draft.ongoingStartedAt) <= new Date());
  const effectiveExpiration = ongoingHasStarted
    ? draft.ongoingExpiresAt
    : draft.pilotExpiresAt;
  const endsImmediately = Boolean(
    effectiveExpiration && new Date(effectiveExpiration).getTime() <= Date.now()
  );

  async function handleSignIn(event) {
    event.preventDefault();
    setAuthError("");
    if (!hasSupabaseConfig || !supabase) {
      setAuthError("Supabase is not configured.");
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) setAuthError(signInError.message || "Unable to sign in.");
  }

  async function handleSave(event) {
    event.preventDefault();
    if (!session?.access_token || !selectedOrgId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/customer-lifecycle", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          orgId: selectedOrgId,
          pilotSignedAt: isoValue(draft.pilotSignedAt),
          pilotExpiresAt: isoValue(draft.pilotExpiresAt),
          ongoingStartedAt: isoValue(draft.ongoingStartedAt),
          ongoingExpiresAt: isoValue(draft.ongoingExpiresAt),
          internalNotes: draft.internalNotes,
          confirmImmediateExpiration,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to save dates.");
      const previouslyEnded = Boolean(selectedOrg.lifecycle?.accessEndedAt);
      clearCustomerEditDraft(session.user?.id, selectedOrgId, "dates");
      clearCustomerEditDraft(session.user?.id, selectedOrgId, "notes");
      setOrganizations((current) => current.map((org) =>
        org.id === selectedOrgId ? { ...org, lifecycle: body.lifecycle } : org
      ));
      setDraft(draftFor(body.lifecycle));
      setNotice(body.pilotClearedAfterExpiration
        ? pilotRestorationNotice(body.restoredMemberships, body.restoredInvites)
        : previouslyEnded && body.lifecycle.status !== "access-ended"
          ? "Dates saved. Prior customer access remains revoked; invite the customer again through Portal Access."
          : body.lifecycle.status === "access-ended"
          ? "Dates saved. Customer access has ended."
          : "Customer dates saved.");
      setConfirmImmediateExpiration(false);
    } catch (saveError) {
      setError(saveError.message || "Unable to save dates.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveContact(event) {
    event.preventDefault();
    if (!session?.access_token || !selectedOrgId) return;
    const orgId = selectedOrgId;
    setSavingContact(true);
    setError("");
    setContactNotice("");
    try {
      const response = await fetch("/api/admin/customer-lifecycle", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "contact",
          orgId,
          contactName: contactDraft.name,
          contactPhone: contactDraft.phone,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to save contact details.");
      clearCustomerEditDraft(session.user?.id, orgId, "contact");
      setOrganizations((current) => current.map((org) =>
        org.id === orgId ? { ...org, contact: body.contact } : org
      ));
      setContactDraft(contactFor(body.contact));
      setContactNotice("Contact details saved.");
    } catch (saveError) {
      setError(saveError.message || "Unable to save contact details.");
    } finally {
      setSavingContact(false);
    }
  }

  async function handleDelete(org = selectedOrg) {
    if (!session?.access_token || !org || deleting) return;
    setDeleting(true);
    setError("");
    setDeletionNotice("");
    try {
      const response = await fetch("/api/admin/organization-deletion", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ orgId: org.id, organizationName: org.name, confirmation: "DELETE" }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to delete organization.");
      setOrganizations((current) => current.map((row) =>
        row.id === org.id ? { ...row, deletion: { status: "queued", error: false } } : row
      ));
      setConfirmDeletion(false);
      setDeletionName("");
      setDeletionNotice(`${org.name} is being deleted. Access has been removed; data and photos are being cleaned up.`);
    } catch (deleteError) {
      setError(deleteError.message || "Unable to delete organization.");
    } finally {
      setDeleting(false);
    }
  }

  function persistSelectedDetails() {
    if (customerView !== "details" || !selectedOrg) return;
    const userId = session?.user?.id;
    writeCustomerEditDraft(userId, selectedOrg.id, "contact", contactDraft, contactFor(selectedOrg.contact));
    writeCustomerEditDraft(userId, selectedOrg.id, "dates", dateValues(draft), dateValues(draftFor(selectedOrg.lifecycle)));
    writeCustomerEditDraft(userId, selectedOrg.id, "notes",
      { internalNotes: draft.internalNotes }, { internalNotes: selectedOrg.lifecycle?.internalNotes || "" });
  }

  function selectOrganization(org, fromMobile = false) {
    persistSelectedDetails();
    setSelectedOrgId(org.id);
    writePortalContext(session, { orgId: org.id, propertyId: "all" });
    setDraft(editableDatesFor(session?.user?.id, org));
    setContactDraft(editableContactFor(session?.user?.id, org));
    setContactNotice("");
    setConfirmImmediateExpiration(false);
    setNotice("");
    setError("");
    setConfirmDeletion(false);
    setDeletionName("");
    if (fromMobile) {
      setMobilePickerOpen(false);
      setOrganizationSearch("");
    }
  }

  function organizationOption(org, fromMobile = false) {
    const statusKey = org.deletion ? "deleting" : org.lifecycle?.status || "untracked";
    const status = org.deletion ? "Deleting" : STATUS_LABELS[statusKey];
    return (
      <button key={org.id} ref={!fromMobile && selectedOrgId === org.id ? selectedOptionRef : undefined}
        type="button" disabled={savingContact} aria-pressed={selectedOrgId === org.id}
        onClick={() => selectOrganization(org, fromMobile)}
        className={`flex min-h-10 min-w-0 w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left disabled:opacity-50 ${selectedOrgId === org.id ? "bg-slate-100 text-foreground" : "hover:bg-slate-50"}`}>
        <span className="min-w-0 flex-1 whitespace-normal break-words text-sm font-semibold leading-5">{org.name}</span>
        <span className={`max-w-24 shrink-0 rounded-full border px-1.5 py-0.5 text-center text-[10px] font-semibold leading-3 ${STATUS_CLASSES[statusKey]}`}>{status}</span>
      </button>
    );
  }

  return (
    <div hidden={hidden} style={{ "--brand": "#1C2742", display: hidden ? "none" : undefined }} className="min-h-screen bg-slate-50 text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-3 sm:flex-wrap sm:gap-3 sm:py-4 lg:flex-nowrap md:px-6">
          <a href="/" className="inline-flex items-center">
            <img src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" className="h-7 w-auto object-contain max-[350px]:h-6 sm:h-10 md:h-11" />
          </a>
          <div className="flex shrink-0 items-center gap-2">
            <PortalNavigation active="admin" />
            {session && <AccountMenu onSignOut={() => supabase?.auth.signOut()} canOpenAdmin={accessState === "authorized"} adminActive />}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6 md:py-8">
        {accessState === "authorized" && <AdminSectionNavigation active="customers" canManageDraftLocks />}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-[var(--brand)]">Private admin</div>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">Customers</h1>
            <p className="mt-2 max-w-2xl text-sm text-foreground/65">
              Track pilot and ongoing dates, or remove an organization and all its data. Only your two admin logins can make these changes.
            </p>
          </div>
          {accessState === "authorized" && (
            <button type="button" onClick={() => { persistSelectedDetails(); loadCustomers(session, selectedOrgId); }} disabled={loading}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-4 text-sm font-semibold disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          )}
        </div>

        {authLoading && <p className="rounded-lg border border-border bg-background p-5">Checking session...</p>}
        {!authLoading && !session && (
          <form onSubmit={handleSignIn} className="max-w-md rounded-lg border border-border bg-background p-5 shadow-sm">
            <h2 className="font-semibold">Sign in</h2>
            <label className="mt-4 grid gap-1.5 text-sm font-medium">Email
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email"
                className="h-11 rounded-lg border border-border bg-background px-3 text-base" required />
            </label>
            <label className="mt-3 grid gap-1.5 text-sm font-medium">Password
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password"
                className="h-11 rounded-lg border border-border bg-background px-3 text-base" required />
            </label>
            {authError && <p className="mt-3 text-sm text-red-700">{authError}</p>}
            <button type="submit" className="mt-4 h-11 w-full rounded-lg bg-[var(--brand)] px-4 text-sm font-semibold text-white">Sign in</button>
          </form>
        )}
        {accessState === "checking" && <p className="rounded-lg border border-border bg-background p-5">Checking access...</p>}
        {accessState === "denied" && <p className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-800">This customer page is limited to the two Scout owner logins.</p>}
        {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {deletionNotice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{deletionNotice}</p>}

        {accessState === "authorized" && (
          <div className="mb-4 inline-flex rounded-lg border border-border bg-background p-1" aria-label="Customer view">
            {[
              ["table", "Table"],
              ["details", "Details"],
            ].map(([view, label]) => (
              <button key={view} type="button" aria-pressed={customerView === view}
                onClick={() => {
                  if (view === "table") persistSelectedDetails();
                  if (view === "details" && selectedOrg) selectOrganization(selectedOrg);
                  setCustomerView(view);
                }}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${customerView === view ? "bg-[var(--brand)] text-white" : "text-foreground/70 hover:bg-slate-50"}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        {accessState === "authorized" && customerView === "table" && (
          <section className="overflow-hidden rounded-lg border border-border bg-background shadow-sm" aria-label="Customer table">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
              <div>
                <h2 className="text-base font-semibold">Organizations</h2>
                <p className="text-xs text-foreground/60">Unsaved rows stay in this tab. Select an organization name for notes or deletion.</p>
              </div>
              <div className="flex items-center gap-2">
                <input type="search" value={organizationSearch} aria-label="Search customer table"
                  onChange={(event) => setOrganizationSearch(event.target.value)} placeholder="Search organizations"
                  className="h-10 w-52 max-w-[55vw] rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-[var(--brand)]" />
                <span className="text-xs text-foreground/55">{filteredOrganizations.length}/{organizations.length}</span>
              </div>
            </div>
            <div ref={tableScrollRef} className="max-h-[72vh] overflow-auto overscroll-contain">
              <table className="min-w-[1040px] w-full border-collapse text-left">
                <thead className="sticky top-0 z-20 bg-slate-50 text-xs font-semibold text-foreground/65">
                  <tr>
                    {["Organization", "Contact", "Pilot", "Ongoing"]
                      .map((label, index) => <th key={label} scope="col"
                        className={`border-b border-border px-3 py-2 ${index === 0 ? "sticky left-0 z-30 bg-slate-50" : ""}`}>{label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {filteredOrganizations.map((org) => <CustomerTableRow key={org.id} org={org} session={session}
                    onUpdated={(orgId, patch) => {
                      setOrganizations((current) => current.map((row) => row.id === orgId ? { ...row, ...patch } : row));
                      if (orgId === selectedOrgId) {
                        if (patch.contact) setContactDraft(contactFor(patch.contact));
                        if (patch.lifecycle) setDraft(draftFor(patch.lifecycle));
                      }
                    }}
                    onOpenDetails={(row) => { selectOrganization(row); setCustomerView("details"); }} />)}
                </tbody>
              </table>
              {!organizations.length && <p className="p-4 text-sm text-foreground/60">No organizations yet.</p>}
              {organizations.length > 0 && !filteredOrganizations.length &&
                <p className="p-4 text-sm text-foreground/60">No matching organizations.</p>}
            </div>
          </section>
        )}

        {accessState === "authorized" && customerView === "details" && (
          <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
            <div ref={mobilePickerRef} className="relative lg:hidden">
              <button type="button" aria-expanded={mobilePickerOpen} aria-controls="customer-organization-picker"
                onClick={() => { setMobilePickerOpen((open) => !open); setOrganizationSearch(""); }}
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-2 text-left shadow-sm">
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-foreground/60">Organization</span>
                  <span className="block whitespace-normal break-words text-sm font-semibold">{selectedOrg?.name || "Choose organization"}</span>
                </span>
                <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${mobilePickerOpen ? "rotate-180" : ""}`} />
              </button>
              {mobilePickerOpen && <div id="customer-organization-picker"
                className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-30 overflow-hidden rounded-lg border border-border bg-background p-3 shadow-lg">
                <label className="block text-xs font-semibold text-foreground/60" htmlFor="customer-org-mobile-search">Find organization</label>
                <input id="customer-org-mobile-search" type="search" autoFocus value={organizationSearch}
                  onChange={(event) => setOrganizationSearch(event.target.value)} placeholder="Search by name"
                  className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:border-[var(--brand)]" />
                <div className="mt-2 max-h-[min(55vh,22rem)] overflow-y-auto overscroll-contain" aria-label="Organizations">
                  {filteredOrganizations.map((org) => organizationOption(org, true))}
                  {!filteredOrganizations.length && <p className="px-2 py-3 text-sm text-foreground/60">No matching organizations.</p>}
                </div>
              </div>}
            </div>

            <aside className="hidden self-start rounded-lg border border-border bg-background p-3 shadow-sm lg:block">
              <div className="flex items-baseline justify-between gap-2 px-2 pb-2">
                <div className="text-sm font-semibold text-foreground/65">Organizations</div>
                <span className="text-xs text-foreground/50">{filteredOrganizations.length}/{organizations.length}</span>
              </div>
              <input type="search" value={organizationSearch} aria-label="Search organizations"
                onChange={(event) => setOrganizationSearch(event.target.value)} placeholder="Search by name"
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-[var(--brand)]" />
              <div ref={desktopListRef} className="mt-2 max-h-[min(68vh,42rem)] overflow-y-auto overscroll-contain pr-1" aria-label="Organizations">
                {filteredOrganizations.map((org) => organizationOption(org))}
                {!organizations.length && <p className="px-2 py-3 text-sm text-foreground/60">No organizations yet.</p>}
                {organizations.length > 0 && !filteredOrganizations.length &&
                  <p className="px-2 py-3 text-sm text-foreground/60">No matching organizations.</p>}
              </div>
            </aside>

            {selectedOrg?.deletion && (
              <div className="min-w-0 rounded-lg border border-border bg-background p-5 shadow-sm sm:p-6">
                <h2 className="text-xl font-semibold">{selectedOrg.name}</h2>
                <p className="mt-3 text-sm text-foreground/70">Organization access has been removed. Its records and photos are being deleted. This page checks progress automatically.</p>
                {selectedOrg.deletion.error && (
                  <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    <p>Cleanup paused. Retry to continue deleting this organization.</p>
                    <button type="button" onClick={() => handleDelete(selectedOrg)} disabled={deleting}
                      className="mt-3 h-10 rounded-lg bg-[var(--brand)] px-4 font-semibold text-white disabled:opacity-50">
                      {deleting ? "Retrying..." : "Retry deletion"}
                    </button>
                  </div>
                )}
              </div>
            )}
            {selectedOrg && !selectedOrg.deletion && (
              <div className="min-w-0 rounded-lg border border-border bg-background p-4 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div className="min-w-0">
                    <h2 className="break-words text-xl font-semibold">{selectedOrg.name}</h2>
                    <p className={`mt-2 inline-block rounded-full border px-2.5 py-1 text-xs font-semibold ${STATUS_CLASSES[selectedOrg.lifecycle?.status || "untracked"]}`}>
                      {STATUS_LABELS[selectedOrg.lifecycle?.status || "untracked"]}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-foreground/70">
                    <ShieldCheck className="h-3.5 w-3.5" /> Private
                  </span>
                </div>
                {detailHasUnsavedEdits && <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  Unsaved edits are kept in this browser tab. Use the Save buttons to apply them to the customer.
                </p>}

                <form onSubmit={handleSaveContact} className="mt-5">
                  <h3 className="text-base font-semibold">Organization contact</h3>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Contact name
                      <input type="text" value={contactDraft.name} maxLength={120} autoComplete="off" autoCapitalize="words"
                        onChange={(event) => setContactDraft((current) => ({ ...current, name: event.target.value }))}
                        onBlur={() => setContactDraft((current) => ({ ...current, name: capitalizeContactName(current.name) }))}
                        className="h-11 min-w-0 w-full rounded-lg border border-border bg-background px-3 text-base font-normal" />
                    </label>
                    <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Phone number
                      <input type="tel" inputMode="tel" value={contactDraft.phone} maxLength={40} autoComplete="off"
                        placeholder="(555) 555-5555"
                        onChange={(event) => setContactDraft((current) => ({ ...current, phone: event.target.value }))}
                        onBlur={() => setContactDraft((current) => ({ ...current, phone: formatUsPhoneNumber(current.phone) }))}
                        className="h-11 min-w-0 w-full rounded-lg border border-border bg-background px-3 text-base font-normal" />
                    </label>
                  </div>
                  {contactNotice && <p role="status" className="mt-3 text-sm font-medium text-emerald-800">{contactNotice}</p>}
                  <button type="submit" disabled={savingContact}
                    className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-border bg-slate-50 px-5 text-sm font-semibold text-foreground disabled:opacity-50 sm:w-auto">
                    <Check className="h-4 w-4" /> {savingContact ? "Saving..." : "Save contact"}
                  </button>
                </form>

                <form onSubmit={handleSave} className="mt-7 border-t border-border pt-5">

                <section>
                  <div className="flex items-center gap-2 text-base font-semibold"><Clock className="h-4 w-4" /> Pilot</div>
                  <p className="mt-1 text-sm text-foreground/60">The expiration defaults to 30 days after signing. Change it here to record a written extension.</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <DateField label="Pilot signed" value={draft.pilotSignedAt}
                      onChange={(value) => setDraft((current) => value ? ({
                        ...current,
                        pilotSignedAt: value,
                        pilotExpiresAt: !current.pilotExpiresAt || current.pilotExpiresAt === thirtyDaysAfter(current.pilotSignedAt)
                          ? thirtyDaysAfter(value) : current.pilotExpiresAt,
                      }) : ({ ...current, pilotSignedAt: "", pilotExpiresAt: "" }))}
                      onClear={() => setDraft((current) => ({ ...current, pilotSignedAt: "", pilotExpiresAt: "" }))} />
                    <DateField label="Pilot expires" value={draft.pilotExpiresAt} expired={isExpiredDate(draft.pilotExpiresAt)}
                      onChange={(value) => setDraft((current) => value
                        ? { ...current, pilotExpiresAt: value }
                        : { ...current, pilotSignedAt: "", pilotExpiresAt: "" })}
                      onClear={() => setDraft((current) => ({ ...current, pilotSignedAt: "", pilotExpiresAt: "" }))} />
                  </div>
                </section>

                <section className="mt-7 border-t border-border pt-5">
                  <h3 className="text-base font-semibold">Ongoing agreement</h3>
                  <p className="mt-1 text-sm text-foreground/60">After the customer accepts paid access, set its start date. Leave the end blank while the subscription renews monthly. If they cancel, set the end to the close of their current paid period. Paid access must start by the pilot cutoff; extend the pilot first if needed.</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <DateField label="Ongoing starts" value={draft.ongoingStartedAt}
                      onChange={(value) => setDraft((current) => value
                        ? { ...current, ongoingStartedAt: value }
                        : { ...current, ongoingStartedAt: "", ongoingExpiresAt: "" })}
                      onClear={() => setDraft((current) => ({ ...current, ongoingStartedAt: "", ongoingExpiresAt: "" }))} />
                    <DateField label="Ongoing ends (optional)" value={draft.ongoingExpiresAt} expired={isExpiredDate(draft.ongoingExpiresAt)}
                      onChange={(value) => setDraft((current) => ({ ...current, ongoingExpiresAt: value }))}
                      onClear={() => setDraft((current) => ({ ...current, ongoingExpiresAt: "" }))} />
                  </div>
                </section>

                <label className="mt-7 grid gap-1.5 border-t border-border pt-5 text-sm font-semibold">Private notes
                  <textarea value={draft.internalNotes} maxLength={2000} rows={3}
                    onChange={(event) => setDraft((current) => ({ ...current, internalNotes: event.target.value }))}
                    placeholder="Optional: extension, agreement, or follow-up details"
                    className="min-h-24 rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal" />
                </label>

                <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-foreground/70">
                  <p><strong>Current cutoff:</strong> {effectiveExpiration ? dateLabel(isoValue(effectiveExpiration)) : ongoingHasStarted ? "No end date set" : "Not set"}</p>
                  <p className="mt-1">The daily expiration job removes customer organization access after this time. It does not delete the shared login or records; the existing 90-day organization retention process applies after access ends.</p>
                  {selectedOrg.lifecycle?.status === "access-ended" && (
                    <p className="mt-2 font-semibold text-amber-800">
                      Customer access ended {dateLabel(selectedOrg.lifecycle.accessEndedAt)}. {(!selectedOrg.lifecycle.ongoingStartedAt ||
                        new Date(selectedOrg.lifecycle.ongoingStartedAt) > new Date(selectedOrg.lifecycle.accessEndedAt))
                        ? "Clearing both Pilot dates restores memberships removed by that pilot expiration."
                        : "Changing dates does not restore the memberships removed by this ongoing expiration."}
                    </p>
                  )}
                </div>

                {endsImmediately && (
                  <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                    <input type="checkbox" checked={confirmImmediateExpiration}
                      onChange={(event) => setConfirmImmediateExpiration(event.target.checked)} className="mt-1 h-4 w-4" />
                    I understand this saved expiration has passed and customer access will be ended now.
                  </label>
                )}
                {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
                <button type="submit" disabled={saving || (endsImmediately && !confirmImmediateExpiration)}
                  className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--brand)] px-5 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto">
                  <Check className="h-4 w-4" /> {saving ? "Saving..." : "Save customer dates"}
                </button>
                </form>
                <section className="mt-8 border-t border-border pt-6">
                  <h3 className="text-base font-semibold text-red-800">Remove organization</h3>
                  <p className="mt-1 text-sm text-foreground/65">Permanently delete this organization, its properties, reports, photos, and other organization data. Members lose access immediately. Shared user logins remain available for other organizations.</p>
                  {!confirmDeletion ? (
                    <button type="button" onClick={() => { setConfirmDeletion(true); setDeletionName(""); }}
                      className="mt-4 inline-flex h-11 items-center gap-2 rounded-lg border border-red-300 px-4 text-sm font-semibold text-red-800 hover:bg-red-50">
                      <Trash2 className="h-4 w-4" /> Delete organization
                    </button>
                  ) : (
                    <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4">
                      <p className="text-sm font-semibold text-red-900">To permanently delete {selectedOrg.name}, type its exact name:</p>
                      <input type="text" value={deletionName} onChange={(event) => setDeletionName(event.target.value)}
                        aria-label="Organization name to delete" className="mt-3 h-11 w-full rounded-lg border border-red-300 bg-white px-3 text-base" />
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => handleDelete()} disabled={deleting || deletionName !== selectedOrg.name}
                          className="h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
                          {deleting ? "Starting deletion..." : "Permanently delete organization"}
                        </button>
                        <button type="button" onClick={() => { setConfirmDeletion(false); setDeletionName(""); }}
                          className="h-11 rounded-lg border border-border bg-white px-4 text-sm font-semibold">Cancel</button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
