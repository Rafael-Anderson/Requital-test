"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { HOME } from "@/lib/company-sales";
import Frame from "@/components/company/Frame";
import RepeatingForm from "@/components/company/RepeatingForm";

const Form = () => <RepeatingForm company={Number(useSearchParams().get("company")) || null} />;

export default function NewRepeatingPage() {
  return (
    <Frame title="New repeating order" back={`${HOME}/repeating`}>
      <Suspense>
        <Form />
      </Suspense>
    </Frame>
  );
}
