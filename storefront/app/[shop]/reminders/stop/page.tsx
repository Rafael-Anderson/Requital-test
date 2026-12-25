"use client";

import EmailLinkAction from "@/components/EmailLinkAction";
import { lookupReminders, stopReminders } from "@/lib/api";

// Target of the "stop" link in every reminder email. Opening it changes nothing.
export default function StopRemindersPage() {
  return (
    <EmailLinkAction
      heading="Stop reminders"
      lookup={lookupReminders}
      act={stopReminders}
      prompt={(shop) => `Stop all date reminders from ${shop}? The people you saved stay in your account.`}
      button="Stop reminders"
      working="Stopping..."
      done={(shop) => `${shop} will not send you date reminders any more.`}
    />
  );
}
