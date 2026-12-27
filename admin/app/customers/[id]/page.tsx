"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Wallet, ClipboardList, Calendar, CalendarClock } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { canOpen, isAdminOrManager } from "@/lib/access";
import { useShopMode } from "@/lib/useShopMode";
import { getCustomer, updateCustomer } from "@/lib/api";
import { normalizePhone } from "@/lib/validators";
import type { CustomerDetail } from "@/lib/types";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import Skeleton, { CardSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import EmptyState from "@/components/ui/EmptyState";
import StatCard from "@/components/ui/StatCard";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import Link from "next/link";
import BackButton from "@/components/ui/BackButton";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import StatusBadge from "@/components/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import { useShopCurrency } from "@/lib/useShopCurrency";
import CustomerTagsCard from "@/components/customers/CustomerTagsCard";
import CustomerNotesCard from "@/components/customers/CustomerNotesCard";
import CustomerConsentCard from "@/components/customers/CustomerConsentCard";
import StoreCreditCard from "@/components/customers/StoreCreditCard";
import LoyaltyCard from "@/components/customers/LoyaltyCard";
import MergeCustomersModal from "@/components/customers/MergeCustomersModal";
import MergeHistoryCard from "@/components/customers/MergeHistoryCard";
import Money from "@/components/Money";
import OtherCurrencies from "@/components/OtherCurrencies";
import PageTitle from "@/components/ui/PageTitle";

// Admin-only, same as the list page — see app/customers/page.tsx.
export default function CustomerDetailPage() {
  const currency = useShopCurrency();
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const customerId = Number(params.id);
  const toast = useToast();
  const mode = useShopMode();
  const isSimple = mode === "simple";

  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [birthday, setBirthday] = useState("");
  const [saving, setSaving] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeTick, setMergeTick] = useState(0);

  useEffect(() => {
    if (!authLoading && user && !canOpen(user, "/customers")) router.replace("/");
  }, [authLoading, user, router]);

  const refresh = useCallback(async () => {
    try {
      const data = await getCustomer(customerId);
      setCustomer(data);
      setName(data.name);
      setPhone(data.phone);
      setEmail(data.email ?? "");
      setBirthday(data.birthday ? data.birthday.slice(0, 10) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load customer");
    }
  }, [customerId]);

  useEffect(() => {
    if (canOpen(user, "/customers")) refresh();
  }, [refresh, user]);

  if (user && !canOpen(user, "/customers")) return null;

  async function handleSave() {
    setSaving(true);
    try {
      await updateCustomer(customerId, {
        name,
        phone,
        email: email || undefined,
        birthday: birthday || undefined,
      });
      toast("Customer updated");
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update customer", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell>
      <BackButton href="/customers" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <PageTitle className="text-2xl font-semibold">{customer?.name ?? "Customer"}</PageTitle>
        {customer && (
          <Link href={`/orders/draft-orders/new?customerId=${customer.id}`}>
            <Button variant="primary">Create order</Button>
          </Link>
        )}
      </div>

      {error && customer && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      {!customer && error ? (
        <LoadFailed
          what="the customer"
          onRetry={() => {
            setError(null);
            void refresh();
          }}
        />
      ) : !customer ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 max-md:gap-2.5">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          {!isSimple && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 max-md:gap-2.5">
              <StatCard label="Orders" value={String(customer.orderCount)} icon={<ClipboardList className="size-4" />} />
              <StatCard
                label="Lifetime Value"
                value={<Money amount={customer.lifetimeValue} currency={currency} />}
                icon={<Wallet className="size-4" />}
                subtext={
                  <>
                    Excludes cancelled orders
                    <OtherCurrencies of={customer.otherCurrencies} />
                  </>
                }
              />
              <StatCard
                label="First Order"
                value={customer.firstOrderDate ? new Date(customer.firstOrderDate).toLocaleDateString() : "-"}
                icon={<Calendar className="size-4" />}
              />
              <StatCard
                label="Last Order"
                value={customer.lastOrderDate ? new Date(customer.lastOrderDate).toLocaleDateString() : "-"}
                icon={<CalendarClock className="size-4" />}
              />
            </div>
          )}

          <Card>
            <h2 className="font-medium mb-4">Contact info</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Input
                label="Phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={(e) => setPhone(normalizePhone(e.target.value))}
              />
              <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              {!isSimple && (
                <Input
                  label="Birthday"
                  type="date"
                  value={birthday}
                  onChange={(e) => setBirthday(e.target.value)}
                />
              )}
            </div>
            <div className="flex justify-end mt-4">
              {canOpen(user, "/customers") && (
                <Button variant="secondary" className="me-2" onClick={() => setMerging(true)}>
                  Merge duplicates
                </Button>
              )}
              <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <CustomerTagsCard customerId={customerId} canEdit={isAdminOrManager(user)} />
            <CustomerConsentCard customerId={customerId} canEdit={isAdminOrManager(user)} />
          </div>
          <StoreCreditCard customerId={customerId} canEdit={isAdminOrManager(user)} />
          <LoyaltyCard customerId={customerId} canEdit={isAdminOrManager(user)} />
          <MergeHistoryCard customerId={customerId} reloadKey={mergeTick} />
          <CustomerNotesCard customerId={customerId} canEdit={isAdminOrManager(user)} />

          <div>
            <h2 className="font-medium mb-3">Order history</h2>
            <Table>
              <THead>
                <tr>
                  <TH>Ref No</TH>
                  <TH>Status</TH>
                  <TH>Type</TH>
                  <TH>Grand Total</TH>
                  <TH>Placed At</TH>
                </tr>
              </THead>
              <TBody>
                {customer.orders.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState title="No orders yet" description="This customer hasn't placed an order." />
                    </td>
                  </tr>
                ) : (
                  customer.orders.map((order) => (
                    <TR key={order.id} className="cursor-pointer" onClick={() => router.push(`/orders/${order.id}`)}>
                      <TD className="font-medium">#{order.shopOrderNumber}</TD>
                      <TD>
                        <StatusBadge status={order.status} />
                      </TD>
                      <TD className="capitalize text-text-muted">{order.orderType ?? "-"}</TD>
                      <TD><Money amount={order.total} currency={order.currency} /></TD>
                      <TD className="text-xs text-text-muted">{new Date(order.createdAt).toLocaleString()}</TD>
                    </TR>
                  ))
                )}
              </TBody>
            </Table>
          </div>
        </div>
      )}
      {merging && customer && (
        <MergeCustomersModal
          primaryId={customerId}
          primaryName={customer.name}
          onClose={() => setMerging(false)}
          onMerged={() => {
            setMerging(false);
            setMergeTick((t) => t + 1);
            void refresh();
          }}
        />
      )}
    </PageShell>
  );
}
