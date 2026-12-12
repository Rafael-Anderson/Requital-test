"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";

// Meta answered that the token cannot send ("does not have permission" or "API
// access blocked"). The steps that fix it, in the order Meta Business Settings
// shows them.
export function isPermissionReason(reason: string | null | undefined): boolean {
  return reason === "missing_permission" || reason === "api_access_blocked";
}

export const PERMISSION_GUIDE_STEPS = [
  "Open Meta Business Settings (business.facebook.com > Settings).",
  "Users > System users: select your system user (create an Admin system user if there is none).",
  "Assign assets > WhatsApp accounts: choose your WhatsApp Business account and give it Full control. Save.",
  "Generate new token: choose your app, set the expiry to Never, and tick whatsapp_business_messaging and whatsapp_business_management.",
  "Copy the token. Here, press Replace on Access Token, paste it, and save.",
  "Press Test connection.",
];

export const BLOCKED_STEPS = [
  "Check that the phone number and the app belong to the same Meta business (Business Settings > Accounts > WhatsApp accounts, and Apps).",
  "Open WhatsApp Manager > Account quality and look for a restriction or a disabled number.",
];

export default function WhatsAppPermissionGuide() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
        How to fix the token permissions
      </Button>
      {open && (
        <Modal
          size="md"
          title="Give the access token permission to send"
          onClose={() => setOpen(false)}
          footer={(requestClose) => (
            <div className="flex justify-end">
              <Button type="button" variant="primary" onClick={requestClose}>
                Close
              </Button>
            </div>
          )}
        >
          <div className="space-y-3 text-sm text-text-secondary dark:text-zinc-300" data-testid="wa-permission-guide">
            <ol className="list-decimal space-y-2 ps-5">
              {PERMISSION_GUIDE_STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p className="font-medium">If Meta still says &quot;API access blocked&quot;:</p>
            <ul className="list-disc space-y-2 ps-5">
              {BLOCKED_STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </>
  );
}
