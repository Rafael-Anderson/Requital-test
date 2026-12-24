"use client";

import { use } from "react";
import DeliveryScreen from "@/components/rider/DeliveryScreen";

export default function DeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  return <DeliveryScreen id={use(params).id} />;
}
