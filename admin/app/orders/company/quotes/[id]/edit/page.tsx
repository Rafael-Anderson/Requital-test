"use client";

import { useParams } from "next/navigation";
import { HOME, sales } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/company/Frame";
import QuoteForm from "@/components/company/QuoteForm";
import { smallText } from "@/components/company/parts";

export default function EditQuotePage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload } = useLoad(async () => {
    const quote = await sales.quote(id);
    // The people and addresses are a help. Without them the quote can still be written.
    return { quote, company: await sales.company(quote.company.id).catch(() => null) };
  }, String(id));
  return (
    <Frame title={data ? data.quote.number : "Quote"} back={`${HOME}/quotes/${id}`} under={data && <p className={`mt-1 ${smallText}`}>For {data.quote.company.name}</p>}>
      {!data ? (
        error ? <LoadFailed what="this quote" onRetry={reload} /> : <TableSkeleton rows={6} cols={4} />
      ) : data.quote.state === "accepted" || data.quote.state === "cancelled" ? (
        <p className={smallText}>This quote is {data.quote.state}. Open it and make a copy to change something.</p>
      ) : (
        <QuoteForm key={data.quote.updatedAt} quote={data.quote} company={data.company} />
      )}
    </Frame>
  );
}
