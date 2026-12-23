"use client";

import PhoneFilter from "@/components/phone/PhoneFilter";
import CreateButton from "@/components/phone/CreateButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChevronDown, Pencil, Plus, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import {
  confirmImportIngredients,
  deleteIngredient,
  listIngredientCategories,
  listIngredients,
  previewImportIngredients,
  downloadExport,
} from "@/lib/api";
import type { Ingredient, IngredientCategory } from "@/lib/types";
import { useOutletFilter } from "@/lib/outlet-context";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardList, CardListItem, CardRowMenu } from "@/components/ui/CardList";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Thumbnail from "@/components/ui/Thumbnail";
import { useToast } from "@/components/ui/Toast";
import { useUndoableDelete } from "@/lib/useUndoableDelete";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import InventoryTabs from "@/components/InventoryTabs";
import PageShell from "@/components/ui/PageShell";
import IngredientFormModal from "@/components/IngredientFormModal";
import TransferStockModal from "@/components/TransferStockModal";
import AdjustStockModal from "@/components/AdjustStockModal";
import CsvImportModal from "@/components/CsvImportModal";
import DropdownMenu from "@/components/ui/DropdownMenu";
import Tooltip from "@/components/ui/Tooltip";
import PageTitle from "@/components/ui/PageTitle";

