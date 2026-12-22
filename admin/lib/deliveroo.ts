// Rider statuses as Deliveroo sends them, in plain words.
const RIDER: Record<string, string> = {
  unassigned: "No rider yet",
  rider_unassigned: "No rider yet",
  rider_assigned: "Rider assigned",
  rider_arrived: "Rider nearby",
  rider_confirmed_at_restaurant: "Rider at the shop",
  rider_checked_in: "Rider at the shop",
  at_restaurant: "Rider at the shop",
  rider_at_restaurant: "Rider at the shop",
  in_transit: "On the way",
  rider_in_transit: "On the way",
  arrived_at_customer: "Arrived at the customer",
  delivered: "Delivered",
};

export function riderLabel(status: string): string {
  const s = status.toLowerCase();
  return RIDER[s] ?? s.replace(/_/g, " ");
}
