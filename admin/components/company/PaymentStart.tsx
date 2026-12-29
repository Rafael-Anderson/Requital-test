"use client";

import { useState } from "react";
import { sales, type Company } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import CompanyPayModal from "@/components/company/CompanyPayModal";
import CompanyPicker from "@/components/company/CompanyPicker";
import { smallText } from "@/components/company/parts";

// Who paid, first. Then the payment itself, with the invoices of that company.
export default function PaymentStart({ currency, onClose, onDone }: { currency: string; onClose: () => void; onDone: () => void }) {
  const [id, setId] = useState<number | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const { data } = useLoad(() => (id ? sales.company(id) : Promise.resolve(null)), String(id));
  if (company) return <CompanyPayModal company={company} currency={company.money?.currency ?? currency} unused={company.money?.unused} onClose={onClose} onDone={onDone} />;
  return (
    <Modal
      onClose={onClose}
      size="sm"
      title="Who paid?"
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant="primary" disabled={!id || data?.id !== id} onClick={() => setCompany(data)}>
            Next
          </Button>
        </>
      )}
    >
      <div className="min-h-72 space-y-3">
        <CompanyPicker value={id} onChange={setId} />
        <p className={smallText}>For money that reached your bank or your till. Card payments on the website are written down by themselves.</p>
      </div>
    </Modal>
  );
}
