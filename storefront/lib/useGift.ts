"use client";

import { useEffect, useState } from "react";
import { listMyRecipients } from "@/lib/api";
import { methodsWithoutPrices, readGiftFor } from "@/lib/gift";
import type { OrderType, PaymentMethod, SavedRecipient } from "@/lib/types";

// The gift part of checkout. `offered` is the shop's own switch: while it is off
// nothing here loads, shows or is sent.
export function useGift(input: {
  shopSlug: string;
  offered: boolean;
  signedIn: boolean;
  orderType: OrderType | null;
  methods: PaymentMethod[];
  onPick: (person: SavedRecipient) => void;
}) {
  const { shopSlug, offered, signedIn, orderType, methods, onPick } = input;
  const [ticked, setIsGift] = useState(false);
  const [wantsHidden, setHidePrices] = useState(true);
  const [hideSender, setHideSender] = useState(false);
  const [saveRecipient, setSaveRecipient] = useState(false);
  const [recipientId, setRecipientId] = useState<number | null>(null);
  const [people, setPeople] = useState<SavedRecipient[]>([]);

  const isGift = offered && ticked;
  const withoutPrices = orderType === "delivery" ? methodsWithoutPrices(methods) : methods;
  const canHidePrices = withoutPrices.length > 0;
  const hidePrices = isGift && canHidePrices && wantsHidden;

  function pick(id: number | null, from = people) {
    const person = from.find((p) => p.id === id);
    setRecipientId(person?.id ?? null);
    if (person) onPick(person);
  }

  useEffect(() => {
    if (!offered || !signedIn) return;
    let live = true;
    listMyRecipients(shopSlug)
      .then(({ recipients }) => {
        if (!live) return;
        setPeople(recipients);
        const chosen = readGiftFor(shopSlug);
        if (chosen && recipients.some((r) => r.id === chosen)) {
          setIsGift(true);
          pick(chosen, recipients);
        }
      })
      .catch(() => {
        // Without the list they type the person in, as a guest does.
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered, signedIn, shopSlug]);

  return {
    offered,
    isGift,
    setIsGift,
    // The person at the door is somebody else, so their name and phone are needed.
    needsReceiver: isGift && orderType === "delivery",
    canHidePrices,
    hidePrices,
    setHidePrices,
    hideSender,
    setHideSender,
    people: signedIn ? people : [],
    recipientId,
    pick,
    // The typed name or number is no longer the saved person's.
    detach: () => setRecipientId(null),
    canSave: signedIn && recipientId === null,
    saveRecipient,
    setSaveRecipient,
    methods: hidePrices ? withoutPrices : methods,
  };
}

export type GiftState = ReturnType<typeof useGift>;
