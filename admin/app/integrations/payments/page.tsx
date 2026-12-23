"use client";

import { useEffect, useState } from "react";
import { API_URL, ApiError, getPaymentSettings, getShop, stripeTestConnection, updatePaymentProvider } from "@/lib/api";
import { credentialProblems } from "@/lib/credential-validation";
import WebhookUrlCard from "@/components/WebhookUrlCard";
import { stripeBlockedForCurrency } from "@/lib/blocked-gateway-currencies";
import StripeCurrencyNotice from "@/components/StripeCurrencyNotice";
import NomodExtras from "@/components/NomodExtras";
import PaymentGuideModal from "@/components/PaymentGuideModal";
import { useAuth } from "@/lib/auth-context";
import {
  CARD_PROCESSOR_PROVIDERS,
  COMING_SOON_PAYMENT_PROVIDERS,
  PAYMENT_PROVIDER_LABELS,
  PROVIDER_CREDENTIAL_FIELDS,
  type PaymentGatewayProvider,
  type PaymentProviderSettings,
} from "@/lib/types";
import Card from "@/components/ui/Card";
import CardGrid, { CARD_SPAN_FULL } from "@/components/ui/CardGrid";
import SecretField from "@/components/ui/SecretField";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Toggle from "@/components/ui/Toggle";
import { CardSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";

const INDEPENDENT_PROVIDERS: PaymentGatewayProvider[] = ["paypal", "tabby", "tamara"];

// Plain yes/no credential settings, shown as a switch.
const BOOLEAN_FIELDS = new Set(["allowPartialRefunds", "promoOnProduct", "promoOnCart"]);
// Switches that read as on while nothing is saved yet.
const DEFAULT_ON_FIELDS = new Set(["promoOnProduct", "promoOnCart"]);

// Only relevant once a shop has saved its own Stripe secretKey — the
// platform-wide /payments/webhook/stripe route (no shopId) keeps working
// for everyone else. Pointing Stripe's own Dashboard webhook config at
// *this* URL is what lets PaymentsService resolve this shop's webhookSecret
// before verifying, instead of the platform's — see backend
// stripe-payment.provider.ts.
function StripeWebhookInstructions({ shopId }: { shopId: number }) {
  const url = `${API_URL}/payments/webhook/stripe/${shopId}`;
  return (
    <WebhookUrlCard provider="Stripe" url={url}>
      Using your own Stripe account? Add this URL as a webhook endpoint in your Stripe Dashboard (Developers →
      Webhooks), then copy the signing secret Stripe gives you (it starts with whsec_) into the Webhook Secret field
      above.
    </WebhookUrlCard>
  );
}

// Shopify-style bring-your-own-keys: the merchant's own API credentials,
// entered here and stored encrypted — not a global platform credential, and
// not Dukany's "install a provider app" model. See backend
// PaymentSettingsService for the exclusivity enforcement (this UI making
// the choice a radio, not two toggles, is a UX nicety on top of that real
// server-side check — a direct API call is blocked there regardless of
// what this page does). Each field is a write-only SecretField — once
// saved, only the masked value is ever shown again, behind a Replace button.
function CredentialFields({
  provider,
  values,
  maskedCredentials,
  publicValues,
  onChange,
  errors,
}: {
  provider: PaymentGatewayProvider;
  values: Record<string, string>;
  maskedCredentials: Record<string, string> | null;
  // Plain (non-secret) settings as saved; a secret is never in here.
  publicValues?: Record<string, string>;
  onChange: (key: string, value: string) => void;
  // Per-field problems (client-side checks or the server's fieldErrors).
  errors?: Record<string, string>;
}) {
  const dashboard = PAYMENT_PROVIDER_LABELS[provider];
  return (
    <div className="space-y-3">
      {PROVIDER_CREDENTIAL_FIELDS[provider].map((field) => {
        if (field.secret === false) {
          const current = values[field.key] ?? publicValues?.[field.key] ?? "";
          // Yes/no settings. The Tabby banner switches are on until turned off.
          if (BOOLEAN_FIELDS.has(field.key)) {
            const checked = DEFAULT_ON_FIELDS.has(field.key) ? current !== "false" : current === "true";
            return (
              <div key={field.key} className="flex items-center justify-between gap-3">
                <span className="text-[13px] font-medium text-text-secondary dark:text-zinc-400">{field.label}</span>
                <Toggle
                  checked={checked}
                  onChange={(next) => onChange(field.key, next ? "true" : "false")}
                  label={field.label}
                />
              </div>
            );
          }
          return (
            <Input
              key={field.key}
              label={field.label}
              value={current}
              onChange={(e) => onChange(field.key, e.target.value)}
            />
          );
        }
        return (
          <SecretField
            key={field.key}
            label={field.label}
            masked={maskedCredentials?.[field.key] ?? null}
            value={values[field.key] ?? ""}
            onChange={(value) => onChange(field.key, value)}
            placeholder={`Paste from your ${dashboard} dashboard`}
            hint={`Paste from your ${dashboard} dashboard.`}
            error={errors?.[field.key]}
          />
        );
      })}
    </div>
  );
}

// Shown while the provider is refusing the shop's saved keys: the storefront has
// stopped offering card payment until they work again.
function CredentialsRejectedBanner({ provider, since }: { provider: PaymentGatewayProvider; since: string | null }) {
  const label = PAYMENT_PROVIDER_LABELS[provider];
  const keyName = provider === "stripe" ? "secret key" : "API key";
  const when = since
    ? new Date(since).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
    >
      <p className="font-semibold">
        Your {label} {keyName} was rejected{when ? ` on ${when}` : ""}. Card payments are paused.
      </p>
      <p className="mt-1 text-xs">Update your key and press Test connection.</p>
    </div>
  );
}

