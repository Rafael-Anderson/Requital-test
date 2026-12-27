"use client";

import { useState } from "react";
import { confirmTranslationImport, previewTranslationImport } from "@/lib/api";
import type { TranslationImportReport } from "@/lib/types";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

const texts = (n: number) => (n === 1 ? "1 text" : `${n} texts`);

// Preview, then confirm: the server reads the same file again and trusts nothing from here.
export default function ArabicImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<TranslationImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      if (!report) {
        setReport(await previewTranslationImport(file));
      } else {
        const done = await confirmTranslationImport(file);
        toast(`${texts(done.toSave)} saved in Arabic`);
        onImported();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file");
    } finally {
      setBusy(false);
    }
  }

  const lines = report
    ? [
        [report.toSave, "will be saved"],
        [report.same, "are the same already"],
        [report.empty, "have an empty Arabic cell and stay as they are"],
        [report.changedEnglish, "have different English in your shop now. Check them after importing"],
        [report.unknown, "are no longer in your shop and are skipped"],
        [report.tooLong.length, "are too long and are skipped"],
      ].filter(([n]) => (n as number) > 0)
    : [];

  return (
    <Modal
      onClose={onClose}
      title="Upload Arabic"
      footer={(requestClose) => (
        <>
          <Button type="button" variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" onClick={() => void run()} disabled={!file || busy || report?.toSave === 0} loading={busy}>
            {report ? `Save ${texts(report.toSave)}` : "Check the file"}
          </Button>
        </>
      )}
    >
      <p className="mb-4 text-sm text-text-muted">
        Download the file from this page, fill in the Arabic column in Excel or Google Sheets, and upload it here. An empty cell never
        removes Arabic. Nothing is saved until you confirm.
      </p>
      <input
        type="file"
        aria-label="File with Arabic"
        accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          setFile(e.target.files?.[0] ?? null);
          setReport(null);
          setError(null);
        }}
        className="mb-4 block w-full cursor-pointer text-sm file:me-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-black/5 file:px-3 file:py-1.5 file:text-sm dark:file:bg-white/10"
      />
      {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      {report && (
        <ul className="space-y-1 text-sm" aria-live="polite">
          {lines.map(([n, what]) => (
            <li key={what}>
              <strong>{n}</strong> {what}.
            </li>
          ))}
          {report.toSave === 0 && <li>There is nothing new to save in this file.</li>}
        </ul>
      )}
    </Modal>
  );
}
