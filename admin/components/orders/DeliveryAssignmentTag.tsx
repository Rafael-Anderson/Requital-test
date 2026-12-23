import { Bike, Truck } from "lucide-react";
import { CHIP } from "@/components/channels/ChannelBadges";
import { assignmentTag } from "@/lib/delivery-assignment";
import type { DeliveryAssignment } from "@/lib/types";

const TONE = {
  ...CHIP,
  neutral: "bg-neutral-chip-bg text-text-secondary dark:bg-zinc-800 dark:text-zinc-300",
};

// Who is taking the order out, as a compact pill next to the source tag:
// "Awaiting rider", "Rider: Omar · On the way", "Driver: Rashid · On the way".
// Same shape as OrderSourceTag (logical spacing, single line, a long name is
// cut with an ellipsis and shown whole on hover).
export default function DeliveryAssignmentTag({
  assignment,
  className = "",
}: {
  assignment: DeliveryAssignment | null | undefined;
  className?: string;
}) {
  const tag = assignmentTag(assignment);
  if (!tag) return null;
  const Icon = tag.icon === "driver" ? Truck : Bike;
  return (
    <span
      data-testid="delivery-assignment-tag"
      title={tag.title}
      aria-label={tag.title}
      className={`inline-flex w-fit min-w-0 max-w-[14rem] shrink items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold leading-4 ${TONE[tag.tone]} ${className}`}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{tag.text}</span>
    </span>
  );
}
