"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import TodayPage from "@/app/deliveries/page";
import MyOrdersPage from "@/app/deliveries/orders/page";
import CashPage from "@/app/deliveries/cash/page";
import MePage from "@/app/deliveries/me/page";
import RiderSecurityPage from "@/app/deliveries/security/page";
import DeliveryScreen from "@/components/rider/DeliveryScreen";
import { useIsApp } from "@/lib/useIsApp";

const SCREENS: Record<string, () => ReactNode> = {
  "/deliveries": () => <TodayPage />,
  "/deliveries/orders": () => <MyOrdersPage />,
  "/deliveries/cash": () => <CashPage />,
  "/deliveries/me": () => <MePage />,
  "/deliveries/security": () => <RiderSecurityPage />,
};

// In the app every rider screen comes with the first one, so none of them needs a signal
// to open (lib/useGo.ts changes only the address). The website loads them one by one.
export default function RiderScreens({ children }: { children: ReactNode }) {
  const app = useIsApp();
  const path = usePathname().replace(/\/+$/, "");
  if (!app) return children;
  const delivery = /^\/deliveries\/orders\/(\d+)$/.exec(path);
  if (delivery) return <DeliveryScreen key={delivery[1]} id={delivery[1]} />;
  return SCREENS[path]?.() ?? children;
}
