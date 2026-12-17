import { useEffect, useId, useState } from "react";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { supabase } from "./lib/supabaseClient";
import { readPortalContext, selectPortalOrganizationId, writePortalContext } from "./lib/portalContext";
import PortalNavigation from "./components/PortalNavigation";
import { FlagReason, PhotoStatusBadge, PhotoViewer } from "./components/PhotoViewer";
import NotesReport from "./components/NotesReport";
import AccountMenu from "./components/AccountMenu";

const button = "inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-[#1c2742] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b3b60] disabled:opacity-50";
const field = "block w-full rounded-lg border bg-white p-2 text-sm font-normal text-slate-900";
const date = (value) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";

async function request(url, token, options = {}) {
  const response = await fetch(url, { ...options, headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json",
  } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to load notes.");
  return data;
}

const statusFilters = [
  ["regular", "Regular"], ["active", "Flagged"],
  ["pending_review", "Pending"], ["resolved", "Resolved"],
];
const badges = { active: "flagged", pending_review: "pending", resolved: "resolved" };

function photoTitle(row) {
  return [row.building, row.elevation, row.detailType,
    row.angleIndex && `Angle ${row.angleIndex}`].filter(Boolean).join(" · ") || "Photo";
}

function NoteRow({ row, url, session, onSaved, onPreview }) {
  const [editing, setEditing] = useState(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const title = photoTitle(row);
  const status = badges[row.status];
  function start(note) {
    setEditing(note);
    setText(note.note || "");
    setError("");
  }
  async function save(event) {
    event.preventDefault();
    if (!text.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const target = editing.id ? editing : row;
      await request(target.kind === "Guided" ? url : "/api/punch-list", session.access_token, {
        method: editing.id ? "PATCH" : "POST",
        body: JSON.stringify({
          shotId: target.shotId, observationId: target.observationId, packageId: target.packageId,
          noteId: editing.id, previous: editing.note, note: text.trim(),
        }),
      });
      setEditing(null);
      onSaved();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  const editor = editing && (
    <form onSubmit={save} className="space-y-2">
      <label className="block text-sm font-medium">{editing.id ? "Edit note" : "New note"}
        <textarea autoFocus required className={field + " mt-2"} rows={3} maxLength={1000}
          disabled={saving} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-slate-500">{text.length}/1,000</span>
        <button className={button} type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button>
        <button className={primary} disabled={saving || !text.trim()}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
  return (
    <article className="grid min-w-0 gap-4 rounded-xl border bg-white p-4 shadow-sm sm:grid-cols-[minmax(13rem,30%)_minmax(0,1fr)] sm:gap-6">
      <div className="min-w-0 self-start sm:sticky sm:top-24">
        <button type="button" disabled={!row.photo} onClick={onPreview}
          className="relative block aspect-[4/3] w-full cursor-zoom-in overflow-hidden rounded-lg bg-slate-950 disabled:cursor-default"
          aria-label={`Open ${title} photo${status ? ", " + status : ""}`}>
          {row.photo ? <img className="h-full w-full object-contain" src={row.photo} loading="lazy" alt={title} /> :
            <span className="text-sm text-white">Photo unavailable</span>}
          <PhotoStatusBadge status={status} />
        </button>
        <h2 className="mt-3 break-words text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-xs text-slate-500">{date(row.capturedAt)}</p>
      </div>
      <div className="min-w-0">
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-3 border-b pb-3">
          {status && row.flagReason && <div className="mr-auto min-w-0 flex-[1_1_13rem] text-left">
            <FlagReason status={status} reason={row.flagReason} />
          </div>}
          <div className="flex shrink-0 items-center gap-3">
            {row.notes.length > 0 && <h3 className="text-base font-bold text-blue-700">
              {row.notes.length === 1 ? "1 note" : `${row.notes.length} notes`}
            </h3>}
            {row.canAddNote && !editing && <button className={button} onClick={() => start({})}>
              <Plus className="h-4 w-4" />Add note
            </button>}
          </div>
        </div>
        {editing && !editing.id && <div className="pt-3">{editor}</div>}
        {!editing && row.notes.length === 0 && <p className="pt-4 text-sm text-slate-500">No notes yet</p>}
        {row.notes.map((note) => (
          <div className="border-b py-3 last:border-0 last:pb-0" key={note.kind + ":" + note.id}>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-xs text-slate-500">
              <span className="min-w-0 break-words">
                <span className="font-medium text-slate-700">{note.actorEmail || "Author unavailable"}</span>
                {" · "}{note.fromValue === "scout_capture" ? "App note" : "Portal note"} · {date(note.createdAt)}
              </span>
              {note.canEdit && !editing && <button className="inline-flex items-center gap-1 py-1 font-medium text-blue-700" onClick={() => start(note)}>
                <Pencil className="h-3 w-3" /> Edit
              </button>}
            </div>
            {editing?.id === note.id && editing?.kind === note.kind ? editor :
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{note.note}</p>}
          </div>
        ))}
      </div>
    </article>
  );
}

function PhotoRows({ rows, session, url, reload }) {
  const [viewerId, setViewerId] = useState(null);
  const photos = rows.filter((row) => row.photo).map((row) => ({
    id: row.id, displayName: photoTitle(row), capturedAt: row.capturedAt, previewUrl: row.photo,
    badge: badges[row.status], flagReason: row.flagReason,
  }));
  const index = photos.findIndex((photo) => photo.id === viewerId);
  return (
    <div className="grid gap-5">
      {rows.map((row) => <NoteRow key={row.id} row={row} session={session} url={url}
        onSaved={reload} onPreview={() => setViewerId(row.id)} />)}
      {index >= 0 && <PhotoViewer photos={photos} index={index}
        onIndexChange={(next) => setViewerId(photos[next].id)} onClose={() => setViewerId(null)} />}
    </div>
  );
}

function DetailFilter({ label, all, options = [], value, onChange, children }) {
  const id = useId();
  return (
    <div className={children
      ? "col-span-2 grid min-w-0 grid-cols-[subgrid] items-center"
      : "min-w-0 max-sm:col-span-2"}>
      <label htmlFor={id} className="col-span-full block text-sm font-medium">{label}</label>
      <select id={id} className={field} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {children}
    </div>
  );
}

function PropertyNotes({ session, property, orgName }) {
  const [elevation, setElevation] = useState("");
  const [detail, setDetail] = useState("");
  const [statuses, setStatuses] = useState([]);
  function toggleStatus(value) {
    setOffset(0);
    setStatuses((current) => {
      if (current.includes(value)) return current.filter((item) => item !== value);
      const next = [...current, value];
      return next.length === statusFilters.length ? [] : next;
    });
  }
  const [annotated, setAnnotated] = useState(false);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const url = "/api/punch-list?" + new URLSearchParams({
    mode: "notes", orgId: property.orgId, propertyId: property.id,
    elevation, detail, status: statuses.join(","), offset, annotated: annotated ? "1" : "0",
  });
  const page = result?.url === url ? result.page : null;
  const error = result?.url === url ? result.error : null;
  useEffect(() => {
    const controller = new AbortController();
    request(url, session.access_token, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ url, page: data }); })
      .catch((err) => { if (!controller.signal.aborted) setResult({ url, error: err.message }); });
    return () => controller.abort();
  }, [session.access_token, url, refresh]);
  const reload = () => setRefresh((n) => n + 1);
  return <>
    <div className="my-5 flex flex-wrap items-center gap-3">
      <div role="group" aria-label="Photo filters" className="flex flex-wrap items-center gap-2">
        <button className={statuses.length ? button : primary} aria-pressed={!statuses.length}
          onClick={() => { setStatuses([]); setOffset(0); }}>All photos</button>
        {statusFilters.map(([value, label]) => (
          <button key={value} className={statuses.includes(value) ? primary : button}
            aria-pressed={statuses.includes(value)} onClick={() => toggleStatus(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button className={button} onClick={reload}><RefreshCw className="h-4 w-4" />Refresh</button>
        <NotesReport property={property} token={session.access_token} url={url} disabled={!page?.total}
          filters={[orgName, statuses.length ? statusFilters.filter(([value]) => statuses.includes(value)).map(([, label]) => label).join(", ") : "All photos",
            page?.options?.elevations.find((v) => v.value === elevation)?.label,
            page?.options?.details.find((v) => v.value === detail)?.label, annotated && "With notes only"]} />
      </div>
    </div>
    <div className="mb-5 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 sm:grid-cols-[repeat(2,minmax(0,23.625rem))_max-content]">
      <DetailFilter label="Elevation" all="All elevations" options={result?.page?.options?.elevations}
        value={elevation} onChange={(value) => { setElevation(value); setOffset(0); }} />
      <DetailFilter label="Shot detail" all="All details" options={result?.page?.options?.details}
        value={detail} onChange={(value) => { setDetail(value); setOffset(0); }}>
        <label className="flex cursor-pointer items-center gap-2 self-stretch whitespace-nowrap text-sm">
          <input type="checkbox" checked={annotated}
            onChange={(e) => { setAnnotated(e.target.checked); setOffset(0); }} />
          With notes only
        </label>
      </DetailFilter>
    </div>
    {error ? <p role="alert" className="text-red-700">{error}</p> : !page ? <p role="status">Loading photos and notes…</p> :
      <>
        {!page.rows.length && <p>No matching photos for this property.</p>}
        <PhotoRows rows={page.rows} session={session} url={url} reload={reload} />
        {(page.total > 24 || offset > 0) && <div className="mt-6 flex items-center justify-center gap-3 text-sm">
          <button className={button} disabled={!offset} onClick={() => setOffset(offset - 24)}>Previous</button>
          {offset + 1}–{offset + page.rows.length} of {page.total}
          <button className={button} disabled={offset + 24 >= page.total} onClick={() => setOffset(offset + 24)}>Next</button>
        </div>}
      </>}
  </>;
}

function NotesWorkspace({ session }) {
  const [filters, setFilters] = useState(null);
  const [orgId, setOrgId] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    request("/api/punch-list?mode=filters", session.access_token).then(({ properties, orgs }) => {
      if (!current) return;
      const saved = readPortalContext(session);
      const savedProperty = properties.find((p) => p.id === saved.propertyId);
      const initialOrg = selectPortalOrganizationId(orgs, saved.orgId, savedProperty?.orgId);
      const available = properties.filter((p) => p.orgId === initialOrg);
      setFilters({ properties, orgs });
      setOrgId(initialOrg);
      setSelected(available.find((p) => p.id === saved.propertyId)?.id || available[0]?.id || "");
    }).catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [session]);
  if (error) return <p role="alert">{error}</p>;
  if (!filters) return <p role="status">Loading properties…</p>;
  if (!filters.orgs.length) return <p>No organizations available.</p>;
  const properties = filters.properties.filter((p) => p.orgId === orgId);
  const property = properties.find((p) => p.id === selected);
  function selectScope(nextOrg, nextProperty) {
    setOrgId(nextOrg);
    setSelected(nextProperty);
    writePortalContext(session, { orgId: nextOrg, propertyId: nextProperty });
  }
  return <>
    <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm font-medium">Organization
        <select value={orgId} className={field} onChange={(event) => {
          const nextOrg = event.target.value;
          const first = filters.properties.find((p) => p.orgId === nextOrg);
          selectScope(nextOrg, first?.id || "");
        }}>
          {filters.orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 text-sm font-medium">Property
        <select value={selected} className={field} disabled={!properties.length}
          onChange={(event) => selectScope(orgId, event.target.value)}>
          {!properties.length && <option value="">No properties available</option>}
          {properties.map((p) => <option key={p.id} value={p.id}>
            {[p.name || p.addressLine1, p.city].filter(Boolean).join(" · ")}
          </option>)}
        </select>
      </label>
    </div>
    {property && <PropertyNotes key={orgId + ":" + selected} session={session} property={property}
      orgName={filters.orgs.find((org) => org.id === orgId)?.name} />}
  </>;
}

export default function NotesPage() {
  const [session, setSession] = useState(supabase ? undefined : null);
  const [adminId, setAdminId] = useState(null);
  useEffect(() => {
    document.title = "Notes | SCOUT";
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let current = true;
    if (session) request("/api/admin/me", session.access_token)
      .then((data) => { if (current) setAdminId(data.isAdmin ? session.user.id : null); }).catch(() => {});
    return () => { current = false; };
  }, [session]);
  return <div className="min-h-screen bg-slate-50 text-[#1c2742]">
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
        <a href="/"><img className="h-7 sm:h-10" src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" /></a>
        <div className="flex items-center gap-2">
          <PortalNavigation active="notes" />
          {session && <AccountMenu canOpenAdmin={adminId === session.user.id} onSignOut={() => supabase.auth.signOut()} />}
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-5 text-3xl font-semibold tracking-tight">Notes</h1>
      {session === undefined ? "Loading…" : session ? <NotesWorkspace key={session.user.id} session={session} /> :
        <a className={button} href="/reports">Sign in to view notes</a>}
    </main>
  </div>;
}
