"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Printer, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import AppLoading from "@/components/AppLoading";
import { CARD, MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { RoundButton } from "@/components/pos/parts";
import { BranchSheet, PosNotReady, usePosStart } from "@/components/pos/TillApp";
import { Page } from "@/components/pos/TillPages";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import { codesHtml } from "@/lib/pos-codes";
import type { PosCodes } from "@/lib/pos-types";
import { printHtml } from "@/lib/print-html";

/** The codes guests scan, and the addresses of the kiosk and the booking page. */
export default function CodesPage() {
  const router = useRouter();
  const { start, problem, outletId, choose, retry } = usePosStart();
  const [codes, setCodes] = useState<PosCodes | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (!outletId) return;
    let live = true;
    pos
      .codes(outletId)
      .then((c) => {
        if (!live) return;
        setCodes(c);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [outletId, turn]);
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  const print = (list: PosCodes["tables"]) =>
    codes &&
    void printHtml(codesHtml(start.shopName, list.map((t) => ({ title: `Table ${t.name}`, url: t.url! })), codes.says)).catch(() => toast("The codes could not be opened. Try again.", "error"));
  async function renew(what: string, work: () => Promise<PosCodes>) {
    if (!(await confirmDialog({ title: `New code for ${what}?`, message: "The code that is printed or open now stops working at once.", confirmLabel: "Make a new code", destructive: true }))) return;
    setBusy(true);
    try {
      setCodes(await work());
      toast("Done. Print the new code.");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => toast("Link copied"), () => toast("Could not copy. Open the page and copy it there.", "error"));
  const place = (title: string, about: string, url: string, onNew?: () => void) => (
    <section className={`${CARD} p-4`}>
      <h2 className={`text-lg font-bold ${TITLE}`}>{title}</h2>
      <p className={`mt-0.5 text-[15px] ${SOFT}`}>{about}</p>
      <div className="mt-3 flex items-center gap-4">
        <QRCodeSVG value={url} size={112} marginSize={2} className="shrink-0 rounded-[10px]" title={title} />
        <div className="min-w-0 flex-1 space-y-2">
          <a href={url} target="_blank" rel="noreferrer" className={PLAIN}>
            <ExternalLink className="size-5" aria-hidden="true" />
            Open
          </a>
          <button type="button" onClick={() => void copy(url)} className={PLAIN}>
            <Copy className="size-5" aria-hidden="true" />
            Copy the link
          </button>
          {onNew && (
            <button type="button" disabled={busy} onClick={onNew} className={PLAIN}>
              <RefreshCw className="size-5" aria-hidden="true" />
              New code
            </button>
          )}
        </div>
      </div>
    </section>
  );
  return (
    <Page title="QR codes" back={{ label: "Back to the till", href: "/pos" }}>
      {!outletId ? (
        <BranchSheet start={start} now={null} onPick={choose} onClose={() => router.push("/")} />
      ) : failed ? (
        <div className="space-y-3 py-10 text-center">
          <p className={`text-base ${SOFT}`}>The codes could not be loaded.</p>
          <button type="button" onClick={() => setTurn((t) => t + 1)} className={PLAIN}>
            Try again
          </button>
        </div>
      ) : !codes ? (
        <div className="h-96 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the codes" />
      ) : (
        <div className="space-y-4">
          <p className={`text-[15px] ${SOFT}`}>
            What guests can do with them is chosen in{" "}
            <Link href="/settings/selling/point-of-sale" className="font-semibold text-accent-text underline dark:text-brand-mint">
              the settings
            </Link>
            . A code works for its own table only.
          </p>
          <section className={`${CARD} p-4`}>
            <h2 className={`text-lg font-bold ${TITLE}`}>Tables</h2>
            {codes.tables.length === 0 ? (
              <p className={`mt-1 text-[15px] ${SOFT}`}>There are no tables yet. Draw them first.</p>
            ) : (
              <>
                <button type="button" onClick={() => print(codes.tables)} className={`${MAIN} my-3`}>
                  <Printer className="size-5" aria-hidden="true" />
                  Print all codes
                </button>
                <ul className="divide-y divide-border-light dark:divide-white/5">
                  {codes.tables.map((t) => (
                    <li key={t.id} className="flex items-center gap-1 py-2">
                      <QRCodeSVG value={t.url!} size={64} marginSize={1} className="me-3 shrink-0 rounded-[8px]" title={`Code of table ${t.name}`} />
                      <span className={`min-w-0 flex-1 truncate text-lg font-bold ${TITLE}`}>{t.name}</span>
                      <RoundButton label={`Print table ${t.name}`} icon={Printer} onClick={() => print([t])} />
                      <RoundButton label={`Copy the link of table ${t.name}`} icon={Copy} onClick={() => void copy(t.url!)} />
                      <RoundButton label={`New code for table ${t.name}`} icon={RefreshCw} disabled={busy} onClick={() => void renew(`table ${t.name}`, () => pos.newTableCode(t.id))} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          {codes.kiosk && place("Kiosk", "Open this on the tablet guests order at. Leave it on the screen all day.", codes.kiosk, () => void renew("the kiosk", () => pos.newKioskCode(outletId)))}
          {place("Table booking", "Put this link on your website, in Google Maps or on Instagram.", codes.booking)}
        </div>
      )}
    </Page>
  );
}
