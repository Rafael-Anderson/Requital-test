"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy, Mail, MessageCircle } from "lucide-react";
import { whatsappLink } from "@/lib/company-sales";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Textarea from "@/components/ui/Textarea";
import { FormModal } from "@/components/buying/OrderModals";
import { smallText } from "@/components/company/parts";

export const isEmail = (s: string) => /^\S+@\S+\.\S+$/.test(s.trim());

export function CopyLink({ link, label = "Copy the link" }: { link: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      onClick={() =>
        void navigator.clipboard
          .writeText(link)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => {})
      }
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </Button>
  );
}
export function WhatsAppButton({ phone, text }: { phone: string | null; text: string }) {
  return (
    <a href={whatsappLink(phone, text)} target="_blank" rel="noreferrer">
      <Button type="button">
        <MessageCircle className="size-4" />
        WhatsApp
      </Button>
    </a>
  );
}

// Sends a paper by email. With `onLink` the shop can also open the link only, and share it itself.
export default function SendDialog({
  title,
  email,
  emails = [],
  about,
  onEmail,
  onLink,
  onClose,
  onDone,
  note,
}: {
  title: string;
  email: string | null;
  // Others who may get it, offered while typing.
  emails?: string[];
  about: ReactNode;
  onEmail: (d: { email: string; message?: string }) => Promise<unknown>;
  onLink?: () => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
  note?: ReactNode;
}) {
  const [how, setHow] = useState<"email" | "link">(email || !onLink ? "email" : "link");
  const [to, setTo] = useState(email ?? "");
  const [message, setMessage] = useState("");
  return (
    <FormModal
      title={title}
      save={how === "email" ? "Send email" : "Open the link"}
      done={how === "email" ? "Sent" : "The link is open. Copy it or send it with WhatsApp."}
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (how === "link") return void (await onLink!());
        if (!isEmail(to)) return "Enter an email address.";
        await onEmail({ email: to.trim(), ...(message.trim() ? { message: message.trim() } : {}) });
      }}
    >
      {note}
      {onLink && (
        <SegmentedToggle
          value={how}
          onChange={setHow}
          options={[
            { value: "email", label: "By email" },
            { value: "link", label: "I share the link" },
          ]}
        />
      )}
      {how === "email" ? (
        <>
          <Input label="Email" type="email" value={to} list="send-to" onChange={(e) => setTo(e.target.value)} />
          <datalist id="send-to">
            {emails.map((e) => (
              <option key={e} value={e} />
            ))}
          </datalist>
          <Textarea label="Message (optional)" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
          <p className={`flex gap-2 ${smallText}`}>
            <Mail className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{about}</span>
          </p>
        </>
      ) : (
        <p className={smallText}>The page opens for whoever has the link. Copy it from here, or send it with WhatsApp.</p>
      )}
    </FormModal>
  );
}
