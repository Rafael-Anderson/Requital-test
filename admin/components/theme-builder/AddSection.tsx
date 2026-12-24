"use client";

import Modal from "@/components/ui/Modal";
import { SECTION_CATALOGUE, SECTION_GROUPS } from "@/lib/theme/sections";
import type { ThemeSectionType } from "@/lib/types";
import SectionDrawing from "./SectionDrawing";

export default function AddSection({ onClose, onPick }: { onClose: () => void; onPick: (type: ThemeSectionType) => void }) {
  return (
    <Modal onClose={onClose} title="Add a section" size="md">
      {(requestClose) => (
        <div className="space-y-6">
          {SECTION_GROUPS.map((group) => (
            <section key={group}>
              <h3 className="mb-2.5 text-[15px] font-semibold max-md:text-base">{group}</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {SECTION_CATALOGUE.filter((x) => x.group === group).map((x) => (
                  <button
                    key={x.type}
                    type="button"
                    onClick={() => {
                      onPick(x.type);
                      requestClose();
                    }}
                    className="group flex cursor-pointer flex-col rounded-2xl border border-border p-2 text-start transition-[border-color,transform] hover:border-accent active:scale-[0.98] dark:border-white/15"
                  >
                    <SectionDrawing type={x.type} className="h-24 w-full" />
                    <span className="mt-2 block px-1 text-sm font-semibold max-md:text-[15px]">{x.name}</span>
                    <span className="mt-0.5 block px-1 pb-1 text-xs leading-snug text-text-muted max-md:text-sm">{x.about}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
