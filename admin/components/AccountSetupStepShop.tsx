"use client";

import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import FieldErrorMessage from "@/components/ui/FieldErrorMessage";
import { COUNTRIES, type AccountSetupFormState } from "@/lib/useAccountSetupForm";

const SUBDOMAIN_SUFFIX = ".requital.io";

export default function AccountSetupStepShop({
  form,
  registerFieldRef,
}: {
  form: AccountSetupFormState;
  registerFieldRef: (field: string) => (el: HTMLElement | null) => void;
}) {
  const addressError = form.touched.subdomain ? form.fieldErrors.subdomain : undefined;
  return (
    <div className="space-y-4">
      <Input
        ref={registerFieldRef("businessName")}
        label="Shop name"
        required
        autoComplete="organization"
        value={form.businessName}
        onChange={(e) => form.businessNameHandlers.onChange(e.target.value)}
        onBlur={(e) => form.businessNameHandlers.onBlur(e.target.value)}
        error={form.touched.businessName ? form.fieldErrors.businessName : undefined}
      />
      <div>
        <label htmlFor="shop-web-address" className="mb-1.5 block text-sm font-medium text-text-secondary dark:text-zinc-400">
          Web address
        </label>
        <div
          className={`flex h-9 w-full overflow-hidden rounded-lg border shadow-sm shadow-black/5 transition-shadow focus-within:ring-[3px] max-md:h-12 ${
            addressError
              ? "border-red-400 dark:border-red-700 focus-within:border-red-400 focus-within:ring-red-500/20"
              : "border-border dark:border-white/15 focus-within:border-accent focus-within:ring-accent/20"
          }`}
        >
          <input
            id="shop-web-address"
            ref={registerFieldRef("subdomain")}
            type="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={form.subdomain}
            onChange={(e) => form.subdomainHandlers.onChange(e.target.value)}
            onBlur={(e) => form.subdomainHandlers.onBlur(e.target.value)}
            aria-invalid={!!addressError}
            aria-describedby="shop-web-address-note"
            className="h-full min-w-0 flex-1 border-0 bg-surface px-3 text-sm outline-none dark:bg-zinc-900"
          />
          <span className="flex shrink-0 items-center border-s border-border bg-zinc-100 px-3 text-sm text-text-muted dark:border-white/15 dark:bg-zinc-800 dark:text-zinc-400">
            {SUBDOMAIN_SUFFIX}
          </span>
        </div>
        {addressError ? (
          <FieldErrorMessage message={addressError} />
        ) : (
          <p id="shop-web-address-note" className="mt-1.5 text-sm text-text-muted dark:text-zinc-400">
            Where customers find your shop. You can connect your own domain later.
          </p>
        )}
      </div>
      <Select
        ref={registerFieldRef("country")}
        label="Country"
        required
        value={form.country}
        onChange={(e) => form.setCountry(e.target.value)}
        error={form.touched.country ? form.fieldErrors.country : undefined}
      >
        {COUNTRIES.map((country) => (
          <option key={country} value={country}>
            {country}
          </option>
        ))}
      </Select>
      <p className="text-sm text-text-muted dark:text-zinc-400">This sets your delivery areas. It cannot be changed later.</p>
    </div>
  );
}
