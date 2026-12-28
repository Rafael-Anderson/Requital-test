import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import BookTable from "@/components/guest/BookTable";
import { getBookingInfo, HttpError } from "@/lib/api";
import { textFor } from "@/lib/i18n/server";
import { NOINDEX_METADATA } from "@/lib/noindex";

type Props = { params: Promise<{ shop: string }>; searchParams: Promise<{ token?: string | string[] }> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const title = textFor((await params).shop)("Book a table");
  return (await searchParams).token ? { ...NOINDEX_METADATA, title } : { title };
}

// A shop that takes no bookings has no such page. Somebody who booked before still sees theirs.
export default async function Page({ params, searchParams }: Props) {
  const { shop } = await params;
  const info = await getBookingInfo(shop).catch((err) => {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  });
  if (!info && !(await searchParams).token) notFound();
  return (
    <Suspense>
      <BookTable info={info} />
    </Suspense>
  );
}
