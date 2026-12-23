"use client";

import CreateButton from "@/components/phone/CreateButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { deleteIngredientCategory, listIngredientCategories } from "@/lib/api";
import type { IngredientCategory } from "@/lib/types";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { useUndoableDelete } from "@/lib/useUndoableDelete";
import IngredientCategoryFormModal from "@/components/IngredientCategoryFormModal";
import InventoryTabs from "@/components/InventoryTabs";
import PageShell from "@/components/ui/PageShell";
import Tooltip from "@/components/ui/Tooltip";
import PageTitle from "@/components/ui/PageTitle";

export default function IngredientCategoriesPage() {
  const [ingredientCategories, setIngredientCategories] = useState<IngredientCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<IngredientCategory | null>(null);
  const [creating, setCreating] = useState(false);
  const deleteWithUndo = useUndoableDelete();

  // `latest` drops a response a newer refresh has superseded; a failure ends in
  // an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listIngredientCategories()
      .then((list) => {
        if (mine !== latest.current) return;
        setIngredientCategories(list);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load ingredient categories");
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  function handleDelete(category: IngredientCategory) {
    deleteWithUndo({
      id: category.id,
      label: `"${category.name}"`,
      onRemoveLocally: () =>
        setIngredientCategories((prev) => (prev ? prev.filter((c) => c.id !== category.id) : prev)),
      onRestoreLocally: refresh,
      commit: () => deleteIngredientCategory(category.id),
    });
  }

  return (
    <PageShell variant="wide">
      <BackButton href="/inventory" />
      <InventoryTabs />

      <div className="flex items-center justify-between mb-5">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Ingredient Categories</PageTitle>
        <CreateButton label="New category" onClick={() => setCreating(true)}>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4 inline -mt-0.5 me-1" />
            New category
          </Button>
        </CreateButton>
      </div>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <div className="rounded-2xl border border-border dark:border-white/10 overflow-hidden bg-surface dark:bg-zinc-900">
        {ingredientCategories === null ? (
          error ? (
            <LoadFailed what="ingredient categories" onRetry={refresh} />
          ) : (
            <TableSkeleton rows={4} cols={2} />
          )
        ) : ingredientCategories.length === 0 ? (
          <EmptyState
            title="No ingredient categories yet"
            description="Create categories to organize raw materials: flowers, packaging, add-ons."
          />
        ) : (
          <div className="divide-y divide-border-light dark:divide-white/10">
            {ingredientCategories.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between px-4 py-2.5 hover:bg-[#FAFBFB] dark:hover:bg-white/[0.03] transition-colors"
              >
                <span className="text-sm font-semibold text-text-primary dark:text-zinc-100">{c.name}</span>
                <div className="flex gap-1">
                  <Tooltip label={`Edit ${c.name}`}>
                    <button
                      onClick={() => setEditing(c)}
                      className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      aria-label={`Edit ${c.name}`}
                    >
                      <Pencil className="size-4" />
                    </button>
                  </Tooltip>
                  <Tooltip label={`Delete ${c.name}. This cannot be undone.`} align="end">
                    <button
                      onClick={() => handleDelete(c)}
                      className="p-1.5 rounded text-text-muted hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer"
                      aria-label={`Delete ${c.name}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {(creating || editing) && (
        <IngredientCategoryFormModal
          category={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={refresh}
        />
      )}
    </PageShell>
  );
}
