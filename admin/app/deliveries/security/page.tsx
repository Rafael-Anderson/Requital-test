"use client";

import { InnerScreen } from "@/components/rider/parts";
import OwnSecurity from "@/components/security/OwnSecurity";

// A rider cannot open Settings, but their own password, two-factor and devices
// are theirs like anybody else's.
export default function RiderSecurityPage() {
  return (
    <InnerScreen title="Password and security" back="/deliveries/me">
      <OwnSecurity />
    </InnerScreen>
  );
}