export default function PaymentIntegrationsPage() {
  const toast = useToast();
  const { user } = useAuth();
  const [settings, setSettings] = useState<PaymentProviderSettings[] | null>(null);
  // Only for the Stripe currency warning below; a failed read means no warning.
  const [shopCurrency, setShopCurrency] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getShop()
      .then((s) => {
        if (live) setShopCurrency(s.currency);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const [cardProcessor, setCardProcessor] = useState<PaymentGatewayProvider>("stripe");
  const [cardCredentials, setCardCredentials] = useState<Record<string, string>>({});
  const [savingCard, setSavingCard] = useState(false);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [testingCard, setTestingCard] = useState(false);
  const [cardTest, setCardTest] = useState<{ ok: boolean; message: string } | null>(null);

  const [independentCredentials, setIndependentCredentials] = useState<
    Record<string, Record<string, string>>
  >({});
  const [independentEnabled, setIndependentEnabled] = useState<Record<string, boolean>>({});
  const [savingProvider, setSavingProvider] = useState<string | null>(null);

  const [codEnabled, setCodEnabled] = useState(false);
  const [savingCod, setSavingCod] = useState(false);

  async function refresh() {
    const rows = await getPaymentSettings();
    setSettings(rows);
    const activeCardProcessor = rows.find((r) => r.isCardProcessor && r.enabled);
    setCardProcessor((activeCardProcessor?.provider as PaymentGatewayProvider) ?? "stripe");
    setCardCredentials({});
    setCardErrors({});

    const nextEnabled: Record<string, boolean> = {};
    for (const provider of INDEPENDENT_PROVIDERS) {
      nextEnabled[provider] = rows.find((r) => r.provider === provider)?.enabled ?? false;
    }
    setIndependentEnabled(nextEnabled);
    setIndependentCredentials({});

    setCodEnabled(rows.find((r) => r.provider === "cod")?.enabled ?? false);
  }

  // A failed first load ends in an error with Try again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    refresh().then(
      () => {
        if (live) setLoadError(null);
      },
      (err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load payment settings");
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  function rowFor(provider: string) {
    return settings?.find((r) => r.provider === provider) ?? null;
  }

  // This shop's own webhook address for a provider's setup guide (null = none yet).
  function guideWebhookUrl(provider: string): string | null {
    if (provider === "nomod") {
      const path = rowFor("nomod")?.webhookPath;
      return path ? `${API_URL}${path}` : null;
    }
    if (!user) return null;
    if (provider === "stripe") return `${API_URL}/payments/webhook/stripe/${user.shopId}`;
    if (provider === "paypal") return `${API_URL}/payments/webhook/paypal/${user.shopId}`;
    return null;
  }

  async function handleSaveCardProcessor() {
    const problems = credentialProblems(cardProcessor, cardCredentials);
    setCardErrors(problems);
    if (Object.keys(problems).length > 0) {
      toast("Fix the highlighted fields before saving", "error");
      return;
    }
    setSavingCard(true);
    setCardTest(null);
    try {
      const currentlyActive = settings?.find((r) => r.isCardProcessor && r.enabled)?.provider;
      // The exclusivity rule (PaymentSettingsService) rejects enabling one
      // card processor while the other is still active, rather than
      // auto-disabling it — so switching from the UI means disabling the
      // old one first, then enabling the new one, as two calls. Direct API
      // callers still hit the real check regardless of this UI sequencing.
      if (currentlyActive && currentlyActive !== cardProcessor) {
        await updatePaymentProvider(currentlyActive, { enabled: false });
      }
      const credentials = Object.keys(cardCredentials).length > 0 ? cardCredentials : undefined;
      const rows = await updatePaymentProvider(cardProcessor, { enabled: true, ...(credentials && { credentials }) });
      toast(`${PAYMENT_PROVIDER_LABELS[cardProcessor]} is now your card processor`);
      // Saving new keys runs Test connection on the server; show what it said.
      const test = rows?.find?.((r) => r.provider === cardProcessor)?.connectionTest;
      if (test) {
        setCardTest(test);
        toast(test.message, test.ok ? undefined : "error");
      }
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setCardErrors(err.fieldErrors);
      toast(err instanceof Error ? err.message : "Failed to save card processor", "error");
    } finally {
      setSavingCard(false);
    }
  }

  async function handleTestStripe() {
    setTestingCard(true);
    setCardTest(null);
    try {
      setCardTest(await stripeTestConnection());
    } catch (err) {
      setCardTest({ ok: false, message: err instanceof Error ? err.message : "The test could not run." });
    } finally {
      setTestingCard(false);
      // The test clears (or sets) the "key rejected" banner.
      refresh().catch(() => undefined);
    }
  }

  async function handleSaveIndependent(provider: PaymentGatewayProvider) {
    setSavingProvider(provider);
    try {
      const credentials = independentCredentials[provider];
      const hasNewCredentials = credentials && Object.keys(credentials).length > 0;
      await updatePaymentProvider(provider, {
        enabled: independentEnabled[provider] ?? false,
        ...(hasNewCredentials && { credentials }),
      });
      toast(`${PAYMENT_PROVIDER_LABELS[provider]} saved`);
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : `Failed to save ${PAYMENT_PROVIDER_LABELS[provider]}`, "error");
    } finally {
      setSavingProvider(null);
    }
  }

  async function handleToggleCod(next: boolean) {
    setSavingCod(true);
    try {
      await updatePaymentProvider("cod", { enabled: next });
      setCodEnabled(next);
      toast("Cash on Delivery updated");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update Cash on Delivery", "error");
    } finally {
      setSavingCod(false);
    }
  }

  if (!settings) {
    return (
      <PageShell variant="wide">
        <CardGrid>
          {loadError ? (
            <Card className={CARD_SPAN_FULL}>
              <LoadFailed
                what="payment settings"
                onRetry={() => {
                  setLoadError(null);
                  setReloadKey((k) => k + 1);
                }}
              />
            </Card>
          ) : (
            <>
              <CardSkeleton />
              <CardSkeleton />
            </>
          )}
        </CardGrid>
      </PageShell>
    );
  }

  return (
    <PageShell variant="wide">
      <CardGrid>
      <Card className="space-y-4">
        <div>
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Card processing</h3>
          <p className="text-xs text-text-faint mt-1">
            Choose one. Nomod and Stripe can&apos;t both be active at the same time.
          </p>
        </div>
        <div className="space-y-2">
          {/* telr/paytabs (2026-08-22) are display-only "Coming soon" rows —
              real UAE gateways with backend stub plumbing but no admin UI
              at all until now — never real, submittable card-processor
              options, so this list is loosely typed rather than widening
              CARD_PROCESSOR_PROVIDERS/PaymentGatewayProvider itself. */}
          {([...CARD_PROCESSOR_PROVIDERS, "telr", "paytabs"] as string[]).map((provider) => {
            // Nomod is behind a platform grant: until the shop has it, it stays a
            // "Coming soon" row like Telr and PayTabs.
            const comingSoon =
              COMING_SOON_PAYMENT_PROVIDERS.includes(provider) ||
              (provider === "nomod" && rowFor("nomod")?.available !== true);
            return (
              <label
                key={provider}
                className={`flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors ${
                  comingSoon
                    ? "border-border dark:border-white/15 text-text-faint cursor-not-allowed"
                    : `cursor-pointer ${
                        cardProcessor === provider
                          ? "border-black/40 dark:border-white/40 bg-black/[0.02] dark:bg-white/[0.03]"
                          : "border-border dark:border-white/15 hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                      }`
                }`}
              >
                <input
                  type="radio"
                  name="cardProcessor"
                  className="accent-black dark:accent-white shrink-0"
                  checked={cardProcessor === provider}
                  disabled={comingSoon}
                  onChange={() => {
                    if (!comingSoon) setCardProcessor(provider as PaymentGatewayProvider);
                  }}
                />
                <span className="font-medium">{PAYMENT_PROVIDER_LABELS[provider]}</span>
                {comingSoon ? (
                  <span className="ms-auto text-xs">Coming soon</span>
                ) : (
                  rowFor(provider)?.enabled && (
                    <span className="ms-auto text-xs text-green-600 dark:text-green-400 font-medium">Active</span>
                  )
                )}
              </label>
            );
          })}
        </div>
        {rowFor(cardProcessor)?.credentialStatus === "rejected" && (
          <CredentialsRejectedBanner
            provider={cardProcessor}
            since={rowFor(cardProcessor)?.credentialStatusAt ?? null}
          />
        )}
        <CredentialFields
          provider={cardProcessor}
          errors={cardErrors}
          values={cardCredentials}
          maskedCredentials={rowFor(cardProcessor)?.maskedCredentials ?? null}
          publicValues={rowFor(cardProcessor)?.publicValues}
          onChange={(key, value) => {
            setCardCredentials((prev) => ({ ...prev, [key]: value }));
            setCardErrors((prev) => {
              if (!prev[key]) return prev;
              const next = { ...prev };
              delete next[key];
              return next;
            });
          }}
        />
        {cardProcessor === "stripe" && stripeBlockedForCurrency(shopCurrency) && <StripeCurrencyNotice />}
        <div className="flex items-center justify-between gap-3 max-md:flex-col max-md:items-stretch">
          <div className="flex flex-wrap items-center gap-3">
            {(cardProcessor === "nomod" || cardProcessor === "stripe") && (
              <PaymentGuideModal guide={cardProcessor} webhookUrl={guideWebhookUrl(cardProcessor)} />
            )}
            {cardProcessor === "stripe" && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={testingCard}
                disabled={!rowFor("stripe")?.maskedCredentials?.secretKey}
                onClick={handleTestStripe}
              >
                Test connection
              </Button>
            )}
            {cardTest && (
              <span role="status" className={`text-xs ${cardTest.ok ? "text-green-600 dark:text-green-400" : "text-red-600"}`}>
                {cardTest.message}
              </span>
            )}
          </div>
          <Button variant="primary" onClick={handleSaveCardProcessor} disabled={savingCard}>
            {savingCard ? "Saving…" : "Save card processor"}
          </Button>
        </div>
      </Card>

      {cardProcessor === "stripe" && user && <StripeWebhookInstructions shopId={user.shopId} />}
      {cardProcessor === "nomod" && (
        <NomodExtras
          webhookPath={rowFor("nomod")?.webhookPath}
          hasApiKey={!!rowFor("nomod")?.maskedCredentials?.apiKey}
          onChanged={() => setReloadKey((k) => k + 1)}
        />
      )}

      {INDEPENDENT_PROVIDERS.map((provider) => (
        <Card key={provider} className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">{PAYMENT_PROVIDER_LABELS[provider]}</h3>
              <p className="text-xs text-text-faint mt-1">Independent of card processing, enable it on its own.</p>
            </div>
            <Toggle
              checked={independentEnabled[provider] ?? false}
              onChange={(checked) => setIndependentEnabled((prev) => ({ ...prev, [provider]: checked }))}
              tooltip={`Makes ${PAYMENT_PROVIDER_LABELS[provider]} available as a payment option at checkout.`}
            />
          </div>
          <CredentialFields
            provider={provider}
            values={independentCredentials[provider] ?? {}}
            maskedCredentials={rowFor(provider)?.maskedCredentials ?? null}
            publicValues={rowFor(provider)?.publicValues}
            onChange={(key, value) =>
              setIndependentCredentials((prev) => ({
                ...prev,
                [provider]: { ...prev[provider], [key]: value },
              }))
            }
          />
          <div className="flex items-center justify-between gap-3">
            <PaymentGuideModal guide={provider} webhookUrl={guideWebhookUrl(provider)} />
            <Button
              variant="primary"
              onClick={() => handleSaveIndependent(provider)}
              disabled={savingProvider === provider}
            >
              {savingProvider === provider ? "Saving…" : "Save"}
            </Button>
          </div>
        </Card>
      ))}

      <Card>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Cash on Delivery</h3>
            <p className="text-xs text-text-faint mt-1">
              No API key needed, just a visibility toggle. Sets both delivery and pickup Cash on Delivery
              together (see Outlets for finer per-context control).
            </p>
          </div>
          <Toggle checked={codEnabled} onChange={handleToggleCod} disabled={savingCod} />
        </div>
        <div className="mt-3">
          <PaymentGuideModal guide="cod" buttonLabel="How it works" />
        </div>
      </Card>
      </CardGrid>
    </PageShell>
  );
}