export default function IngredientsPage() {
  const [ingredients, setIngredients] = useState<Ingredient[] | null>(null);
  const [categories, setCategories] = useState<IngredientCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Ingredient | null>(null);
  const [creating, setCreating] = useState(false);
  const [transferring, setTransferring] = useState<Ingredient | null>(null);
  const [adjusting, setAdjusting] = useState<Ingredient | null>(null);
  const [importing, setImporting] = useState(false);
  // The phone's home screen links here with ?low=1.
  const [lowStockOnly, setLowStockOnly] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("low") === "1");
  const toast = useToast();
  const deleteWithUndo = useUndoableDelete();
  const { selectedOutletId, outlets } = useOutletFilter();

  // `latest` drops a response a newer refresh (outlet or category switch) has
  // already superseded; a failure ends in an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listIngredients(selectedOutletId ?? undefined, categoryFilter ? Number(categoryFilter) : undefined)
      .then((list) => {
        if (mine !== latest.current) return;
        setIngredients(list);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load ingredients");
      });
  }, [selectedOutletId, categoryFilter]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    listIngredientCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  function handleDelete(ingredient: Ingredient) {
    deleteWithUndo({
      id: ingredient.id,
      label: `"${ingredient.name}"`,
      onRemoveLocally: () => setIngredients((prev) => (prev ? prev.filter((i) => i.id !== ingredient.id) : prev)),
      onRestoreLocally: refresh,
      commit: () => deleteIngredient(ingredient.id),
    });
  }

  // Column order matches INGREDIENT_IMPORT_HEADERS in backend/src/products/
  // products-import.ts — Import CSV reads this same shape back.
  // Served by the server's streaming export (ANL-11) rather than serialising
  // the whole ingredient table in the browser. The selected outlet is passed
  // through so the Stock column means what the page is showing.
  async function handleExport() {
    try {
      await downloadExport("inventory", { outletId: selectedOutletId ?? undefined });
      toast("Export started");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to export ingredients", "error");
    }
  }

  const visibleIngredients = (ingredients ?? []).filter(
    (i) =>
      !lowStockOnly ||
      (i.stockQuantity !== null && i.lowStockThreshold !== null && i.stockQuantity <= i.lowStockThreshold),
  );

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/" />} />
      <InventoryTabs />
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Ingredients</PageTitle>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <PhoneFilter active={Boolean(categoryFilter) || lowStockOnly}>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="h-9 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-2.5 text-sm outline-none cursor-pointer transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-[13.5px] text-text-secondary dark:text-zinc-400 cursor-pointer select-none">
            <Checkbox checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} aria-label="Low stock only" />
            Low stock only
          </label>
          <Button variant="secondary" onClick={handleExport}>
            Export CSV
          </Button>
          </PhoneFilter>
          <DropdownMenu
            trigger={({ toggle, open }) => (
              <CreateButton label="New ingredient" onClick={toggle}><Button variant="primary" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
                <Plus className="size-4 inline -mt-0.5 me-1" />
                New ingredient
                <ChevronDown className="size-3.5 inline ms-1 -mt-0.5" />
              </Button></CreateButton>
            )}
          >
            {(close) => (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setCreating(true);
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  New ingredient
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setImporting(true);
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Upload className="size-3.5" />
                  Import CSV
                </button>
              </>
            )}
          </DropdownMenu>
        </div>
      </div>
      <p className="text-[13.5px] text-text-faint mb-5">
        These items do not appear for sale
      </p>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      {ingredients !== null && visibleIngredients.length > 0 && (
        <CardList>
          {visibleIngredients.map((ingredient) => {
            const lowStock =
              ingredient.stockQuantity !== null &&
              ingredient.lowStockThreshold !== null &&
              ingredient.stockQuantity <= ingredient.lowStockThreshold;
            return (
              <CardListItem
                key={ingredient.id}
                onOpen={() => setEditing(ingredient)}
                openLabel={`Edit ${ingredient.name}`}
                actions={
                  <CardRowMenu
                    label={`More actions for ${ingredient.name}`}
                    items={[
                      { label: "Edit", icon: <Pencil className="size-3.5" />, onClick: () => setEditing(ingredient) },
                      ...(selectedOutletId
                        ? [{ label: "Adjust stock", icon: <SlidersHorizontal className="size-3.5" />, onClick: () => setAdjusting(ingredient) }]
                        : []),
                      { label: "Transfer stock", icon: <ArrowLeftRight className="size-3.5" />, onClick: () => setTransferring(ingredient) },
                      { label: "Delete", icon: <Trash2 className="size-3.5" />, onClick: () => handleDelete(ingredient), danger: true },
                    ]}
                  />
                }
              >
                <div className="flex items-start gap-3">
                  <Thumbnail src={ingredient.image} size="size-12" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-text-primary dark:text-zinc-100">{ingredient.name}</div>
                    <div className="mt-0.5 text-[13.5px]">
                      {ingredient.stockQuantity !== null ? (
                        <span className={lowStock ? "font-bold text-danger-text" : "text-text-primary dark:text-zinc-100"}>
                          {ingredient.stockQuantity} {ingredient.unit}
                          {lowStock ? " (low)" : ""}
                        </span>
                      ) : (
                        <span className="text-text-faint">Pick a branch to see stock</span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-text-muted">
                      {ingredient.categoryName ?? "No category"} · per {ingredient.unit}
                    </div>
                  </div>
                </div>
              </CardListItem>
            );
          })}
        </CardList>
      )}

      <Table stickyFirst className={ingredients !== null && visibleIngredients.length > 0 ? "hidden md:block" : ""}>
        <THead>
          <tr>
            <TH>Name</TH>
            <TH className="w-32">Category</TH>
            <TH className="w-24">Unit</TH>
            <TH className="w-40">Stock</TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
          </tr>
        </THead>
        <TBody>
          {ingredients === null ? (
            error ? (
              <tr>
                <td colSpan={8}>
                  <LoadFailed what="ingredients" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={8}>
                  <TableSkeleton rows={3} cols={8} />
                </td>
              </tr>
            )
          ) : visibleIngredients.length === 0 ? (
            <tr>
              <td colSpan={8}>
                <EmptyState
                  title={lowStockOnly ? "Nothing is low on stock" : "No ingredients yet"}
                  description={
                    lowStockOnly
                      ? "Every ingredient with an alert threshold set is above it right now."
                      : "Raw materials you want to track stock of will show up here."
                  }
                />
              </td>
            </tr>
          ) : (
            visibleIngredients.map((ingredient) => {
              const lowStock =
                ingredient.stockQuantity !== null &&
                ingredient.lowStockThreshold !== null &&
                ingredient.stockQuantity <= ingredient.lowStockThreshold;
              return (
                <TR key={ingredient.id}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Thumbnail src={ingredient.image} size="size-10" />
                      <span className="text-sm font-semibold text-text-primary dark:text-zinc-100">{ingredient.name}</span>
                    </div>
                  </TD>
                  <TD className="text-text-muted text-[13px]">{ingredient.categoryName ?? "-"}</TD>
                  <TD className="text-text-secondary text-[13.5px]">{ingredient.unit}</TD>
                  <TD>
                    {ingredient.stockQuantity !== null ? (
                      lowStock ? (
                        <span className="inline-flex w-fit items-center rounded-full bg-danger-bg px-2.5 py-1 text-[11.5px] max-md:text-xs font-bold text-danger-text dark:bg-red-900 dark:text-red-200">
                          {ingredient.stockQuantity} {ingredient.unit} (low)
                        </span>
                      ) : (
                        <span className="text-[13.5px] text-text-primary dark:text-zinc-100">
                          {ingredient.stockQuantity} {ingredient.unit}
                        </span>
                      )
                    ) : (
                      <span className="text-text-faint">Pick a branch to see stock</span>
                    )}
                  </TD>
                  <TD>
                    <Tooltip label={`Edit ${ingredient.name}`}>
                      <button
                        onClick={() => setEditing(ingredient)}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label={`Edit ${ingredient.name}`}
                      >
                        <Pencil className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                  <TD>
                    {selectedOutletId && (
                      <Tooltip label={`Adjust stock for ${ingredient.name}`}>
                        <button
                          onClick={() => setAdjusting(ingredient)}
                          className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                          aria-label={`Adjust stock for ${ingredient.name}`}
                        >
                          <SlidersHorizontal className="size-4" />
                        </button>
                      </Tooltip>
                    )}
                  </TD>
                  <TD>
                    <Tooltip label={`Transfer stock for ${ingredient.name} to another branch`}>
                      <button
                        onClick={() => setTransferring(ingredient)}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label={`Transfer stock for ${ingredient.name}`}
                      >
                        <ArrowLeftRight className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                  <TD>
                    <Tooltip label={`Delete ${ingredient.name}. This cannot be undone.`} align="end">
                      <button
                        onClick={() => handleDelete(ingredient)}
                        className="p-1.5 rounded text-text-muted hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer"
                        aria-label={`Delete ${ingredient.name}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                </TR>
              );
            })
          )}
        </TBody>
      </Table>

      {(creating || editing) && (
        <IngredientFormModal
          ingredient={editing}
          categories={categories}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={refresh}
        />
      )}

      {transferring && (
        <TransferStockModal
          target={{ kind: "ingredient", ingredient: transferring }}
          onClose={() => setTransferring(null)}
          onTransferred={() => {
            setTransferring(null);
            refresh();
          }}
        />
      )}

      {adjusting && selectedOutletId && (
        <AdjustStockModal
          target={{ kind: "ingredient", ingredient: adjusting }}
          outletId={selectedOutletId}
          outletName={outlets.find((o) => o.id === selectedOutletId)?.name ?? ""}
          onClose={() => setAdjusting(null)}
          onAdjusted={refresh}
        />
      )}

      {importing && (
        <CsvImportModal
          title="Import ingredients"
          previewFn={previewImportIngredients}
          confirmFn={(file) => confirmImportIngredients(file, selectedOutletId ?? undefined)}
          onClose={() => setImporting(false)}
          onImported={refresh}
        />
      )}
    </PageShell>
  );
}
