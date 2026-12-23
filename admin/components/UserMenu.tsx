"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme";
import { useToast } from "@/components/ui/Toast";
import { useMuteOrderSound } from "@/lib/notification-sound";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Toggle from "@/components/ui/Toggle";
import Sheet from "@/components/ui/Sheet";
import { usePhone } from "@/lib/usePhone";
import ChangePasswordModal from "./ChangePasswordModal";

export default function UserMenu() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const { isDark, setTheme } = useTheme();
  const { muted, setMuted } = useMuteOrderSound();
  const [open, setOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const phone = usePhone();

  useEffect(() => {
    // The phone sheet closes itself; its taps land outside this element.
    if (!open || phone) return;
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open, phone]);

  if (!user) return null;
  const initial = (user.name || user.email || "?").charAt(0).toUpperCase();

  const items = (
    <>
      <div className="px-3.5 py-2.5 border-b border-border dark:border-white/10">
        <p className="text-xs font-medium text-text-faint uppercase tracking-wide mb-1.5">Language</p>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between rounded px-1.5 py-1 text-sm">
            <span>🇬🇧 English</span>
            <Check className="size-3.5 text-accent-text dark:text-accent" />
          </div>
          <div className="flex items-center justify-between rounded px-1.5 py-1 text-sm text-text-faint cursor-not-allowed">
            <span>🇦🇪 Arabic</span>
            <span className="text-xs">Coming soon</span>
          </div>
        </div>
      </div>

      <div className="px-3.5 py-2.5 border-b border-border dark:border-white/10">
        <p className="text-xs font-medium text-text-faint uppercase tracking-wide mb-1.5">Theme</p>
        <SegmentedToggle
          value={isDark ? "dark" : "light"}
          onChange={(v) => setTheme(v === "dark")}
          options={[
            { value: "light", label: "☀️ Light" },
            { value: "dark", label: "🌙 Dark" },
          ]}
        />
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border dark:border-white/10">
        <span className="text-sm">🔔 New order sound</span>
        <Toggle checked={!muted} onChange={(checked) => setMuted(!checked)} />
      </div>

      <Link
        href="/settings/security"
        role="menuitem"
        onClick={() => setOpen(false)}
        className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
      >
        <ShieldCheck className="size-3.5" />
        Security
      </Link>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          setChangingPassword(true);
        }}
        className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
      >
        <KeyRound className="size-3.5" />
        Change password
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          void logout().catch(() => toast("No connection. You are still signed in", "error"));
        }}
        className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
      >
        <LogOut className="size-3.5" />
        Sign out
      </button>
    </>
  );

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group flex items-center justify-center rounded-full cursor-pointer max-md:size-11 md:relative md:before:absolute md:before:-inset-1 md:before:content-['']"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Your account"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-text-primary text-sm font-semibold text-white transition-opacity group-hover:opacity-90 dark:bg-white dark:text-black">{initial}</span>
      </button>

      {open && phone && (
        <Sheet title={user.name || user.email || "Account"} subtitle={user.shopName} onClose={() => setOpen(false)}>
          <div className="pb-4 [&>*]:min-h-[52px] [&>*]:px-1 [&_[role=menuitem]]:text-base [&_svg]:size-5">{items}</div>
        </Sheet>
      )}
      {open && !phone && (
        <div
          role="menu"
          className="absolute end-0 top-full mt-2 w-64 rounded-lg border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 shadow-lg shadow-black/10 py-1.5 z-50"
        >
          <div className="px-3.5 py-2.5 border-b border-border dark:border-white/10">
            <p className="text-sm font-medium truncate">{user.name}</p>
            {user.shopName && <p className="text-xs text-text-muted truncate">{user.shopName}</p>}
          </div>

          {items}
        </div>
      )}

      {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
    </div>
  );
}
