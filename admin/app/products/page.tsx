﻿"use client";

import CreateButton from "@/components/phone/CreateButton";
import PhotoTile from "@/components/phone/PhotoTile";
import StockBar from "@/components/phone/StockBar";
import PhoneFilter from "@/components/phone/PhoneFilter";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, ChevronDown, Copy, Eye, EyeOff, MoreVertical, Pencil, Plus, Search, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import {
  bulkDeleteProducts,
  bulkUpdateProductStatus,
  confirmImportProducts,
  deleteProduct,
  duplicateProduct,
  listCollections,
  listProductsPage,
  listProductTags,
  previewImportProducts,
  updateProductAvailability,
  downloadExport,
  listProductArabic,
} from "@/lib/api";
import {
  buildCollectionTree,
  flattenCollectionTree,
  PRODUCT_STATUS_LABELS,
  type Collection,
  type Product,
} from "@/lib/types";
import TransferStockModal from "@/components/TransferStockModal";
import AdjustStockModal from "@/components/AdjustStockModal";
import BulkPriceUpdateModal from "@/components/BulkPriceUpdateModal";
import CsvImportModal from "@/components/CsvImportModal";
import ShopifyImportModal from "@/components/ShopifyImportModal";
import DropdownMenu from "@/components/ui/DropdownMenu";
import { useOutletFilter } from "@/lib/outlet-context";
import { useRowSelection } from "@/lib/useRowSelection";
import { useUrlPagination } from "@/lib/useUrlPagination";
import { loadAllPages } from "@/lib/load-all-pages";
import Pagination from "@/components/ui/Pagination";
import { downloadCsv } from "@/lib/csv";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { CardList, CardListItem, CardListSkeleton } from "@/components/ui/CardList";
import EmptyState from "@/components/ui/EmptyState";
import LoadFailed from "@/components/ui/LoadFailed";
import ScanButton from "@/components/BarcodeCamera";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Select from "@/components/ui/Select";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import BulkActionBar from "@/components/ui/BulkActionBar";
import NoonBulkSendButton from "@/components/noon/NoonBulkSendButton";
import Thumbnail from "@/components/ui/Thumbnail";
import { useToast } from "@/components/ui/Toast";
import { useUndoableDelete } from "@/lib/useUndoableDelete";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import ProductsTabs from "@/components/ProductsTabs";
import PageShell from "@/components/ui/PageShell";
import Tooltip from "@/components/ui/Tooltip";
import { useShopCurrency } from "@/lib/useShopCurrency";
import Money from "@/components/Money";
import { confirmDialog } from "@/lib/dialogs";
import PageTitle from "@/components/ui/PageTitle";

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <InventoryPageContent />
    </Suspense>
  );
}

// "Show all" loads the list a hundred at a time (the server's page cap) and stops at
// this ceiling, with a notice, so a very large catalogue cannot hang the tab.
const SHOW_ALL_CHUNK = 100;
const SHOW_ALL_MAX = 2000;

function isLowStock(p: Product) {
  return (
    p.trackInventory &&
    p.stockQuantity !== null &&
    p.lowStockThreshold !== null &&
    p.stockQuantity <= p.lowStockThreshold
  );
}

