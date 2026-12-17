import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, FileText, X } from "lucide-react";

const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const action = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#1c2742] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b3b60] disabled:opacity-50";
const count = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");

export default function NotesReport({ property, token, url, filters, rows, reload, disabled }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const [pdf, setPdf] = useState(null);
  const generation = useRef(null);

  useEffect(() => () => generation.current?.abort(), []);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);

  async function changeOpen(next) {
    generation.current?.abort();
    setOpen(next);
    setProblem("");
    setPdf(null);
    if (!next) return;

    const controller = new AbortController();
    generation.current = controller;
    try {
      const target = new URL(url, window.location.href);
      target.searchParams.set("mode", "notes-report");
      const response = await fetch(target, {
        method: "POST", signal: controller.signal,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ keys: rows.map((row) => row.reportKey) }),
      });
      if (!response.ok) {
        if (response.status === 413) throw new Error("This PDF is too large. Narrow the photo filters and try again.");
        throw new Error((await response.json()).error || "Unable to create the PDF.");
      }
      if (!response.headers.get("content-type")?.includes("application/pdf")) throw new Error("Unable to create the PDF.");
      const blob = await response.blob();
      const name = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
      if (!controller.signal.aborted) setPdf({
        url: URL.createObjectURL(blob), name: name || "Property Report with Notes.pdf",
        photoCount: rows.length, noteCount: rows.reduce((n, row) => n + row.notes.length, 0),
      });
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error.message);
    }
  }

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger disabled={disabled} className={action + " max-sm:px-3"}><FileText className="size-4 max-[360px]:hidden" />Generate report</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50" />
      <Dialog.Content className="fixed inset-0 z-50 m-auto flex h-[100dvh] w-full max-w-5xl flex-col overflow-hidden bg-slate-50 text-[#1c2742] shadow-xl sm:h-[92dvh] sm:w-[94vw] sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b bg-white p-4 sm:px-6">
          <div className="min-w-0">
            <Dialog.Title className="text-lg font-semibold sm:text-xl">Property Report with Notes</Dialog.Title>
            <Dialog.Description className="truncate text-sm text-slate-600">
              {[property.name || property.addressLine1, ...filters].filter(Boolean).join(" · ")}
            </Dialog.Description>
          </div>
          <Dialog.Close className={secondary} aria-label="Close report"><X className="size-4" /></Dialog.Close>
        </div>
        {problem ? <div role="alert" className="m-auto space-y-4 p-6 text-center">
          <p className="text-red-700">{problem}</p>
          <Dialog.Close className={secondary} onClick={reload}>Close and refresh Notes</Dialog.Close>
        </div> : !pdf ? <p role="status" className="m-auto">Preparing PDF…</p> : <>
          <iframe src={pdf.url} title="PDF preview" className="min-h-0 w-full flex-1 border-0" />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-white p-4 sm:px-6">
            <p className="text-sm font-medium">
              {count(pdf.photoCount, "photo")} · {count(pdf.noteCount, "note")} · All notes included
            </p>
            <div className="flex flex-wrap gap-2">
              <a href={pdf.url} target="_blank" rel="noopener noreferrer" className={secondary}>Open PDF</a>
              <a href={pdf.url} download={pdf.name} className={action}><Download className="size-4" />Download PDF</a>
            </div>
          </div>
        </>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
