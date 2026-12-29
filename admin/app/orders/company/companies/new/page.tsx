"use client";

import { useRouter } from "next/navigation";
import { HOME } from "@/lib/company-sales";
import CompanyForm from "@/components/company/CompanyForm";
import Frame from "@/components/company/Frame";

export default function NewCompanyPage() {
  const router = useRouter();
  return (
    <Frame title="Add a company" back={`${HOME}/companies`}>
      <CompanyForm onSaved={(c) => router.push(`${HOME}/companies/${c.id}`)} />
    </Frame>
  );
}
