"use client";

import { useMemo } from "react";
import TwoFactorCard, { type TwoFactorAdapter } from "@/components/security/TwoFactorCard";
import ActiveSessionsCard, { type SessionsAdapter } from "@/components/security/ActiveSessionsCard";
import {
  endOtherPlatformSessions,
  endPlatformSession,
  listPlatformSessions,
  platformConfirmTwoFactor,
  platformDisableTwoFactor,
  platformRegenerateRecoveryCodes,
  platformStartTwoFactor,
  platformTwoFactorStatus,
} from "@/lib/platform-api";

const SESSIONS: SessionsAdapter = {
  list: async () => (await listPlatformSessions()).map((s) => ({ ...s, id: String(s.id) })),
  end: (id) => endPlatformSession(Number(id)),
  endOthers: async () => ({ revoked: (await endOtherPlatformSessions()).ended }),
};

// Platform tier twin of Settings > Security: the second factor and where this
// admin is signed in.
export default function PlatformSecurityPage() {
  const adapter = useMemo<TwoFactorAdapter>(
    () => ({
      getStatus: platformTwoFactorStatus,
      start: platformStartTwoFactor,
      confirm: platformConfirmTwoFactor,
      disable: platformDisableTwoFactor,
      regenerate: platformRegenerateRecoveryCodes,
    }),
    [],
  );
  return (
    <div className="mx-auto w-full space-y-4 text-slate-900 sm:w-2/3">
      <h1 className="text-xl font-extrabold text-slate-100">Security</h1>
      <TwoFactorCard adapter={adapter} subject="your platform account" />
      <ActiveSessionsCard adapter={SESSIONS} />
    </div>
  );
}
