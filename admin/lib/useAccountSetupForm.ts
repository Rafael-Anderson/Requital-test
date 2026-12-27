"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  normalizePhone,
  slugifySubdomain,
  validateEmail,
  validatePassword,
  validatePhone,
  validateRequired,
  validateSubdomain,
} from "@/lib/validators";

// Not a general ISO-3166 list, just the Gulf markets this app targets plus an escape hatch.
export const COUNTRIES = [
  "United Arab Emirates",
  "Saudi Arabia",
  "Qatar",
  "Kuwait",
  "Bahrain",
  "Oman",
  "Other",
] as const;

export const STEP_LABELS = ["You", "Your shop"];

// Which step a field lives on, so a problem found at the end can open the right one.
export const FIELD_STEP: Record<string, number> = {
  firstName: 0,
  email: 0,
  phone: 0,
  password: 0,
  businessName: 1,
  subdomain: 1,
  country: 1,
};

function validateField(field: string, value: string): string | undefined {
  switch (field) {
    case "firstName":
      return validateRequired(value, "First name").message;
    case "email":
      return validateEmail(value).message;
    case "phone":
      return validatePhone(value).message;
    case "password":
      return validatePassword(value).message;
    case "businessName":
      return validateRequired(value, "Shop name").message;
    case "subdomain":
      return validateSubdomain(value).message;
    case "country":
      return validateRequired(value, "Country").message;
    default:
      return undefined;
  }
}

// Sign-up asks only for what a shop cannot exist without. Everything else (address, tax
// number, own domain, branches, how the product form looks) has its place in Settings and a
// sensible start, so it is not asked before the owner has seen the shop.
export function useAccountSetupForm() {
  const router = useRouter();
  const { signup } = useAuth();

  const [firstName, setFirstNameRaw] = useState("");
  const [email, setEmailRaw] = useState("");
  const [phone, setPhoneRaw] = useState("");
  const [password, setPasswordRaw] = useState("");

  const [businessName, setBusinessNameRaw] = useState("");
  const [subdomain, setSubdomainRaw] = useState("");
  // Once the user edits the subdomain field directly, stop overwriting it
  // from businessName — same "auto-fill until touched" convention as any
  // slug picker (e.g. a CMS post-URL field keyed off its title).
  const [subdomainManuallyEdited, setSubdomainManuallyEdited] = useState(false);

  // Default to the primary market this app already assumes elsewhere
  // (currency, timezone, phone normalization are all UAE-scoped today).
  const [country, setCountryRaw] = useState<string>("United Arab Emirates");

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  function commitError(field: string, message: string | undefined) {
    if (!message) {
      setFieldErrors((prev) => {
        if (!(field in prev)) return prev;
        const next = { ...prev };
        delete next[field];
        return next;
      });
      return;
    }
    setFieldErrors((prev) => (prev[field] === message ? prev : { ...prev, [field]: message }));
  }

  function markTouched(field: string) {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }

  // Shared onChange/onBlur pair for every plain string field: onChange only
  // re-validates live once the field has already been touched (an error
  // shouldn't appear before the user's first chance to finish typing/blur).
  function fieldHandlers(field: string, setValue: (v: string) => void) {
    return {
      onChange: (value: string) => {
        setValue(value);
        if (touched[field]) commitError(field, validateField(field, value));
      },
      onBlur: (value: string) => {
        markTouched(field);
        commitError(field, validateField(field, value));
      },
    };
  }

  // Same onChange as fieldHandlers(), but onBlur also normalizes the raw
  // typed value to its stored format before validating, so a local phone number is fine.
  function normalizingHandlers(field: string, setValue: (v: string) => void, normalize: (v: string) => string) {
    return {
      onChange: (value: string) => {
        setValue(value);
        if (touched[field]) commitError(field, validateField(field, value));
      },
      onBlur: (value: string) => {
        const normalized = normalize(value);
        setValue(normalized);
        markTouched(field);
        commitError(field, validateField(field, normalized));
      },
    };
  }

  const firstNameHandlers = fieldHandlers("firstName", setFirstNameRaw);
  const emailHandlers = fieldHandlers("email", setEmailRaw);
  const passwordHandlers = fieldHandlers("password", setPasswordRaw);

  const phoneHandlers = normalizingHandlers("phone", setPhoneRaw, normalizePhone);

  // businessName's own onChange/onBlur, plus (unless the user has directly
  // edited the subdomain field) keeping the subdomain picker's auto-filled
  // value in sync — same handler shape as fieldHandlers() above, just with
  // this one extra side effect.
  const businessNameHandlers = {
    onChange: (value: string) => {
      setBusinessNameRaw(value);
      if (touched.businessName) commitError("businessName", validateField("businessName", value));
      if (!subdomainManuallyEdited) setSubdomainRaw(slugifySubdomain(value));
    },
    onBlur: (value: string) => {
      markTouched("businessName");
      commitError("businessName", validateField("businessName", value));
    },
  };

  const subdomainHandlers = {
    onChange: (value: string) => {
      setSubdomainManuallyEdited(true);
      setSubdomainRaw(value);
      if (touched.subdomain) commitError("subdomain", validateField("subdomain", value));
    },
    onBlur: (value: string) => {
      const normalized = value.trim().toLowerCase();
      setSubdomainRaw(normalized);
      markTouched("subdomain");
      commitError("subdomain", validateField("subdomain", normalized));
    },
  };

  function setCountry(value: string) {
    setCountryRaw(value);
    markTouched("country");
    commitError("country", validateField("country", value));
  }

  const fieldValues: Record<string, string> = {
    firstName,
    email,
    phone,
    password,
    businessName,
    subdomain,
    country,
  };

  // Validates every field on one wizard step, marking them all touched (so
  // inline errors render) and returning just that step's error map — used
  // to gate "Next".
  function validateStep(step: number): Record<string, string> {
    const fields = Object.keys(FIELD_STEP).filter((f) => FIELD_STEP[f] === step);
    const errors: Record<string, string> = {};
    for (const field of fields) {
      const message = validateField(field, fieldValues[field]);
      if (message) errors[field] = message;
    }
    setTouched((prev) => {
      const next = { ...prev };
      for (const field of fields) next[field] = true;
      return next;
    });
    setFieldErrors((prev) => {
      const next = { ...prev };
      for (const field of fields) {
        if (errors[field]) next[field] = errors[field];
        else delete next[field];
      }
      return next;
    });
    return errors;
  }

  function validateAll(): Record<string, string> {
    return { ...validateStep(0), ...validateStep(1) };
  }

  async function handleSubmit(): Promise<{ ok: boolean; errors: Record<string, string> }> {
    const errors = validateAll();
    if (Object.keys(errors).length > 0) {
      setSubmitError(null);
      return { ok: false, errors };
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      await signup({
        name: firstName,
        email,
        password,
        shopName: businessName,
        subdomain,
        phone,
        country,
      });

      return { ok: true, errors: {} };
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to create account");
      return { ok: false, errors: {} };
    } finally {
      setSubmitting(false);
    }
  }

  return {
    router,
    firstName,
    firstNameHandlers,
    email,
    emailHandlers,
    phone,
    phoneHandlers,
    password,
    passwordHandlers,
    businessName,
    businessNameHandlers,
    subdomain,
    subdomainHandlers,
    country,
    setCountry,
    touched,
    fieldErrors,
    submitting,
    submitError,
    validateStep,
    handleSubmit,
  };
}

export type AccountSetupFormState = ReturnType<typeof useAccountSetupForm>;
