import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, FileText, X } from "lucide-react";

const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const action = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#1c2742] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b3b60] disabled:opacity-50";
export function ReportPreviewContent({ title, description, summary, pdf, problem, reload, loadingLabel = "Preparing PDF…" }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/50" />
      <Dialog.Content className="fixed inset-0 z-[110] m-auto flex h-[100dvh] w-full max-w-5xl flex-col overflow-hidden bg-slate-50 text-[#1c2742] shadow-xl sm:h-[92dvh] sm:w-[94vw] sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b bg-white p-4 sm:px-6">
          <div className="min-w-0">
            <Dialog.Title className="text-lg font-semibold sm:text-xl">{title}</Dialog.Title>
            <Dialog.Description className="truncate text-sm text-slate-600">
              {description}
            </Dialog.Description>
          </div>
          <Dialog.Close className={secondary} aria-label="Close report"><X className="size-4" /></Dialog.Close>
        </div>
        {problem ? <div role="alert" className="m-auto space-y-4 p-6 text-center">
          <p className="text-red-700">{problem}</p>
          <Dialog.Close className={secondary} onClick={reload}>{reload ? "Close and refresh Notes" : "Close"}</Dialog.Close>
        </div> : !pdf ? <p role="status" className="m-auto">{loadingLabel}</p> : <>
          <iframe src={pdf.url} title="PDF preview" className="min-h-0 w-full flex-1 border-0" />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-white p-4 sm:px-6">
            <p className="text-sm font-medium">
              {summary}
            </p>
            <div className="flex flex-wrap gap-2">
              <a href={pdf.url} target="_blank" rel="noopener noreferrer" className={secondary}>Open PDF</a>
              <a href={pdf.url} download={pdf.name} className={action}><Download className="size-4" />Download PDF</a>
            </div>
          </div>
        </>}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

// Already-generated reports open only when requested. A comparison gets
// a fresh authorized link each time, while Punch List has the PDF in memory.
export function ReportPreviewButton({ title, description, summary, pdf, load, disabled = false, prominent = false }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  async function changeOpen(next) {
    pending.current?.abort();
    setOpen(next);
    setProblem("");
    setFile(null);
    if (!next || pdf) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { blob, name } = await load(controller.signal);
      if (!controller.signal.aborted) setFile({ url: URL.createObjectURL(blob), name });
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error.message || "Unable to preview this PDF.");
    }
  }

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger type="button" disabled={disabled} className={(prominent ? action + " max-[359px]:px-2" : secondary) + " min-h-10"} aria-label={"Preview " + title}>
      <FileText className="size-4" />Preview
    </Dialog.Trigger>
    <ReportPreviewContent title={title} description={description} summary={summary}
      pdf={pdf || file} problem={problem} loadingLabel="Opening PDF…" />
  </Dialog.Root>;
}
