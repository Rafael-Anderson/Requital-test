"use client";

import EmailLinkAction from "@/components/EmailLinkAction";
import { confirmCampaignUnsubscribe, lookupCampaignUnsubscribe } from "@/lib/api";
import { useT } from "@/lib/i18n";

// Target of the link in every campaign email. Opening it changes nothing; the
// button does (a mail scanner that prefetches the link cannot unsubscribe anyone).
export default function UnsubscribePage() {
  const t = useT();
  return (
    <EmailLinkAction
      heading={t("Unsubscribe")}
      lookup={lookupCampaignUnsubscribe}
      act={confirmCampaignUnsubscribe}
      prompt={(shop) => t("Stop receiving marketing emails from {shop}?", { shop })}
      button={t("Unsubscribe")}
      working={t("Unsubscribing...")}
      done={(shop) => t("You will no longer receive marketing emails from {shop}.", { shop })}
    />
  );
}
