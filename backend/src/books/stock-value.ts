// What stock is worth, at average cost. Whole numbers of fils and of pieces, no database.

export interface StockState {
  // On the shelf and in open orders together. `unknown` of them have no known cost.
  quantity: number;
  unknown: number;
  // Smallest units, of the pieces whose cost is known.
  value: number;
  // Smallest units for one piece, not rounded. NULL: never had a cost.
  average: number | null;
}

export interface StockStep {
  // What this change is worth. NULL: the cost is not known.
  value: number | null;
  // How many of the moved pieces have no known cost.
  unknown: number;
  // Goods that were sold before they were booked in and turned out dearer or cheaper.
  late: number;
}

export const emptyStock = (): StockState => ({
  quantity: 0,
  unknown: 0,
  value: 0,
  average: null,
});

// Goods in (or a receipt taken back, below zero) at a cost somebody wrote down.
export function stockIn(
  s: StockState,
  quantity: number,
  value: number | null,
): { next: StockState; step: StockStep } {
  if (value === null) {
    const unit = s.average;
    // An item that has a cost keeps it.
    if (unit !== null) return stockIn(s, quantity, Math.round(unit * quantity));
    return {
      next: {
        ...s,
        quantity: s.quantity + quantity,
        unknown: s.unknown + quantity,
      },
      step: { value: null, unknown: quantity, late: 0 },
    };
  }
  const known = s.quantity - s.unknown;
  const nextKnown = known + quantity;
  let worth = s.value + value;
  let late = 0;
  let average = s.average;
  if (quantity > 0 && known < 0) {
    const unit = value / quantity;
    const right =
      nextKnown > 0
        ? Math.round(unit * nextKnown)
        : Math.round((s.average ?? unit) * nextKnown);
    late = worth - right;
    worth = right;
  }
  if (nextKnown === 0) {
    late += worth;
    worth = 0;
    if (quantity > 0) average = value / quantity;
  } else if (nextKnown > 0 && worth >= 0) average = worth / nextKnown;
  return {
    next: {
      quantity: s.quantity + quantity,
      unknown: s.unknown,
      value: worth,
      average,
    },
    step: { value, unknown: 0, late },
  };
}

// Goods out, at the average of this moment. `quantity` is above zero.
export function stockOut(
  s: StockState,
  quantity: number,
): { next: StockState; step: StockStep } {
  const known = s.quantity - s.unknown;
  // Pieces with a cost go first, then those without. Below zero counts at the last average.
  const fromKnown = Math.min(quantity, Math.max(known, 0));
  const fromUnknown = Math.min(quantity - fromKnown, Math.max(s.unknown, 0));
  const below = quantity - fromKnown - fromUnknown;
  if (s.average === null)
    return {
      next: {
        ...s,
        quantity: s.quantity - quantity,
        unknown: s.unknown - quantity,
      },
      step: { value: null, unknown: quantity, late: 0 },
    };
  const taken =
    (fromKnown === known && fromKnown > 0
      ? s.value
      : Math.round(s.average * fromKnown)) + Math.round(s.average * below);
  return {
    next: {
      quantity: s.quantity - quantity,
      unknown: s.unknown - fromUnknown,
      value: s.value - taken,
      average: s.average,
    },
    step: {
      value: fromUnknown === quantity ? null : -taken,
      unknown: fromUnknown,
      late: 0,
    },
  };
}
