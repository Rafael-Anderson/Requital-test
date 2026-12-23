"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Info } from "lucide-react";
import {
  ApiError,
  getWhatsAppOrderConfirmation,
  sendWhatsAppTestConfirmation,
  updateWhatsAppOrderConfirmation,
} from "@/lib/api";
import type { MetaErrorDetails, WhatsAppOrderConfirmationSettings } from "@/lib/types";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import Toggle from "@/components/ui/Toggle";
import Modal from "@/components/ui/Modal";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { MetaErrorDetailsBlock } from "@/components/WhatsAppConnectionResult";
import WhatsAppPermissionGuide, { isPermissionReason } from "@/components/WhatsAppPermissionGuide";

// "Send order confirmation on WhatsApp": the customer gets an approved Meta
// utility template when an order is placed (the same moment as the confirmation
// email). Needs "Notify customers via WhatsApp" on and saved credentials.
export default function WhatsAppOrderConfirmationCard({ hasCredentials }: { hasCredentials: boolean }) {
  const toast = useToast();
  const [cfg, setCfg] = useState<WhatsAppOrderConfirmationSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [languageAr, setLanguageAr] = useState("");
  const [saving, setSaving] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [testNumber, setTestNumber] = useState("");
  const [testLanguage, setTestLanguage] = useState<"en" | "ar">("en");
  const [sendingTest, setSendingTest] = useState(false);
  const [testError, setTestError] = useState<{
    message: string;
    reason: string | null;
    details: MetaErrorDetails | null;
  } | null>(null);
  const latest = useRef(0);

  function apply(c: WhatsAppOrderConfirmationSettings) {
    setCfg(c);
    setEnabled(c.enabled);
    setName(c.templateName ?? "");
    setLanguage(c.templateLanguage ?? "");
    setNameAr(c.templateNameAr ?? "");
    setLanguageAr(c.templateLanguageAr ?? "");
  }

  function load() {
    const req = ++latest.current;
    getWhatsAppOrderConfirmation()
      .then((c) => {
        if (req === latest.current) apply(c);
      })
      .catch((err: unknown) => {
        if (req === latest.current) setLoadError(err instanceof Error ? err.message : "Could not load");
      });
  }

  function refresh() {
    setLoadError(null);
    load();
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const c = await updateWhatsAppOrderConfirmation({
        enabled,
        templateName: name.trim() || null,
        templateLanguage: language.trim() || null,
        templateNameAr: nameAr.trim() || null,
        templateLanguageAr: languageAr.trim() || null,
      });
      apply(c);
      toast("Order confirmation settings saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest() {
    if (!testNumber.trim()) {
      toast("Enter a phone number to send the test to", "error");
      return;
    }
    setSendingTest(true);
    setTestError(null);
    try {
      const r = await sendWhatsAppTestConfirmation(testNumber.trim(), testLanguage);
      toast(`Test confirmation sent (${r.templateName}, ${r.language})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send the test";
      setTestError({
        message,
        reason: err instanceof ApiError ? (err.reason ?? null) : null,
        details: err instanceof ApiError && err.details ? (err.details as MetaErrorDetails) : null,
      });
    } finally {
      setSendingTest(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch {
      toast("Could not copy", "error");
    }
  }

  if (!cfg) {
    return loadError ? (
      <Card>
        <LoadFailed what="WhatsApp order confirmation" onRetry={refresh} />
      </Card>
    ) : (
      <CardSkeleton />
    );
  }

  return (
    <Card className="space-y-4" data-testid="wa-order-confirmation-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Order confirmation on WhatsApp</h3>
          <p className="text-xs text-text-faint mt-1">
            When an order is placed, the customer gets your approved WhatsApp template with the order number, the
            estimated delivery and a button to the order details page.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => setGuideOpen(true)}>
          <Info className="size-3.5" aria-hidden="true" />
          Template setup
        </Button>
      </div>

      {!cfg.customerNotificationsOn && (
        <p role="note" className="text-xs text-amber-800 dark:text-amber-300">
          Turn on &quot;Notify customers via WhatsApp&quot; above first: no customer message is sent while it is off.
        </p>
      )}
      {!hasCredentials && (
        <p role="note" className="text-xs text-amber-800 dark:text-amber-300">
          Save your WhatsApp Business API credentials first.
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-text-secondary dark:text-zinc-300">Send order confirmation on WhatsApp</p>
          <p className="text-xs text-text-faint mt-0.5">Off by default. Create the template and send a test first.</p>
        </div>
        <Toggle checked={enabled} onChange={setEnabled} label="Send order confirmation on WhatsApp" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          label="Template name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={cfg.defaults.templateName}
        />
        <Input
          label="Template language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          placeholder={cfg.defaults.templateLanguage}
        />
        <Input
          label="Arabic template name (optional)"
          value={nameAr}
          onChange={(e) => setNameAr(e.target.value)}
          placeholder="order_confirmation_ar"
        />
        <Input
          label="Arabic template language"
          value={languageAr}
          onChange={(e) => setLanguageAr(e.target.value)}
          placeholder="ar"
        />
      </div>
      <p className="text-xs text-text-faint">
        The Arabic template is used when your store language is Arabic. Leave the names empty to use{" "}
        <code>{cfg.defaults.templateName}</code> in <code>{cfg.defaults.templateLanguage}</code>.
      </p>
      <div className="flex justify-end">
        <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>

      {hasCredentials && (
        <div className="flex flex-wrap items-end gap-2 pt-3 border-t border-gray-200 dark:border-white/10">
          <Input
            label="Send test confirmation to"
            type="tel"
            value={testNumber}
            onChange={(e) => setTestNumber(e.target.value)}
            placeholder="+971501234567"
            wrapperClassName="min-w-0 flex-1"
          />
          <select
            aria-label="Test template language"
            value={testLanguage}
            onChange={(e) => setTestLanguage(e.target.value as "en" | "ar")}
            className="h-9 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-2 text-sm"
          >
            <option value="en">English template</option>
            <option value="ar">Arabic template</option>
          </select>
          <Button variant="secondary" onClick={handleSendTest} disabled={sendingTest} loading={sendingTest}>
            {sendingTest ? "Sending…" : "Send test confirmation"}
          </Button>
        </div>
      )}
      {testError && (
        <div role="alert" data-testid="wa-test-confirmation-error" className="text-sm text-red-700 dark:text-red-300 space-y-1">
          <p>{testError.message}</p>
          {isPermissionReason(testError.reason) && <WhatsAppPermissionGuide />}
          <MetaErrorDetailsBlock details={testError.details} />
        </div>
      )}

      {guideOpen && (
        <Modal
          size="md"
          title="Create the order confirmation template"
          onClose={() => setGuideOpen(false)}
          footer={(requestClose) => (
            <div className="flex justify-end">
              <Button type="button" variant="primary" onClick={requestClose}>
                Close
              </Button>
            </div>
          )}
        >
          <ol className="list-decimal space-y-3 ps-5 text-sm text-text-secondary dark:text-zinc-300" data-testid="wa-template-guide">
            <li>Open WhatsApp Manager &gt; Message templates &gt; Create template.</li>
            <li>
              Category: <strong>{cfg.template.category}</strong>. Name:{" "}
              <code>{name.trim() || cfg.defaults.templateName}</code>. Language:{" "}
              <code>{language.trim() || cfg.defaults.templateLanguage}</code> (English). For an Arabic version, create a
              second template (for example <code>order_confirmation_ar</code>, language Arabic) and enter it above.
            </li>
            <li>
              Header: Text, <code>{cfg.template.header}</code>
            </li>
            <li>
              Body (copy exactly; the three variables are filled in for each order):
              <pre dir="ltr" className="mt-2 whitespace-pre-wrap rounded border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 p-2 text-xs">
                {cfg.template.body}
              </pre>
              <Button type="button" size="sm" variant="secondary" className="mt-1" onClick={() => copy(cfg.template.body)}>
                <Copy className="size-3.5" aria-hidden="true" />
                Copy body
              </Button>
              <p className="mt-1 text-xs text-text-faint">
                Samples for review: {"{{1}}"} Sara, {"{{2}}"} #1001, {"{{3}}"} Sat 19 Dec, 2:00 PM - 4:00 PM.
              </p>
            </li>
            <li>
              Button: Call to action, Visit website, text <code>{cfg.template.buttonText}</code>, URL type{" "}
              <strong>Dynamic</strong>, URL:
              <div className="mt-2 flex items-center gap-2">
                <code dir="ltr" className="min-w-0 flex-1 truncate text-xs rounded border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 px-2 py-1.5" title={cfg.template.buttonUrl}>
                  {cfg.template.buttonUrl}
                </code>
                <Button type="button" size="sm" variant="secondary" onClick={() => copy(cfg.template.buttonUrl.replace(/\{\{1\}\}$/, ""))}>
                  Copy
                </Button>
              </div>
              <p className="mt-1 text-xs text-text-faint">
                Paste the address without {"{{1}}"}; WhatsApp Manager adds the variable. Sample: {cfg.template.buttonUrlExample}
              </p>
            </li>
            <li>Submit the template and wait until its status is Approved (usually minutes, sometimes up to a day).</li>
            <li>Turn on &quot;Send order confirmation on WhatsApp&quot;, Save, and send a test confirmation to your own number.</li>
          </ol>
        </Modal>
      )}
    </Card>
  );
}
