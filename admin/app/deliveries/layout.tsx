import { RiderProvider } from "@/components/rider/RiderProvider";
import OfferScreen from "@/components/rider/OfferScreen";

// The rider interface: where a Rider lands after login, and "My deliveries" for
// anyone else who can deliver. The provider lives here, so an offer rings on
// every one of these screens. docs/reference/order-offers.md.
export default function DeliveriesLayout({ children }: { children: React.ReactNode }) {
  return (
    <RiderProvider>
      {children}
      <OfferScreen />
    </RiderProvider>
  );
}
