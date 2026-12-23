// F9: the shopper's Google Maps was unavailable, so this delivery order has a
// typed address and no map pin. Shown on the board card (compact) and in the
// order detail (full sentence, matching the packing slip's wording).
export const ADDRESS_UNVERIFIED_MESSAGE = "Address not verified on a map, please confirm with the customer";

// With onConfirm, the full notice is a button that opens the map pin picker
// (the order modal); the saved pin marks the address as verified.
export default function AddressUnverifiedNotice({
  compact = false,
  onConfirm,
}: {
  compact?: boolean;
  onConfirm?: () => void;
}) {
  if (compact) {
    return (
      <span
        title={ADDRESS_UNVERIFIED_MESSAGE}
        className="inline-block rounded-md bg-amber-100 dark:bg-amber-950/50 px-1.5 py-0.5 text-[11px] max-md:text-xs font-medium text-amber-800 dark:text-amber-300"
      >
        Address not verified
      </span>
    );
  }
  if (onConfirm) {
    return (
      <button
        type="button"
        onClick={onConfirm}
        className="mt-2 block text-start text-sm font-medium text-amber-800 dark:text-amber-300 underline decoration-dotted underline-offset-2 hover:decoration-solid"
      >
        {ADDRESS_UNVERIFIED_MESSAGE}. Set it on the map
      </button>
    );
  }
  return (
    <p role="note" className="mt-2 text-sm font-medium text-amber-800 dark:text-amber-300">
      {ADDRESS_UNVERIFIED_MESSAGE}
    </p>
  );
}
