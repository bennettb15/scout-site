import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, Download, FileText, X } from "lucide-react";
import { PhotoStatusBadge } from "./PhotoViewer";

const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const action = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#1c2742] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b3b60] disabled:opacity-50";
const check = "mt-0.5 size-4 shrink-0 accent-blue-700";
const states = { active: "flagged", pending_review: "pending", resolved: "resolved" };
const count = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
const date = (v) => v ? new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";

function Choice({ row, item, update, busy }) {
  const title = [row.building, row.elevation, row.detailType, row.angleIndex && "Angle " + row.angleIndex]
    .filter(Boolean).join(" · ") || "Photo";
  const enabled = Boolean(row.photo && row.reportKey);
  const notes = item?.notes || [];
  function toggleNote(key, checked) {
    update({ notes: checked ? [...notes, key] : notes.filter((value) => value !== key) });
  }
  return (
    <fieldset className={"grid min-w-0 gap-4 rounded-xl border bg-white p-4 sm:grid-cols-[180px_minmax(0,1fr)] " +
      (item ? "border-blue-500" : "border-slate-200")} disabled={!enabled || busy} aria-label={title}>
      <div>
        <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-950">
          {row.photo ? <img className="h-full w-full object-contain" src={row.photo} alt={title} loading="lazy" /> :
            <p className="p-4 text-sm text-white">Photo unavailable</p>}
          <PhotoStatusBadge status={states[row.status]} />
        </div>
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm font-semibold">
          <input className={check} type="checkbox" checked={Boolean(item)}
            onChange={(e) => update(e.target.checked ? { explicit: true } : null)} />
          Include photo
        </label>
        <p className="mt-1 text-xs text-slate-500">{date(row.capturedAt)}</p>
      </div>
      <div className="min-w-0 break-words">
        <h3 className="mb-2 font-semibold">{title}</h3>
        {row.flagReason && <label className="flex cursor-pointer items-start gap-3 border-t py-3">
          <input className={check} type="checkbox" aria-label={"Include reason for " + title}
            checked={Boolean(item?.reason)} onChange={(e) => update({ reason: e.target.checked })} />
          <span className="min-w-0">
            <span className="block text-xs font-medium text-slate-500">Issue description</span>
            <span className={"block photo-flag-reason " + states[row.status]}>{row.flagReason}</span></span>
        </label>}
        {row.notes.map((note) => <label key={note.reportKey} className="flex cursor-pointer items-start gap-3 border-t py-3">
          <input className={check} type="checkbox" checked={notes.includes(note.reportKey)}
            onChange={(e) => toggleNote(note.reportKey, e.target.checked)} />
          <span className="min-w-0">
            <span className="mb-1 block text-xs text-slate-500">{note.actorEmail} · {date(note.createdAt)}</span>
            <span className="block whitespace-pre-wrap text-sm">{note.note}</span>
          </span>
        </label>)}
        {!row.notes.length && <p className="text-sm text-slate-500">No notes yet</p>}
      </div>
    </fieldset>
  );
}

