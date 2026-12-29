"use client";

import { useState } from "react";
import { buying, type BillPolicy, type BuyingSettings } from "@/lib/buying";
import { useAct, useBasics, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import Frame, { FormError } from "@/components/buying/Frame";
import { HEADING, smallText } from "@/components/buying/parts";

export default function BuyingSettingsPage() {
  const { data, error, reload } = useLoad(buying.settings, "settings");
  return <Frame title="Buying settings">{data ? <Form saved={data} /> : error ? <LoadFailed what="the settings" onRetry={reload} /> : <TableSkeleton rows={4} cols={2} />}</Frame>;
}

const text = (n: number | null) => (n === null ? "" : String(n));

function Form({ saved }: { saved: BuyingSettings }) {
  const shop = useBasics();
  const { act, busy } = useAct();
  const [limit, setLimit] = useState(text(saved.approvalLimit));
  const [over, setOver] = useState(text(saved.overReceivePercent));
  const [policy, setPolicy] = useState<BillPolicy>(saved.billPolicy);
  const [tolerance, setTolerance] = useState(text(saved.priceTolerancePercent));
  const [error, setError] = useState<string | null>(null);
  const currency = saved.approvalCurrency ?? shop?.currency ?? "";

  return (
    <form
      className="max-w-2xl space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const n = (t: string) => (t.trim() === "" ? null : Number(t));
        if ([limit, over, tolerance].some((t) => t.trim() !== "" && !(Number(t) >= 0))) return setError("Use numbers of zero or more.");
        setError(null);
        void act(() => buying.saveSettings({ approvalLimit: n(limit), overReceivePercent: n(over), billPolicy: policy, priceTolerancePercent: n(tolerance) ?? 0 }), "Settings saved");
      }}
    >
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Approval</h2>
        <p className={`mb-3 ${smallText}`}>An order above this amount needs a yes from another admin or manager before it can be sent. Nobody can approve an order they made or asked for. Orders in another currency always need one.</p>
        <div className="max-w-xs">
          <Input label={`Ask for approval above (${currency})`} type="number" min={0} step="any" value={limit} placeholder="Never" onChange={(e) => setLimit(e.target.value)} />
        </div>
      </Card>
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Receiving</h2>
        <p className={`mb-3 ${smallText}`}>Suppliers sometimes send a little more. Say how much extra may be received; it is marked on the receipt. Empty means never more than ordered.</p>
        <div className="max-w-xs">
          <Input label="Accept up to this much more (%)" type="number" min={0} max={100} step="any" value={over} placeholder="Nothing" onChange={(e) => setOver(e.target.value)} />
        </div>
      </Card>
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Checking bills</h2>
        <p className={`mb-3 ${smallText}`}>Every bill is compared with its order. A single item can have its own rule under Items.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="A bill is right when it matches" value={policy} onChange={(e) => setPolicy(e.target.value as BillPolicy)}>
            <option value="received">What was received</option>
            <option value="ordered">What was ordered</option>
          </Select>
          <Input label="Price may differ by (%)" type="number" min={0} max={100} step="any" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
        </div>
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex">
        <Button type="submit" variant="primary" loading={busy}>
          Save settings
        </Button>
      </ActionBar>
    </form>
  );
}
