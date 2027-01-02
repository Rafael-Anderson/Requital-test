"use client";

import ExpenseForm from "@/components/money/ExpenseForm";
import Frame from "@/components/money/parts";

export default function NewCostPage() {
  return (
    <Frame title="Add a cost" back="/money/costs">
      <ExpenseForm />
    </Frame>
  );
}