function InventoryPageContent() {
  const currency = useShopCurrency();
  const router = useRouter();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [total, setTotal] = useState(0);
  const [collections, setCollections] = useState<Collection[]>([]);
  const pagination = useUrlPagination();
  const { page, pageSize, all } = pagination;
  // Filters live in the URL too (?collection=<id>&q=<text>), so a refresh, a shared
  // link and the Back button all restore the same list. Changing one goes back to
  // page 1.
  const collectionFilter = pagination.params.get("collection") ?? "";
  const urlSearch = pagination.params.get("q") ?? "";
  const tagFilter = pagination.params.get("tag") ?? "";
  const [shopTags, setShopTags] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    listProductTags()
      .then((rows) => {
        if (!cancelled) setShopTags(rows.filter((r) => r.productCount > 0).map((r) => r.name));
      })
      .catch(() => {
        /* the filter just stays at "All tags" */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [searchText, setSearchText] = useState(urlSearch);
  const [allProgress, setAllProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [capped, setCapped] = useState(false);
  const [transferringProduct, setTransferringProduct] = useState<Product | null>(null);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const deleteWithUndo = useUndoableDelete();
  const { selectedOutletId, outlets } = useOutletFilter();

  // The search box is applied 300ms after the last keystroke.
  useEffect(() => {
    if (searchText.trim() === urlSearch) return;
    const timer = setTimeout(() => pagination.resetPage({ q: searchText.trim() || null }), 300);
    return () => clearTimeout(timer);
  }, [searchText, urlSearch, pagination]);

  // Products and collections load independently: the table must not wait on
  // (or be lost to) the collections request, which only feeds the filter. A
  // failed products request ends in an error state with a Retry (below), never
  // an endless skeleton. `latest` drops a response that a newer refresh (a page
  // or filter change) has already superseded.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    const filters = {
      outletId: selectedOutletId ?? undefined,
      collectionId: collectionFilter ? Number(collectionFilter) : undefined,
      search: urlSearch,
      tag: tagFilter || undefined,
    };
    if (all) {
      // Everything on one long page: fetched a hundred at a time, up to a ceiling,
      // with progress. A request that fails ends in the same error state.
      // (State is set from a microtask, not synchronously in the effect that calls us.)
      queueMicrotask(() => {
        if (mine !== latest.current) return;
        setProducts(null);
        setAllProgress({ loaded: 0, total: 0 });
      });
      loadAllPages((p) => listProductsPage({ page: p, pageSize: SHOW_ALL_CHUNK, ...filters }), {
        chunk: SHOW_ALL_CHUNK,
        max: SHOW_ALL_MAX,
        isStale: () => mine !== latest.current,
        onProgress: (loaded, target) => setAllProgress({ loaded, total: target }),
      })
        .then((result) => {
          if (!result) return;
          setProducts(result.items);
          setTotal(result.total);
          setCapped(result.capped);
          setError(null);
        })
        .catch((err) => {
          if (mine !== latest.current) return;
          setError(err instanceof Error ? err.message : "Failed to load products");
        })
        .finally(() => {
          if (mine === latest.current) setAllProgress(null);
        });
    } else {
      listProductsPage({ page, pageSize, ...filters })
        .then((res) => {
          if (mine !== latest.current) return;
          setProducts(res.data);
          setTotal(res.total);
          setCapped(false);
          setAllProgress(null);
          setError(null);
        })
        .catch((err) => {
          if (mine !== latest.current) return;
          setError(err instanceof Error ? err.message : "Failed to load products");
        });
    }
    listCollections()
      .then((list) => {
        if (mine === latest.current) setCollections(list);
      })
      .catch(() => {
        /* the filter just stays at "All collections" */
      });
  }, [selectedOutletId, page, pageSize, all, collectionFilter, urlSearch, tagFilter]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A page past the end (rows were deleted, or a stale link): go to the last real one.
  useEffect(() => {
    if (!all && products !== null && products.length === 0 && total > 0 && page > 1) {
      pagination.setPage(Math.max(1, Math.ceil(total / pageSize)));
    }
  }, [all, products, total, page, pageSize, pagination]);

  const collectionRows = useMemo(() => flattenCollectionTree(buildCollectionTree(collections)), [collections]);
  // Filtering and paging are the server's: what arrived is what is shown.
  const visibleProducts = products;
  // Show all is loading while it has nothing to show yet and has not failed.
  const loadingAll = all && products === null && !error;

  const visibleIds = useMemo(() => (visibleProducts ?? []).map((p) => p.id), [visibleProducts]);
  // Bulk actions apply to the ticked rows of the CURRENT view only: the selection
  // is emptied whenever the page, page size, filter, search or outlet changes.
  const selection = useRowSelection(
    visibleIds,
    `${page}|${pageSize}|${all}|${collectionFilter}|${urlSearch}|${selectedOutletId ?? ""}`,
  );
  const [bulkStatus, setBulkStatus] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkPricing, setBulkPricing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingShopify, setImportingShopify] = useState<"shopify" | "salla" | "zid" | null>(null);

  async function handleToggleStatus(product: Product) {
    const nextStatus = product.status === "Available" ? "Unavailable" : "Available";
    try {
      await updateProductAvailability(product.id, nextStatus);
      toast(nextStatus === "Available" ? `${product.name} is now active` : `${product.name} is now disabled`);
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update product", "error");
    }
  }

  function handleDelete(product: Product) {
    deleteWithUndo({
      id: product.id,
      label: `"${product.name}"`,
      onRemoveLocally: () => {
        setProducts((prev) => (prev ? prev.filter((p) => p.id !== product.id) : prev));
        setTotal((t) => Math.max(0, t - 1));
      },
      onRestoreLocally: refresh,
      commit: () => deleteProduct(product.id),
    });
  }

  // Lands on the copy's own edit page (matches other duplicate-then-edit
  // flows) rather than just refreshing the list — it's created as a Draft
  // with a placeholder SKU, so the natural next step is to fix those up.
  async function handleDuplicate(product: Product) {
    try {
      const copy = await duplicateProduct(product.id);
      toast(`Duplicated "${product.name}"`);
      router.push(`/products/${copy.id}/edit`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to duplicate product", "error");
    }
  }

  async function handleBulkStatus() {
    if (!bulkStatus) {
      toast("Pick a status", "error");
      return;
    }
    setBulkBusy(true);
    try {
      const { updated } = await bulkUpdateProductStatus(selection.selectedIds, bulkStatus);
      toast(`Updated ${updated} product${updated === 1 ? "" : "s"}`);
      setBulkStatus("");
      selection.clear();
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update products", "error");
    } finally {
      setBulkBusy(false);
    }
  }

  // Confirm-based, not the toast+undo pattern (#5) — explicitly out of
  // scope for bulk delete per the task: this is bulk-irreversible, an
  // accidental "keep the window open 6s" isn't enough friction for
  // potentially hundreds of rows at once.
  async function handleBulkDelete() {
    if (!(await confirmDialog({ message: `Delete ${selection.selectedIds.length} product(s)? This cannot be undone.`, confirmLabel: "Delete", destructive: true }))) return;
    setBulkBusy(true);
    try {
      const { succeeded, results } = await bulkDeleteProducts(selection.selectedIds);
      const failed = results.filter((r) => !r.success);
      if (failed.length > 0) {
        toast(`Deleted ${succeeded}, ${failed.length} failed (likely have order history)`, "error");
      } else {
        toast(`Deleted ${succeeded} product${succeeded === 1 ? "" : "s"}`);
      }
      selection.clear();
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to delete products", "error");
    } finally {
      setBulkBusy(false);
    }
  }

  // Column order matches PRODUCT_IMPORT_HEADERS in backend/src/products/
  // products-import.ts exactly — this is also the shape "Import CSV" reads
  // back, so re-importing an unmodified export is a no-op round trip. Only
  // reachable from the bulk action bar (a selection always exists here).
  // The bulk export above serialises the ticked rows, which only exist in the
  // browser. This streams EVERY product from the server in the same
  // PRODUCT_IMPORT_HEADERS shape, including variants and stock - the thing a
  // selection could never do, since it can only hold rows the current page
  // loaded. Round-tripped through the importer by
  // backend/test/products-export-roundtrip.e2e-spec.ts.
  async function handleExportAll() {
    try {
      await downloadExport("products");
      toast("Export started");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to export products", "error");
    }
  }

  async function handleBulkExport() {
    const arabic = await listProductArabic();
    const source = (visibleProducts ?? []).filter((p) => selection.selected.has(p.id));
    const rows: unknown[][] = [];
    for (const p of source) {
      const base = [
        p.slug,
        p.name,
        p.description ?? "",
        p.sku,
        p.barcode ?? "",
        p.price,
        p.compareAtPrice ?? "",
        p.costPrice ?? "",
        p.status,
        p.trackInventory,
        p.chargeTax,
        p.vendor ?? "",
        p.productType ?? "",
        p.thumbnail,
        p.collections.map((c) => c.name).join("; "),
        p.tags.join("; "),
      ];
      // A variant-bearing product's own Stock column is meaningless (stock
      // lives per-variant, not on the product) — only a simple product's row
      // carries it.
      const inArabic = arabic.size > 0 ? [arabic.get(`product:${p.id}:name`) ?? "", arabic.get(`product:${p.id}:description`) ?? ""] : [];
      if (p.variants.length === 0) {
        rows.push([...base, "", "", "", "", p.stockQuantity ?? "", ...inArabic]);
      } else {
        for (const v of p.variants) {
          rows.push([...base, v.label ?? "", v.sku ?? "", v.price ?? "", v.compareAtPrice ?? "", v.stockQuantity ?? "", ...inArabic]);
        }
      }
    }
    downloadCsv(
      `products-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Handle",
        "Name",
        "Description",
        "SKU",
        "Barcode",
        "Price",
        "Compare At Price",
        "Cost Price",
        "Status",
        "Track Inventory",
        "Charge Tax",
        "Vendor",
        "Product Type",
        "Thumbnail URL",
        "Collections",
        "Tags",
        "Variant",
        "Variant SKU",
        "Variant Price",
        "Variant Compare At Price",
        "Stock",
        ...(arabic.size > 0 ? ["Name (Arabic)", "Description (Arabic)"] : []),
      ],
      rows,
    );
    toast(`Exported ${source.length} product${source.length === 1 ? "" : "s"}`);
  }

  // What stands in for the rows when there are none to show. A failed load is
  // its own state with a way out; before, `products` stayed null on any error
  // and the skeleton was shown forever beneath the error message.
  const placeholder =
    visibleProducts === null && error ? (
      <LoadFailed what="products" onRetry={refresh} />
    ) : visibleProducts !== null && visibleProducts.length === 0 && !error ? (
      collectionFilter || urlSearch ? (
        <EmptyState title="No products match" description="Try a different search or collection." />
      ) : (
        <EmptyState title="No products yet" description="Products you add to the catalog will show up here." />
      )
    ) : null;

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/" />} />
      <ProductsTabs />
      {/* One wrapping row. Below sm the primary action rides on the title's row
          and the filters wrap beneath it (order-*), so nothing is ever wider
          than the container; from sm up it is the single row it always was. */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <PageTitle className="me-auto order-1 max-md:order-none text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Products</PageTitle>
        <div className="order-3 sm:order-2 max-md:hidden">
          <Button size="sm" variant="secondary" onClick={handleExportAll}>
            Export all
          </Button>
        </div>
        <div className="relative order-4 max-md:order-last w-full min-w-0 sm:order-3 sm:w-56">
          <Search className="absolute start-3 top-1/2 size-3.5 -translate-y-1/2 text-text-faint" aria-hidden="true" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search name or SKU"
            aria-label="Search products"
            className="w-full h-9 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 ps-8 pe-3 text-[13.5px] outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
          />
          <ScanButton
            label="Find a product by its barcode"
            title="Find a product"
            onCode={(code) => setSearchText(code)}
            className="absolute end-0 top-0 flex size-11 cursor-pointer items-center justify-center text-accent-text dark:text-brand-mint"
          />
        </div>
        <PhoneFilter active={Boolean(collectionFilter || tagFilter)}>
        <div className="order-4 w-44 min-w-0 max-w-full sm:order-3">
          <Select
            value={collectionFilter}
            onChange={(e) => pagination.resetPage({ collection: e.target.value || null })}
            aria-label="Filter by collection"
          >
            <option value="">All collections</option>
            {collectionRows.map((c) => (
              <option key={c.id} value={c.id}>
                {"- ".repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        {(shopTags.length > 0 || tagFilter) && (
          <div className="order-4 w-40 min-w-0 max-w-full sm:order-3">
            <Select
              value={tagFilter}
              onChange={(e) => pagination.resetPage({ tag: e.target.value || null })}
              aria-label="Filter by tag"
            >
              <option value="">All tags</option>
              {tagFilter && !shopTags.includes(tagFilter) && <option value={tagFilter}>{tagFilter}</option>}
              {shopTags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </div>
        )}
        <Button size="sm" variant="secondary" className="md:hidden" onClick={handleExportAll}>
          Export all
        </Button>
        </PhoneFilter>
        <div className="order-2 sm:order-4 max-md:order-none">
          <DropdownMenu
            trigger={({ toggle, open }) => (
              <CreateButton label="New product" onClick={toggle}><Button variant="primary" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
                <Plus className="size-4 inline -mt-0.5 me-1" />
                New product
                <ChevronDown className="size-3.5 inline ms-1 -mt-0.5" />
              </Button></CreateButton>
            )}
          >
            {(close) => (
              <>
                <Link
                  href="/products/new"
                  role="menuitem"
                  onClick={close}
                  className="flex items-center gap-2 px-3.5 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  New product
                </Link>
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
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setImportingShopify("shopify");
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Upload className="size-3.5" />
                  Import from Shopify
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setImportingShopify("salla");
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Upload className="size-3.5" />
                  Import from Salla
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setImportingShopify("zid");
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-sm text-start hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Upload className="size-3.5" />
                  Import from Zid
                </button>
              </>
            )}
          </DropdownMenu>
        </div>
      </div>
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}
      {loadingAll && allProgress && (
        <p role="status" className="mb-3 text-sm text-text-muted dark:text-zinc-400">
          Loading {allProgress.loaded} of {allProgress.total || "..."} products...
        </p>
      )}
      {all && capped && (
        <p
          role="status"
          className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-200"
        >
          Showing the first {SHOW_ALL_MAX} of {total} products. Use search or the collection filter to narrow the list.
        </p>
      )}

      <BulkActionBar
        count={selection.selectedIds.length}
        onClear={selection.clear}
        scope={all ? "of all loaded" : "on this page"}
      >
        <select
          value={bulkStatus}
          onChange={(e) => setBulkStatus(e.target.value)}
          className="border border-border dark:border-white/15 rounded-[10px] px-2 py-1.5 text-sm bg-surface dark:bg-zinc-900 cursor-pointer"
        >
          <option value="">Set status…</option>
          {Object.keys(PRODUCT_STATUS_LABELS).map((s) => (
            <option key={s} value={s}>
              {PRODUCT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <Button size="sm" variant="secondary" onClick={handleBulkStatus} disabled={bulkBusy}>
          Apply
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setBulkPricing(true)} disabled={bulkBusy}>
          Adjust prices
        </Button>
        <Button size="sm" variant="secondary" onClick={handleBulkExport} disabled={bulkBusy}>
          Export CSV
        </Button>
        <NoonBulkSendButton productIds={selection.selectedIds} disabled={bulkBusy} />
        <Button size="sm" variant="danger" onClick={handleBulkDelete} disabled={bulkBusy}>
          Delete
        </Button>
      </BulkActionBar>

      {/* Below md: one tappable card per product (tap opens the editor), the
          table's columns do not fit a phone. md and up: the table. */}
      {visibleProducts === null && !error ? (
        <CardListSkeleton />
      ) : placeholder ? (
        <div className="rounded-2xl border border-border bg-surface md:hidden dark:border-white/10 dark:bg-zinc-900">
          {placeholder}
        </div>
      ) : (
        <CardList
          selectAll={{ checked: selection.allSelected, onChange: selection.toggleAll, label: "Select all products" }}
        >
          {(visibleProducts ?? []).map((p) => {
            const lowStock = isLowStock(p);
            const active = p.status === "Available";
            return (
              <CardListItem
                key={p.id}
                href={`/products/${p.id}/edit`}
                openLabel={`Edit ${p.name}`}
                select={{
                  checked: selection.selected.has(p.id),
                  onChange: () => selection.toggle(p.id),
                  label: `Select ${p.name}`,
                }}
                actions={
                    <DropdownMenu
                      panelClassName="w-52"
                      trigger={({ toggle, open }) => (
                        <button
                          type="button"
                          onClick={toggle}
                          aria-haspopup="menu"
                          aria-expanded={open}
                          aria-label={`More actions for ${p.name}`}
                          className="inline-flex items-center justify-center rounded-full p-1.5 text-text-muted hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <MoreVertical className="size-5" />
                        </button>
                      )}
                    >
                      {(close) => (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              close();
                              handleToggleStatus(p);
                            }}
                            className="flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            {active ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                            {active ? "Disable" : "Activate"}
                          </button>
                          {p.trackInventory && selectedOutletId && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                close();
                                setAdjustingProduct(p);
                              }}
                              className="flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                            >
                              <SlidersHorizontal className="size-3.5" />
                              Adjust stock
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              close();
                              setTransferringProduct(p);
                            }}
                            className="flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <ArrowLeftRight className="size-3.5" />
                            Transfer stock
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              close();
                              handleDuplicate(p);
                            }}
                            className="flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Copy className="size-3.5" />
                            Duplicate
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              close();
                              handleDelete(p);
                            }}
                            className="flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                          >
                            <Trash2 className="size-3.5" />
                            Delete
                          </button>
                        </>
                      )}
                    </DropdownMenu>
                }
              >
                <div className="flex items-center gap-3.5">
                  <PhotoTile src={p.thumbnail} className={`size-16 rounded-2xl ${active ? "" : "opacity-50"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-base font-bold leading-snug text-text-primary dark:text-zinc-50">{p.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[15px] font-semibold tabular-nums text-text-primary dark:text-zinc-100">
                      <Money amount={p.price} currency={currency} />
                      {!active && <span className="rounded-full bg-neutral-chip-bg px-2 py-0.5 text-xs font-bold text-text-secondary dark:bg-zinc-800 dark:text-zinc-300">Disabled</span>}
                      {p.isGiftCard && <span className="rounded-full bg-neutral-chip-bg px-2 py-0.5 text-xs font-bold text-text-secondary dark:bg-zinc-800 dark:text-zinc-300">Gift card</span>}
                    </p>
                    {p.trackInventory && p.stockQuantity !== null ? <StockBar left={p.stockQuantity} low={lowStock} /> : <p className="mt-0.5 truncate text-sm text-text-muted">{p.totalSold} sold</p>}
                  </div>
                </div>
              </CardListItem>
            );
          })}
        </CardList>
      )}

      <Table className="hidden md:block">
        <THead>
          <tr>
            <TH className="w-8">
              <Checkbox
                checked={selection.allSelected}
                onChange={selection.toggleAll}
                aria-label="Select all products"
              />
            </TH>
            <TH>Product</TH>
            <TH className="w-20">Price</TH>
            <TH className="w-20">SKU</TH>
            <TH className="w-24">Total sales</TH>
            <TH className="w-56">Collections</TH>
            <TH className="w-28">Status</TH>
            <TH className="w-24">Stock</TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
            <TH className="w-10"></TH>
          </tr>
        </THead>
        <TBody>
          {visibleProducts === null && !error ? (
            <tr>
              <td colSpan={13}>
                <TableSkeleton rows={5} cols={13} />
              </td>
            </tr>
          ) : placeholder ? (
            <tr>
              <td colSpan={13}>{placeholder}</td>
            </tr>
          ) : (
            (visibleProducts ?? []).map((p) => {
              const lowStock = isLowStock(p);
              const active = p.status === "Available";
              return (
                <TR key={p.id}>
                  <TD>
                    <Checkbox
                      checked={selection.selected.has(p.id)}
                      onChange={() => selection.toggle(p.id)}
                      aria-label={`Select ${p.name}`}
                    />
                  </TD>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Thumbnail src={p.thumbnail} size="size-10" />
                      <span className="text-sm font-semibold text-text-primary dark:text-zinc-100">{p.name}</span>
                      {p.isGiftCard && (
                        <span className="inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[11.5px] max-md:text-xs font-bold bg-neutral-chip-bg text-neutral-chip-text dark:bg-zinc-800 dark:text-zinc-400">
                          Gift card
                        </span>
                      )}
                    </div>
                  </TD>
                  <TD className="text-[13.5px]"><Money amount={p.price} currency={currency} /></TD>
                  <TD className="text-text-muted">{p.sku}</TD>
                  <TD className="text-text-muted">{p.totalSold} sold</TD>
                  <TD className="text-xs text-text-muted">
                    {p.collections.length > 0 ? p.collections.map((c) => c.name).join(", ") : "-"}
                  </TD>
                  <TD>
                    <button
                      onClick={() => handleToggleStatus(p)}
                      className={`inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[11.5px] max-md:text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? "bg-accent-tint text-accent-text hover:bg-accent-mid/40 dark:bg-accent/15 dark:text-accent"
                          : "bg-neutral-chip-bg text-neutral-chip-text hover:bg-border dark:bg-zinc-800 dark:text-zinc-400"
                      }`}
                    >
                      {active ? "Active" : "Disabled"}
                    </button>
                  </TD>
                  <TD>
                    {p.trackInventory && p.stockQuantity !== null ? (
                      <span className={`text-[13.5px] ${lowStock ? "font-bold text-danger-text" : ""}`}>
                        {p.stockQuantity}
                        {lowStock ? " (low)" : ""}
                      </span>
                    ) : (
                      <span className="text-text-faint">-</span>
                    )}
                    {/* Bill of Materials — informational only, doesn't gate the
                        Active toggle or checkout (see backend
                        ProductsService.consumeForOrderItems's own comment on
                        why enforcing this is deferred). Only shown when the
                        recipe is actually the binding constraint — a
                        makeableQuantity that isn't lower than the product's
                        own stock number is just noise here. */}
                    {p.makeableQuantity !== null &&
                      p.stockQuantity !== null &&
                      p.makeableQuantity < p.stockQuantity && (
                        <div className="text-[10px] max-md:text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                          only {p.makeableQuantity} can be made (limited by {p.limitedByIngredient})
                        </div>
                      )}
                  </TD>
                  <TD>
                    <Tooltip label={`Edit ${p.name}`}>
                      <Link
                        href={`/products/${p.id}/edit`}
                        className="inline-flex p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                        aria-label={`Edit ${p.name}`}
                      >
                        <Pencil className="size-4" />
                      </Link>
                    </Tooltip>
                  </TD>
                  <TD>
                    {p.trackInventory && selectedOutletId && (
                      <Tooltip label={`Adjust stock for ${p.name}`}>
                        <button
                          onClick={() => setAdjustingProduct(p)}
                          className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                          aria-label={`Adjust stock for ${p.name}`}
                        >
                          <SlidersHorizontal className="size-4" />
                        </button>
                      </Tooltip>
                    )}
                  </TD>
                  <TD>
                    <Tooltip label={`Transfer stock for ${p.name} to another branch`}>
                      <button
                        onClick={() => setTransferringProduct(p)}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label={`Transfer stock for ${p.name}`}
                      >
                        <ArrowLeftRight className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                  <TD>
                    <Tooltip label={`Create a copy of ${p.name}`}>
                      <button
                        onClick={() => handleDuplicate(p)}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label={`Duplicate ${p.name}`}
                      >
                        <Copy className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                  <TD>
                    <Tooltip label={`Delete ${p.name}. This cannot be undone.`} align="end">
                      <button
                        onClick={() => handleDelete(p)}
                        className="p-1.5 rounded text-text-muted hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer"
                        aria-label={`Delete ${p.name}`}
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

      {visibleProducts !== null || total > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          noun="products"
          showingAll={all}
          loadingAll={loadingAll}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          onShowAll={() => pagination.setAll(!all)}
        />
      ) : null}

      {transferringProduct && (
        <TransferStockModal
          target={{ kind: "product", product: transferringProduct }}
          onClose={() => setTransferringProduct(null)}
          onTransferred={() => {
            setTransferringProduct(null);
            refresh();
          }}
        />
      )}

      {adjustingProduct && selectedOutletId && (
        <AdjustStockModal
          target={{ kind: "product", product: adjustingProduct }}
          outletId={selectedOutletId}
          outletName={outlets.find((o) => o.id === selectedOutletId)?.name ?? ""}
          onClose={() => setAdjustingProduct(null)}
          onAdjusted={refresh}
        />
      )}

      {bulkPricing && (
        <BulkPriceUpdateModal
          products={(visibleProducts ?? []).filter((p) => selection.selected.has(p.id))}
          onClose={() => setBulkPricing(false)}
          onApplied={() => {
            setBulkPricing(false);
            selection.clear();
            refresh();
          }}
        />
      )}

      {importingShopify && (
        <ShopifyImportModal
          source={importingShopify}
          defaultOutletId={selectedOutletId}
          onClose={() => setImportingShopify(null)}
          onImported={refresh}
        />
      )}

      {importing && (
        <CsvImportModal
          title="Import products"
          previewFn={previewImportProducts}
          confirmFn={(file) => confirmImportProducts(file, selectedOutletId ?? undefined)}
          onClose={() => setImporting(false)}
          onImported={refresh}
        />
      )}
    </PageShell>
  );
}
