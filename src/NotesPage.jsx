import { useEffect, useState } from "react";
import { Pencil, RefreshCw } from "lucide-react";
import { supabase } from "./lib/supabaseClient";
import { readPortalContext, writePortalContext } from "./lib/portalContext";
import PortalNavigation from "./components/PortalNavigation";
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

function NoteCard({ row, url, session, onSaved }) {
  const [editing, setEditing] = useState(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const title = [row.building, row.elevation, row.detailType,
    row.angleIndex && `Angle ${row.angleIndex}`].filter(Boolean).join(" · ") || "Photo";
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
      await request(row.kind === "Guided" ? url : "/api/punch-list", session.access_token, {
        method: editing.id ? "PATCH" : "POST",
        body: JSON.stringify({
          shotId: row.shotId, observationId: row.observationId, packageId: row.packageId,
          noteId: editing.id, previous: editing.note, note: text.trim(),
        }),
      });
      setEditing(null);
      onSaved();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }
  return (
    <article className="overflow-hidden rounded-xl border bg-white shadow-sm">
      {row.photo ? <a href={row.photo} target="_blank" rel="noreferrer" aria-label={`Open ${title} photo`}>
        <img className="h-56 w-full bg-slate-950 object-contain" src={row.photo} loading="lazy" alt={title} />
      </a> : <div className="grid h-32 place-items-center bg-slate-100 text-sm text-slate-600">Photo unavailable</div>}
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={row.kind === "Guided" ? "text-sm font-semibold text-teal-700" : "text-sm font-semibold text-orange-700"}>{row.kind}</span>
          <span className="text-xs text-slate-500">{date(row.capturedAt)}</span>
        </div>
        <h2 className="break-words font-semibold">{title}</h2>
        {row.title && <p className="break-words text-sm text-slate-600">{row.title}</p>}
        {row.notes.map((note) => (
          <div className="border-t pt-3" key={note.id}>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-500">
              <span>{note.createdBy === session.user.id ? "You" : note.fromValue === "scout_capture" ? "App note" : note.actorEmail || "Portal note"} · {date(note.createdAt)}</span>
              {note.canEdit && !editing && <button className="inline-flex items-center gap-1 py-1 font-medium text-blue-700" onClick={() => start(note)}><Pencil className="h-3 w-3" /> Edit</button>}
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">{note.note}</p>
          </div>
        ))}
        {!row.notes.length && !editing && <p className="text-sm text-slate-500">No notes yet</p>}
        {editing ? <form onSubmit={save} className="space-y-2">
          <label className="block text-sm font-medium">{editing.id ? "Edit note" : "New note"}
            <textarea autoFocus required className={field} rows={3} maxLength={1000} disabled={saving} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-slate-500">{text.length}/1,000</span>
            <button className={button} type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button>
            <button className={primary} disabled={saving || !text.trim()}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </form> : row.canAddNote && <button className={button} onClick={() => start({})}>Add note</button>}
      </div>
    </article>
  );
}

function PropertyNotes({ session, property }) {
  const [kind, setKind] = useState("");
  const [annotated, setAnnotated] = useState(false);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const url = "/api/punch-list?" + new URLSearchParams({
    mode: "notes", orgId: property.orgId, propertyId: property.id,
    kind, offset, annotated: annotated ? "1" : "0",
  });
  const key = url + ":" + refresh;
  const page = result?.key === key ? result.page : null;
  const error = result?.key === key ? result.error : null;
  useEffect(() => {
    const controller = new AbortController();
    request(url, session.access_token, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ key, page: data }); })
      .catch((err) => { if (!controller.signal.aborted) setResult({ key, error: err.message }); });
    return () => controller.abort();
  }, [session.access_token, url, key]);
  const reload = () => setRefresh((n) => n + 1);
  return <>
    <div className="my-5 flex flex-wrap items-center gap-3">
      {["", "Guided", "Active Issue"].map((value) => <button key={value} className={kind === value ? primary : button}
        aria-pressed={kind === value} onClick={() => { setKind(value); setOffset(0); }}>
        {value === "Active Issue" ? "Active Issues" : value || "All photos"}
      </button>)}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={annotated}
        onChange={(e) => { setAnnotated(e.target.checked); setOffset(0); }} /> With notes only</label>
      <button className={button + " ml-auto"} onClick={reload}><RefreshCw className="h-4 w-4" />Refresh</button>
    </div>
    {error ? <p role="alert" className="text-red-700">{error}</p> : !page ? <p role="status">Loading photos and notes…</p> :
      <>
        {!page.rows.length && <p>No matching photos for this property.</p>}
        <div className="grid items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
          {page.rows.map((row) => <NoteCard key={row.id} row={row} session={session} url={url} onSaved={reload} />)}
        </div>
        {(page.total > 24 || offset > 0) && <div className="mt-6 flex items-center justify-center gap-3 text-sm">
          <button className={button} disabled={!offset} onClick={() => setOffset(offset - 24)}>Previous</button>
          {offset + 1}–{offset + page.rows.length} of {page.total}
          <button className={button} disabled={offset + 24 >= page.total} onClick={() => setOffset(offset + 24)}>Next</button>
        </div>}
      </>}
  </>;
}

function NotesWorkspace({ session }) {
  const [properties, setProperties] = useState(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    request("/api/punch-list?mode=filters", session.access_token).then(({ properties, orgs }) => {
      if (!current) return;
      const saved = readPortalContext(session);
      const orgNames = new Map(orgs.map((org) => [org.id, org.name]));
      setProperties(properties.map((p) => ({ ...p, org: orgNames.get(p.orgId) })));
      setSelected((properties.find((p) => p.id === saved.propertyId) ||
        properties.find((p) => p.orgId === saved.orgId) || properties[0])?.id || "");
    }).catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [session]);
  if (error) return <p role="alert">{error}</p>;
  if (!properties) return <p role="status">Loading properties…</p>;
  const property = properties.find((p) => p.id === selected);
  if (!property) return <p>No properties available.</p>;
  return <>
    <label className="block max-w-xl text-sm font-medium">Property
      <select value={selected} className={field} onChange={(e) => {
        const next = properties.find((p) => p.id === e.target.value);
        setSelected(next.id);
        writePortalContext(session, { orgId: next.orgId, propertyId: next.id });
      }}>
        {properties.map((p) => <option key={p.id} value={p.id}>{[p.org, p.name || p.addressLine1, p.city].filter(Boolean).join(" · ")}</option>)}
      </select>
    </label>
    <PropertyNotes key={selected} session={session} property={property} />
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
