import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ReportPreviewContent } from "./ReportPreview";
import { FileText } from "lucide-react";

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
    <ReportPreviewContent title="Property Report with Notes"
      description={[property.name || property.addressLine1, ...filters].filter(Boolean).join(" · ")}
      summary={pdf && [count(pdf.photoCount, "photo"), count(pdf.noteCount, "note"), "All notes included"].join(" · ")}
      pdf={pdf} problem={problem} reload={reload} />
  </Dialog.Root>;
}
