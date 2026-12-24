import { RiderProvider } from "@/components/rider/RiderProvider";
import OfferScreen from "@/components/rider/OfferScreen";
import PlaceSharing from "@/components/rider/PlaceSharing";
import RiderNotices from "@/components/rider/RiderNotices";
import RiderScreens from "@/components/rider/RiderScreens";

// The rider interface: where a Rider lands after login, and "My deliveries" for
// anyone else who can deliver. The provider lives here, so an offer rings on
// every one of these screens. docs/reference/order-offers.md.
export default function DeliveriesLayout({ children }: { children: React.ReactNode }) {
  return (
    <RiderProvider>
      <RiderScreens>{children}</RiderScreens>
      <PlaceSharing />
      <OfferScreen />
      <RiderNotices />
    </RiderProvider>
  );
}
