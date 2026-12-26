"use client";

import EmailLinkAction from "@/components/EmailLinkAction";
import { confirmNewsletter, lookupNewsletterConfirm } from "@/lib/api";
import { useT } from "@/lib/i18n";

// Double opt-in: the subscription counts only once this button is pressed.
export default function NewsletterConfirmPage() {
  const t = useT();
  return (
    <EmailLinkAction
      heading={t("Confirm your subscription")}
      lookup={lookupNewsletterConfirm}
      act={confirmNewsletter}
      prompt={(shop) => t("Confirm that you want to receive marketing emails from {shop}. You can unsubscribe at any time.", { shop })}
      button={t("Confirm subscription")}
      working={t("Confirming...")}
      done={(shop) => t("You are subscribed to marketing emails from {shop}.", { shop })}
      alreadyDone={(shop) => t("You are already subscribed to marketing emails from {shop}.", { shop })}
    />
  );
}
