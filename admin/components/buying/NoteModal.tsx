"use client";

import { useState } from "react";
import { buying } from "@/lib/buying";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Textarea from "@/components/ui/Textarea";
import { FormModal } from "@/components/buying/OrderModals";

export default function NoteModal({ about, supplierId, ingredientId, onClose, onDone }: { about: string; supplierId?: number; ingredientId?: number; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<"warn" | "block">("warn");
  const [text, setText] = useState("");
  return (
    <FormModal
      title={`Note on ${about}`}
      save="Save note"
      done="Note saved"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (!text.trim()) return "Write the note.";
        await buying.addNote({ supplierId, ingredientId, kind, text: text.trim() });
      }}
    >
      <SegmentedToggle
        value={kind}
        onChange={setKind}
        options={[
          { value: "warn", label: "Warn" },
          { value: "block", label: "Stop orders" },
        ]}
      />
      <p className="text-sm text-text-muted dark:text-zinc-400">{kind === "warn" ? "Everyone who orders sees this note." : "Nobody can order while this note is here. Remove it to order again."}</p>
      <Textarea label="Note" rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
    </FormModal>
  );
}
