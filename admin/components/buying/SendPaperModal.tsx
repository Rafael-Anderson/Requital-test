"use client";

import { useState, type FormEvent } from "react";
import { Mail, Printer } from "lucide-react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Textarea from "@/components/ui/Textarea";
import { openPaper, type SendPaper } from "@/lib/buying";

// A paper goes to a supplier: by email with the PDF, or the shop prints or shares it.
export default function SendPaperModal({
  title,
  supplier,
  email,
  pdf,
  pdfName,
  onSend,
  onClose,
  printLabel = "Open the PDF and mark as sent",
}: {
  title: string;
  supplier: string;
  email: string | null;
  pdf: string;
  pdfName: string;
  onSend: (d: SendPaper) => Promise<unknown>;
  onClose: () => void;
  printLabel?: string;
}) {
  const [how, setHow] = useState<"email" | "print">("email");
  const [to, setTo] = useState(email ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (how === "email" && !/^\S+@\S+\.\S+$/.test(to.trim())) return setError("Enter the supplier's email address.");
    setBusy(true);
    setError(null);
    try {
      if (how === "print") await openPaper(pdf, pdfName);
      await onSend(how === "email" ? { how, email: to.trim(), ...(message.trim() ? { message: message.trim() } : {}) } : { how });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send it");
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={title}
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="send-paper" variant="primary" loading={busy}>
            {how === "email" ? <Mail className="size-4" /> : <Printer className="size-4" />}
            {how === "email" ? "Send email" : printLabel}
          </Button>
        </>
      )}
    >
      <form id="send-paper" onSubmit={submit} className="space-y-4">
        <SegmentedToggle
          value={how}
          onChange={setHow}
          options={[
            { value: "email", label: "By email" },
            { value: "print", label: "Print or share" },
          ]}
        />
        {how === "email" ? (
          <>
            <Input label={`Email of ${supplier}`} type="email" value={to} onChange={(e) => setTo(e.target.value)} />
            <Textarea label="Message (optional)" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
            <p className="text-sm text-text-muted dark:text-zinc-400">The PDF goes with the email. Answers come to your shop&apos;s own email address.</p>
          </>
        ) : (
          <p className="text-sm text-text-muted dark:text-zinc-400">The PDF opens so you can print it or send it with WhatsApp.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
