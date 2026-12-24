"use client";

import { useMemo, type ReactNode } from "react";
import ActiveSessionsCard from "@/components/security/ActiveSessionsCard";
import { AppLockRow } from "@/components/AppLock";
import PasswordCard from "@/components/security/PasswordCard";
import TwoFactorCard, { type TwoFactorAdapter } from "@/components/security/TwoFactorCard";
import { useAuth } from "@/lib/auth-context";
import { confirmTwoFactorEnrollment, disableTwoFactor, getTwoFactorStatus, regenerateRecoveryCodes, startTwoFactorEnrollment } from "@/lib/api";

// The signed-in person's own account security, for every role: Settings >
// Security, and the rider's Me screen. Scoped to the caller server-side.
export default function OwnSecurity({ policy, access }: { policy?: ReactNode; access?: ReactNode }) {
  const { user, refreshUser } = useAuth();
  const adapter = useMemo<TwoFactorAdapter>(
    () => ({
      getStatus: getTwoFactorStatus,
      start: startTwoFactorEnrollment,
      confirm: confirmTwoFactorEnrollment,
      disable: disableTwoFactor,
      regenerate: regenerateRecoveryCodes,
    }),
    [],
  );
  return (
    <div className="space-y-4">
      {user?.twoFactor?.enrollmentRequired && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Two-factor authentication is required on your account. Set it up below to keep using Requital.
        </div>
      )}
      <div className="overflow-hidden rounded-[18px] border border-border bg-surface empty:hidden dark:border-white/10 dark:bg-zinc-900">
        <AppLockRow />
      </div>
      <TwoFactorCard adapter={adapter} onChanged={() => void refreshUser()} />
      {policy}
      <PasswordCard />
      <ActiveSessionsCard />
      {access}
    </div>
  );
}
