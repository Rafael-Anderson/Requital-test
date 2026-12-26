"use client";

import EmailLinkAction from "@/components/EmailLinkAction";
import { lookupReminders, stopReminders } from "@/lib/api";
import { useT } from "@/lib/i18n";

// Target of the "stop" link in every reminder email. Opening it changes nothing.
export default function StopRemindersPage() {
  const t = useT();
  return (
    <EmailLinkAction
      heading={t("Stop reminders")}
      lookup={lookupReminders}
      act={stopReminders}
      prompt={(shop) => t("Stop all date reminders from {shop}? The people you saved stay in your account.", { shop })}
      button={t("Stop reminders")}
      working={t("Stopping...")}
      done={(shop) => t("{shop} will not send you date reminders any more.", { shop })}
    />
  );
}
