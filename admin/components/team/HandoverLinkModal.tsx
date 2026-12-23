"use client";

import { useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { waLink } from "@/lib/validators";

export interface HandoverLink {
  name: string;
  phone: string | null;
  url: string;
  kind: "invite" | "reset";
}

// A single-use link the shop hands over itself, shown once.
export default function HandoverLinkModal({ link, onClose }: { link: HandoverLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const invite = link.kind === "invite";
  const text = invite
    ? `Hi ${link.name}, open this link to set your password and join the team: ${link.url}`
    : `Hi ${link.name}, open this link to set a new password: ${link.url}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={invite ? `Invite for ${link.name}` : `New password for ${link.name}`}
      footer={(requestClose) => (
        <Button variant="secondary" onClick={requestClose}>
          Done
        </Button>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-text-secondary dark:text-zinc-300">
          Send this link to {link.name} only. It works once and stops working after {invite ? "7 days" : "30 minutes"}. They choose their own password.
        </p>
        <p dir="ltr" data-testid="handover-link" className="break-all rounded-xl border border-border bg-page p-3 text-xs dark:border-white/10 dark:bg-white/5">
          {link.url}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={copy}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copied" : "Copy link"}
          </Button>
          <a
            href={link.phone ? `${waLink(link.phone)}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-border px-3.5 py-2 text-sm font-semibold hover:bg-accent-tint hover:text-accent-text dark:border-white/15 dark:hover:bg-white/10"
          >
            <MessageCircle className="size-4" />
            Send on WhatsApp
          </a>
        </div>
      </div>
    </Modal>
  );
}
