"use client";

import { usePathname } from "next/navigation";
import PhoneBar from "@/components/phone/PhoneBar";
import { useAuth } from "@/lib/auth-context";
import { activeBarItem, barItems, usePhoneChrome } from "@/lib/phone-chrome";

// The merchant's bottom bar on a phone. A page with its own fixed action (Save, Send to a
// rider) hides it; the back arrow is the way out there.
export default function StaffBar() {
  const { user } = useAuth();
  const path = usePathname();
  const { waiting, actionBars } = usePhoneChrome();
  if (!user || actionBars > 0) return null;
  const items = barItems(user);
  return <PhoneBar label="Main" className="md:hidden" wide="max-w-lg" active={activeBarItem(items, path)} items={items.map((i) => (i.href === "/orders" ? { ...i, count: waiting } : i))} />;
}
