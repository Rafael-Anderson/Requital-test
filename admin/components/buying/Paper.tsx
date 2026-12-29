"use client";

import { useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import { openPaper, paperUrl } from "@/lib/buying";
import { useAct } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import PrivatePhoto from "@/components/buying/PrivatePhoto";

export interface PaperFile {
  id: number;
  name: string;
  isPdf: boolean;
}

// The supplier's own paper: a photo shows here and grows on a tap, a PDF opens in its own
// tab. Both need the sign-in.
export default function Paper({ files, className = "" }: { files: PaperFile[]; className?: string }) {
  const { act } = useAct();
  const [big, setBig] = useState<PaperFile | null>(null);
  return (
    <div className={`space-y-3 ${className}`}>
      {files.map((f) =>
        f.isPdf ? (
          <div key={f.id} className="flex items-center gap-3 rounded-xl border border-border p-3 dark:border-white/10">
            <FileText className="size-6 shrink-0 text-accent" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{f.name}</span>
            <Button type="button" onClick={() => void act(() => openPaper(paperUrl.bill(f.id), f.name))}>
              <ExternalLink className="size-4" />
              Open
            </Button>
          </div>
        ) : (
          <button key={f.id} type="button" onClick={() => setBig(f)} aria-label={`Make ${f.name} larger`} className="block w-full cursor-zoom-in overflow-hidden rounded-xl border border-border bg-page dark:border-white/10 dark:bg-white/5">
            <PrivatePhoto path={paperUrl.bill(f.id)} alt={f.name} className="mx-auto max-h-[34rem] w-auto max-md:max-h-56" />
          </button>
        ),
      )}
      {big && (
        <Modal onClose={() => setBig(null)} size="xl" title={big.name}>
          <PrivatePhoto path={paperUrl.bill(big.id)} alt={big.name} className="mx-auto max-w-full" />
        </Modal>
      )}
    </div>
  );
}
