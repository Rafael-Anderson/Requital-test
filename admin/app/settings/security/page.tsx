"use client";

import PageShell from "@/components/ui/PageShell";
import OwnSecurity from "@/components/security/OwnSecurity";
import ShopTwoFactorPolicyCard from "@/components/security/ShopTwoFactorPolicyCard";
import CustomerDataAccessCard from "@/components/security/CustomerDataAccessCard";
import { useAuth } from "@/lib/auth-context";
import { listCustomerDataAccess } from "@/lib/api";

// Settings > Security: the signed-in user's OWN account security (open to
// every staff role, unlike the rest of Settings; see the layout's exemption),
// plus the shop-wide parts for an admin.
export default function SecurityPage() {
  const { user } = useAuth();
  const admin = user?.role === "admin";
  return (
    <PageShell>
      <OwnSecurity
        policy={admin && <ShopTwoFactorPolicyCard ownEnabled={!!user.twoFactor?.enabled} />}
        access={admin && <CustomerDataAccessCard load={listCustomerDataAccess} />}
      />
    </PageShell>
  );
}
