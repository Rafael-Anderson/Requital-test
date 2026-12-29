import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";

// Somebody opened a Buying address in a shop that does not have it.
export default function BuyingOff() {
  return (
    <PageShell variant="form">
      <PageTitle className="mb-2 text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Buying</PageTitle>
      <p className="text-sm text-text-muted dark:text-zinc-400">This part of Requital is not switched on for your shop. Suppliers and purchase orders are under Inventory.</p>
    </PageShell>
  );
}
