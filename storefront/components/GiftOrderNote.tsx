import { useT } from "@/lib/i18n";

// What the shopper asked for on a gift order, said back to them on their own
// order pages. Those pages show prices and names, so the link is not for sharing.
export default function GiftOrderNote({
  order,
}: {
  order: { isGift?: boolean; giftHidePrices?: boolean; giftHideSender?: boolean };
}) {
  const t = useT();
  if (!order.isGift) return null;
  const promises = [
    order.giftHidePrices && t("Prices are not shown to them."),
    order.giftHideSender && t("They are not told who it is from."),
  ].filter(Boolean);
  return (
    <div className="text-sm" data-testid="gift-order-note">
      <p className="font-medium">{t("This order is a gift")}</p>
      {promises.length > 0 && (
        <p className="text-foreground/75">
          {promises.join(" ")} {t("This page is for you: please do not share its link with them.")}
        </p>
      )}
    </div>
  );
}