function ReportDialog({ property, token, url, filters }) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState(null);
  const [selected, setSelected] = useState(new Map());
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState(null);
  const [reload, setReload] = useState(0);
  const scroll = useRef(null);
  const generation = useRef(null);
  const picks = [...selected.values()];
  const totals = [count(picks.length, "photo"), count(picks.reduce((n, v) => n + v.notes.length, 0), "note"),
    count(picks.filter((v) => v.reason).length, "description")].join(" · ");

  useEffect(() => {
    const controller = new AbortController();
    const target = new URL(url, window.location.href);
    target.searchParams.set("offset", offset);
    fetch(target, { signal: controller.signal, headers: { Authorization: "Bearer " + token } })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load photos.");
        if (!controller.signal.aborted) setPage(data);
      })
      .catch((error) => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => controller.abort();
  }, [offset, token, url, reload]);
  useEffect(() => () => generation.current?.abort(), []);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);

  function showPage(next) {
    setPage(null);
    setProblem("");
    setOffset(next);
    scroll.current?.scrollTo(0, 0);
  }
  function change(row, patch) {
    setProblem("");
    setSelected((old) => {
      const next = new Map(old);
      const key = row.reportKey;
      const item = { key, notes: [], reason: false, ...old.get(key), ...patch };
      if (!patch || (!item.explicit && !item.notes.length && !item.reason)) next.delete(key);
      else next.set(key, item);
      return next;
    });
  }
  async function preview() {
    const controller = new AbortController();
    generation.current = controller;
    setBusy(true);
    setProblem("");
    try {
      const target = new URL(url, window.location.href);
      target.searchParams.set("mode", "notes-report");
      target.searchParams.delete("offset");
      const response = await fetch(target, {
        method: "POST", signal: controller.signal,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ choices: picks.map(({ key, notes, reason }) => ({ key, notes, reason })) }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "Unable to create the PDF.");
      if (!response.headers.get("content-type")?.includes("application/pdf")) throw new Error("Unable to create the PDF.");
      const blob = await response.blob();
      const name = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
      if (!controller.signal.aborted) setPdf({ url: URL.createObjectURL(blob), name: name || "Property Report with Notes.pdf" });
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error.message);
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  return <Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50" />
    <Dialog.Content className="fixed inset-0 z-50 m-auto flex h-[100dvh] w-full max-w-5xl flex-col overflow-hidden bg-slate-50 text-[#1c2742] shadow-xl sm:h-[92dvh] sm:w-[94vw] sm:rounded-2xl">
      <div className="border-b bg-white p-4 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Dialog.Title className="text-lg font-semibold sm:text-xl">Property Report with Notes</Dialog.Title>
            <p className="truncate text-sm text-slate-600">{[property.name || property.addressLine1, ...filters].filter(Boolean).join(" · ")}</p>
          </div>
          <Dialog.Close className={secondary} aria-label="Close report"><X className="size-4" /></Dialog.Close>
        </div>
        <Dialog.Description className="mt-2 text-sm">{pdf
          ? "Review the PDF before sharing. Download saves this exact copy."
          : "Select notes or issue descriptions to include their photos. You can also select a photo alone. The PDF omits author labels."}</Dialog.Description>
      </div>
      {pdf ? <iframe src={pdf.url} title="PDF preview" className="min-h-0 w-full flex-1 border-0" /> :
        <div ref={scroll} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:px-6">
          {!page && !problem && <p role="status">Loading photos…</p>}
          {page && !page.total && <p>No photos match these filters.</p>}
          {page?.rows.map((row) => <Choice busy={busy} key={row.reportKey} row={row} item={selected.get(row.reportKey)}
            update={(patch) => change(row, patch)} />)}
          {page && (page.total > 24 || offset > 0) && <div className="flex items-center justify-center gap-3 text-sm">
            <button className={secondary} disabled={!offset || busy} onClick={() => showPage(offset - 24)}>Previous</button>
            {offset + 1}–{offset + page.rows.length} of {page.total}
            <button className={secondary} disabled={offset + 24 >= page.total || busy} onClick={() => showPage(offset + 24)}>Next</button>
          </div>}
        </div>}
      <div className="border-t bg-white p-4 sm:px-6">
        {problem && <div role="alert" className="mb-2 text-sm text-red-700">{problem}{" "}
          <button className="underline" onClick={() => { setSelected(new Map()); showPage(0); setReload((v) => v + 1); }}>Reload and clear selections</button>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span aria-live="polite" className="text-sm font-medium">{totals}</span>
          {pdf ? <div className="flex flex-wrap gap-2">
            <button className={secondary} onClick={() => setPdf(null)}><ChevronLeft className="size-4" />Edit selection</button>
            <a href={pdf.url} target="_blank" rel="noopener noreferrer" className={secondary}>Open PDF</a>
            <a href={pdf.url} download={pdf.name} className={action}><Download className="size-4" />Download PDF</a>
          </div> : <div className="flex gap-2">
            <Dialog.Close className={secondary}>Cancel</Dialog.Close>
            <button className={action} disabled={!picks.length || busy || !page} onClick={preview}>
              {busy ? "Preparing PDF…" : "Preview PDF"}
            </button>
          </div>}
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Portal>;
}

export default function NotesReport({ property, token, url, filters, disabled }) {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger disabled={disabled} className={action}><FileText className="size-4" />Generate report</Dialog.Trigger>
    {open && <ReportDialog property={property} token={token} url={url} filters={filters} />}
  </Dialog.Root>;
}
