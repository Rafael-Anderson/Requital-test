"use client";

import { useParams, useRouter } from "next/navigation";
import { HOME, sales } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CompanyForm from "@/components/company/CompanyForm";
import Frame from "@/components/company/Frame";

export default function EditCompanyPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { data, error, reload } = useLoad(() => sales.company(id), String(id));
  const back = `${HOME}/companies/${id}`;
  return (
    <Frame title={data ? `Change ${data.name}` : "Change"} back={back}>
      {data ? <CompanyForm company={data} onSaved={() => router.push(back)} /> : error ? <LoadFailed what="this company" onRetry={reload} /> : <TableSkeleton rows={5} cols={2} />}
    </Frame>
  );
}
