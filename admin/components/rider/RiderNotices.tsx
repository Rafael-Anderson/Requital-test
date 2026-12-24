"use client";

import { useEffect, useRef } from "react";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { useGo } from "@/lib/useGo";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { useRider } from "@/components/rider/RiderProvider";

// What became of a step that waited on the phone, when the rider has to know: an order that
// is theirs now, or something the shop did not take. It stays until they have read it.
export default function RiderNotices() {
  const { queue } = useRider();
  const go = useGo();
  const notice = queue.notices[0];
  const box = useRef<HTMLDivElement>(null);
  const id = notice?.id;
  useEffect(() => {
    if (id !== undefined) box.current?.focus({ preventScroll: true });
  }, [id]);
  if (!notice) return null;
  const Icon = notice.good ? CircleCheck : TriangleAlert;
  const more = queue.notices.length - 1;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="notice-title" aria-describedby="notice-text" className="w-full max-w-md rounded-[24px] bg-white p-5 outline-none dark:bg-zinc-900">
        <Icon className={`size-9 ${notice.good ? "text-accent dark:text-brand-mint" : "text-danger-text dark:text-red-400"}`} strokeWidth={1.9} aria-hidden="true" />
        <h2 id="notice-title" className={`mt-3 text-[22px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>
          {notice.title}
        </h2>
        <p id="notice-text" className={`mt-2 text-base leading-snug ${SOFT}`}>
          {notice.text}
        </p>
        {more > 0 && <p className={`mt-2 text-sm font-semibold ${SOFT}`}>{more === 1 ? "One more message after this" : `${more} more messages after this`}</p>}
        <div className="mt-5 space-y-2.5">
          {notice.stopId && (
            <button
              type="button"
              className={MAIN}
              onClick={() => {
                queue.closeNotice(notice.id);
                go(`/deliveries/orders/${notice.stopId}`);
              }}
            >
              Open the delivery
            </button>
          )}
          <button type="button" className={notice.stopId ? PLAIN : MAIN} onClick={() => queue.closeNotice(notice.id)}>
            {notice.stopId ? "Later" : "I have read it"}
          </button>
        </div>
      </div>
    </div>
  );
}
