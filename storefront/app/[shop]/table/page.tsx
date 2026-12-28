import { Suspense } from "react";
import { notFound } from "next/navigation";
import TablePage from "@/components/guest/TablePage";
import { privatePage } from "@/lib/i18n/server";
import { msg } from "@/lib/i18n/text";

export const generateMetadata = privatePage(msg("Menu"));

// Only the QR code knows this address: without one there is no page here.
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  if (!(await searchParams).token) notFound();
  return (
    <Suspense>
      <TablePage />
    </Suspense>
  );
}
