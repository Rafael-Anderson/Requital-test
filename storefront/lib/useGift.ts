"use client";

import { useEffect, useState } from "react";
import { listMyRecipients } from "@/lib/api";
import { methodsPaidBefore, readGiftFor } from "@/lib/gift";
import type { OrderType, PaymentMethod, SavedRecipient } from "@/lib/types";

// The gift part of checkout. `offered` is the shop's own switch: while it is off
// nothing here loads, shows or is sent.
export function useGift(input: {
  shopSlug: string;
  offered: boolean;
  signedIn: boolean;
  orderType: OrderType | null;
  methods: PaymentMethod[];
  // A name or number of somebody else is filled in.
  receiverTyped: boolean;
  onPick: (person: SavedRecipient) => void;
}) {
  const { shopSlug, offered, signedIn, orderType, methods, receiverTyped, onPick } = input;
  const [ticked, setIsGift] = useState(false);
  const [wantsHidden, setHidePrices] = useState(true);
  const [wantsSecret, setHideSender] = useState(false);
  const [saveRecipient, setSaveRecipient] = useState(false);
  const [recipientId, setRecipientId] = useState<number | null>(null);
  const [people, setPeople] = useState<SavedRecipient[]>([]);

  const isGift = offered && ticked;
  // Delivered, it always goes to somebody else. Collected, only when the buyer says who.
  const needsReceiver = isGift && orderType === "delivery";
  const forOther = needsReceiver || (isGift && receiverTyped);
  const paidBefore = methodsPaidBefore(methods);
  // This shop can only be paid at the door, so the person receiving it pays and
  // nothing can be kept from them.
  const theyPay = forOther && paidBefore.length === 0;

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
    needsReceiver,
    forOther,
    theyPay,
    hidePrices: isGift && !theyPay && wantsHidden,
    setHidePrices,
    hideSender: isGift && !theyPay && wantsSecret,
    setHideSender,
    people: signedIn ? people : [],
    recipientId,
    pick,
    // The typed name or number is no longer the saved person's.
    detach: () => setRecipientId(null),
    canSave: signedIn && recipientId === null,
    saveRecipient,
    setSaveRecipient,
    methods: forOther && !theyPay ? paidBefore : methods,
  };
}

export type GiftState = ReturnType<typeof useGift>;
