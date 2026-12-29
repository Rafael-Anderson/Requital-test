import type { ComponentProps } from "react";
import BaseFrame from "@/components/buying/Frame";
import CompanyTabs from "@/components/company/CompanyTabs";

export { FormError, Hint } from "@/components/buying/Frame";

const tabs = <CompanyTabs />;

// The top of every Company sales page.
export default function Frame(props: Omit<ComponentProps<typeof BaseFrame>, "tabs">) {
  return <BaseFrame {...props} tabs={tabs} />;
}
