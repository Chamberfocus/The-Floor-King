"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { catalogPickerDetail } from "@/lib/catalog-identity";
import { productLabel } from "@/lib/product-label";
import { millFactLabel } from "@/lib/supplier-facts";
import { toast } from "sonner";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import {
  PRICE_NEEDED,
  catalogMarginPct,
  catalogRateInLineUnit,
  catalogSellPrice,
  catalogUnitCost,
  formatCatalogPrice,
  roleMaySeeCatalogCost,
  roleMaySeeCatalogMargin,
  type CatalogPricePurpose,
} from "@/lib/catalog-pricing";
import {
  CATALOG_PRODUCT_CATEGORIES,
  isCatalogProductCategory,
  PRODUCT_CATEGORY_LABELS,
  type Product,
  type UserRole,
} from "@/lib/types";
import { pickerCatalogScope } from "@/lib/catalog-search";
import { createProductInline, searchCatalogProducts, catalogRemnantAlertsFor } from "../catalog/actions";
import { SegmentedField } from "@/components/ui/segmented-field";
import { TYPICAL_PIECE_LENGTH_IN } from "@/lib/accessories";
import { specFieldsFor } from "@/lib/product-fields";
import { boxedCartonAreaTakeoffAllowed, familyFromCatalogCategory } from "@/lib/flooring-knowledge";
import { catalogCarpetInstallSystemsForBoxedRate } from "@/lib/job-scope";
import {
  defaultUnitForCategory,
  unitsForCategory,
  billsBySquareYard,
  unitLabel,
  isAreaUnit,
} from "@/lib/units";

const inputSm =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Same query during this estimate should not hit the network again immediately. */
const catalogSearchCache = new Map<string, { at: number; rows: Product[] }>();
const catalogSearchInflight = new Map<string, Promise<Product[]>>();
const CATALOG_CACHE_FRESH_MS = 15_000;
const recentPicked: Product[] = [];

function rememberPicked(p: Product) {
  const i = recentPicked.findIndex((x) => x.id === p.id);
  if (i >= 0) recentPicked.splice(i, 1);
  recentPicked.unshift(p);
  if (recentPicked.length > 8) recentPicked.pop();
}

function searchCacheKey(
  purpose: string,
  categories: string[] | null,
  browseTokens: string[] | null,
  term: string,
): string {
  return `${purpose}|${(categories ?? []).join(",")}|${(browseTokens ?? []).join(",")}|${term.trim().toLowerCase()}`;
}

function loadCatalogSearch(
  key: string,
  term: string,
  purpose: CatalogPricePurpose,
  categories: string[] | null,
  browseTokens: string[] | null,
): Promise<Product[]> {
  const cached = catalogSearchCache.get(key);
  if (cached && Date.now() - cached.at < CATALOG_CACHE_FRESH_MS) return Promise.resolve(cached.rows);
  const pending = catalogSearchInflight.get(key);
  if (pending) return pending;
  const request = searchCatalogProducts(term, { purpose, categories, browseTokens })
    .then((rows) => {
      catalogSearchCache.set(key, { at: Date.now(), rows });
      catalogSearchInflight.delete(key);
      return rows;
    })
    .catch((err) => {
      catalogSearchInflight.delete(key);
      throw err;
    });
  catalogSearchInflight.set(key, request);
  return request;
}

function pickerMoney(p: Product, purpose: CatalogPricePurpose) {
  const cost = catalogUnitCost(p);
  const sell =
    p.catalog_sell != null
      ? { amount: p.catalog_sell, missing: false as const, kind: "target_margin" as const }
      : catalogSellPrice(p);
  const primary = purpose === "cost" ? cost : sell;
  return {
    cost,
    sell,
    primary,
    label: formatCatalogPrice(primary, formatMoney),
    needed: primary.missing,
  };
}

/**
 * Hard-surface catalog picker swap boxed rate onto sq ft is $/coverage, not 1:1. Wrap / count How many stays 1:1. Do not invent coverage.
 * Exclusive carpet-tile catalog picker swap boxed rate onto sq yd is $/coverage, not 1:1 — mixed stretch-in + tile and unanswered carpet stay 1:1. Wrap / count How many stays 1:1. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
 */
function pickerSwapRate(p: Product, purpose: CatalogPricePurpose): {
  label: string;
  unit: string;
  needed: boolean;
} {
  const money = pickerMoney(p, purpose);
  const unit = p.unit || "unit";
  if (money.needed) return { label: money.label, unit, needed: true };
  const rate = money.primary.amount;
  if (rate == null) return { label: money.label, unit, needed: money.needed };
  const isCarpet = p.category === "carpet";
  const carpetInstallSystems = catalogCarpetInstallSystemsForBoxedRate(p);
  const boxedArea = boxedCartonAreaTakeoffAllowed({
    family: familyFromCatalogCategory(p.category ?? "other"),
    productUnit: p.unit,
    sqftPerBox: Number(p.sqft_per_box) > 0 ? Number(p.sqft_per_box) : null,
    carpetInstallSystems,
  });
  if (isCarpet && (isAreaUnit(p.unit) || boxedArea)) {
    const perSqyd = catalogRateInLineUnit(
      rate,
      {
        unit: p.unit,
        category: p.category,
        sqft_per_box: p.sqft_per_box,
        carpetInstallSystems,
      },
      true,
    );
    return { label: formatMoney(perSqyd), unit: "sq yd", needed: false };
  }
  if (!isCarpet && boxedArea) {
    const perSqft = catalogRateInLineUnit(
      rate,
      {
        unit: p.unit,
        category: p.category,
        sqft_per_box: p.sqft_per_box,
      },
      false,
    );
    return { label: formatMoney(perSqft), unit: "sq ft", needed: false };
  }
  return { label: money.label, unit, needed: false };
}

/**
 * Searchable catalog picker for an estimate line. Searches the catalog
 * server-side (so it stays fast with thousands of products) by name /
 * manufacturer / style / color / SKU, or adds a brand-new product.
 */
export interface CustomProductInput {
  name: string;
  category: string;
  unit: string;
  material_rate: string;
  labor_rate: string;
  manufacturer: string;
  style: string;
  color: string;
  sku: string;
  coverage_sqft: string;
  coverage_thickness_in: string;
  /** Sold by the piece: how long one stick is, in inches. Turns a measured run
   *  in linear feet into whole pieces — you can't buy 2.3 sticks. */
  piece_length_in: string;
  /** The specs that pertain to THIS kind of product, keyed by column — see
   *  specFieldsFor(). A carpet carries face weight and fibre; an LVP carries a
   *  wear layer and a box coverage; a bag of patch carries neither. */
  specs: Record<string, string>;
}

export function ProductPicker({
  value,
  initialLabel = "",
  label = "Material (from catalog)",
  defaultCategory,
  contextKey,
  fullWidth = false,
  purpose = "sell",
  viewerRole = null,
  /** Empty add box: open the list on focus so typing can start immediately.
   *  Leave this off when a line already has a product — opening the catalog
   *  over an editor the salesperson has not asked to change gets in the way. */
  openOnFocus = false,
  onPick,
  onCreated,
  onUseOnce,
}: {
  value: string;
  initialLabel?: string;
  label?: string;
  defaultCategory?: string;
  /** Question key (carpet_pad, adhesive, …) so the catalog opens already narrowed. */
  contextKey?: string | null;
  /** Make the search field + results span the full container (roomier typing). */
  fullWidth?: boolean;
  /** sell = estimates/counter; cost = PO/warehouse; identity = samples. */
  purpose?: CatalogPricePurpose;
  viewerRole?: UserRole | null;
  openOnFocus?: boolean;
  onPick: (product: Product | null) => void;
  onCreated: (product: Product) => void;
  /** Add a one-off product to this estimate only, without saving to the catalog. */
  onUseOnce?: (input: CustomProductInput) => void;
}) {
  const [open, setOpen] = useState(false);
  const [searchAll, setSearchAll] = useState(false);
  const [adding, setAdding] = useState(false);
  // When a product is selected, the box shows it as a display (a pill). "Change"
  // flips this on to reveal the search field so you can swap it — you never
  // re-type the name in a second box.
  const [editing, setEditing] = useState(false);
  /**
   * A product chosen but not yet committed.
   *
   * Picking a product silently rewrites the line's cost, unit, category and
   * waste. When the line already HAS a product, that's a swap worth seeing
   * before it happens — especially the unit, since a sq ft rate on a line that
   * bills by the square yard is multiplied by nine.
   */
  const [pending, setPending] = useState<Product | null>(null);
  const [q, setQ] = useState(initialLabel);
  const [results, setResults] = useState<Product[]>([]);
  const [remnantAlerts, setRemnantAlerts] = useState<
    Awaited<ReturnType<typeof catalogRemnantAlertsFor>>
  >({});
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentTick, setRecentTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scope = pickerCatalogScope({ category: defaultCategory, key: contextKey });
  const narrowed = !!(scope.categories?.length || scope.browseTokens?.length);
  const categoryKey = searchAll ? "" : (scope.categories ?? []).join(",");
  const browseKey = searchAll ? "" : (scope.browseTokens ?? []).join(",");
  const categories = categoryKey ? categoryKey.split(",") : null;
  const browseTokens = browseKey ? browseKey.split(",") : null;

  // Keep the field in sync when the line's product changes elsewhere. Any change
  // to the selected product (pick / swap / clear) drops back to the display pill.
  useEffect(() => {
    setQ(initialLabel);
    setEditing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, initialLabel]);

  // Close when clicking outside.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
        setAdding(false);
        setEditing(false);
        setQ(initialLabel);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open, initialLabel]);

  // Reset "search all" when the question changes.
  useEffect(() => {
    setSearchAll(false);
  }, [defaultCategory, contextKey]);

  // Scoped browse can start before the dropdown opens. Unscoped search waits
  // for the salesperson to open it — that path scores the whole catalog.
  useEffect(() => {
    if (adding) return;
    const scoped = !!(categories?.length || browseTokens?.length);
    if (!open && !scoped) return;
    const term = open ? (q.trim() === initialLabel.trim() ? "" : q.trim()) : "";
    const key = searchCacheKey(purpose, categories, browseTokens, term);
    const cached = catalogSearchCache.get(key);
    if (cached) {
      setResults(cached.rows);
      setLoading(false);
      if (Date.now() - cached.at < CATALOG_CACHE_FRESH_MS) return;
    } else {
      setLoading(true);
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const rows = await loadCatalogSearch(key, term, purpose, categories, browseTokens);
        if (cancelled) return;
        setResults(rows);
        setLoading(false);
        const ids = rows.filter((p) => p.track_stock).map((p) => p.id);
        if (!ids.length) {
          setRemnantAlerts({});
          return;
        }
        const alerts = await catalogRemnantAlertsFor(ids);
        if (!cancelled) setRemnantAlerts(alerts);
      } catch {
        if (!cancelled) {
          if (!cached) setResults([]);
          setRemnantAlerts({});
          setLoading(false);
        }
      }
    }, cached ? 0 : categories?.length ? 80 : 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open, adding, initialLabel, purpose, categoryKey, browseKey]);

  const matches = results;
  const onHandLabel = (p: Product) => {
    const remnantItems = remnantAlerts[p.id]?.items ?? [];
    // Exclusive carpet-tile catalog picker on-hand mixed-product SUM is not the order — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
    // Hard-surface catalog picker leftover planted on-hand mixed-product SUM stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage.
    const remnantUnits = remnantItems.map((i) => (i.unit || "").trim());
    const mixedRemnant = new Set(remnantUnits).size > 1;
    return mixedRemnant ? (remnantItems.length > 1 ? `In stock across ${remnantItems.length} pieces` : "In stock as a remnant/roll") : `In stock: ${p.on_hand} ${p.unit}`;
  };

  // Reset the highlight when the list changes; keep it in range.
  useEffect(() => {
    setActiveIndex(0);
  }, [q, open]);

  // Keep the highlighted row scrolled into view.
  useEffect(() => {
    if (!open || adding) return;
    const el = listRef.current?.children[activeIndex] as
      | HTMLElement
      | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, adding]);

  const choose = (p: Product) => {
    rememberPicked(p);
    setRecentTick((n) => n + 1);
    if (value && p.id !== value) {
      setPending(p);
      setOpen(false);
      return;
    }
    onPick(p);
    setOpen(false);
    if (!value) setQ("");
  };
  const liveTerm = open ? (q.trim() === initialLabel.trim() ? "" : q.trim()) : "";
  const recentRows = (recentTick >= 0 ? recentPicked : []).filter(
    (p) => !categories || categories.includes(p.category),
  );

  // total = number of product rows; index === total is the "Add to catalog" row.
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((i) => Math.min(i + 1, matches.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (!open || adding) return;
      e.preventDefault();
      if (activeIndex < matches.length) {
        const p = matches[activeIndex];
        if (p) choose(p);
      } else {
        setAdding(true); // highlighted the "Add to catalog" row
        setOpen(false);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
      setAdding(false);
      setEditing(false);
      setQ(initialLabel);
    }
  };

  const swapRate = pending ? pickerSwapRate(pending, purpose) : null;

  return (
    <div ref={boxRef} className="relative">
      <label className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>

      {/* CONFIRM A SWAP — what's actually about to change, before it changes.
          The unit is spelled out because it drives the pricing: a sq ft rate on
          a line that bills per square yard gets multiplied by nine. */}
      {pending ? (
        <div className="mb-2 rounded-lg border border-primary/50 bg-primary/5 p-3">
          <div className="text-sm font-semibold">Change this line&apos;s product?</div>
          <div className="mt-2 space-y-1 text-sm">
            <div className="flex items-baseline gap-2">
              <span className="w-10 shrink-0 text-xs text-muted-foreground">from</span>
              <span className="min-w-0 break-words text-muted-foreground line-through">
                {initialLabel || "the current product"}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="w-10 shrink-0 text-xs text-muted-foreground">to</span>
              <span className="min-w-0 break-words font-medium">
                {productLabel(pending)}
              </span>
            </div>
          </div>
          <p className="mt-2 rounded-md bg-background/60 px-2 py-1.5 text-xs text-muted-foreground">
            {purpose === "cost" ? "Vendor cost becomes" : "Sell price becomes"}{" "}
            <span className={cn("font-semibold", swapRate?.needed ? "text-amber-700" : "text-foreground")}>
              {swapRate?.label} per {swapRate?.unit}
            </span>
            {pending.category ? (
              <> · {PRODUCT_CATEGORY_LABELS[pending.category]}</>
            ) : null}
            . This replaces the line&apos;s{" "}
            {purpose === "cost" ? "cost" : "price"}, unit and category — anything you
            typed over them is lost.
          </p>
          <div className="mt-2.5 flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                rememberPicked(pending);
                setRecentTick((n) => n + 1);
                onPick(pending);
                setPending(null);
                setEditing(false);
              }}
            >
              <Check className="size-4" /> Use this product
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPending(null)}
            >
              Keep what I had
            </Button>
          </div>
        </div>
      ) : null}
      {value && !editing ? (
        /* SELECTED — show the product once, as a display. No text box to re-type
           into: "Change" reopens the search to swap it, "×" clears it. */
        <div
          className={cn(
            "flex items-start gap-2 rounded-md border border-input bg-muted/40 px-3 py-2 shadow-sm",
            fullWidth ? "min-h-11 w-full" : "min-h-9 w-full sm:w-80",
          )}
        >
          <Check className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug">
            {initialLabel || "Selected product"}
          </span>
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setQ("");
              setOpen(true);
            }}
            className="mt-0.5 shrink-0 text-xs font-medium text-primary hover:underline"
          >
            Change
          </button>
          <button
            type="button"
            onClick={() => {
              onPick(null);
              setEditing(false);
              setQ("");
              setOpen(false);
            }}
            className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="Clear product"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <div className={cn("relative w-full", fullWidth ? "" : "sm:w-72")}>
          <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
              setAdding(false);
            }}
            onFocus={(e) => {
              // A line that already has a product does not pop the catalog on
              // focus — that used to cover the editor before you meant to
              // change anything. An empty add box does, so you can type.
              e.currentTarget.select();
              if (openOnFocus) setOpen(true);
            }}
            onKeyDown={onKeyDown}
            autoFocus={editing}
            placeholder={
              scope.label === "Padding" && !searchAll
                ? "Search padding — 7/16, 8lb, or a name"
                : scope.label && !searchAll
                  ? `Search ${scope.label.toLowerCase()} — color, style, or number`
                  : "Color, style, style #, or color #"
            }
            className={cn(inputSm, "w-full pl-9 pr-9 text-base", fullWidth ? "h-12" : "h-11")}
          />
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Hide the catalog" : "Browse the catalog"}
            aria-expanded={open}
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ChevronDown
              className={cn("size-4 transition-transform", open && "rotate-180")}
            />
          </button>
        </div>
      )}

      {open ? (
        <div
          className={cn(
            "absolute z-30 mt-1 overflow-hidden rounded-lg border bg-popover shadow-xl",
            fullWidth ? "w-full" : "w-[min(42rem,calc(100vw-1.5rem))]",
          )}
        >
          {
            <>
              {narrowed ? (
                <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs">
                  <span className="font-medium text-foreground">
                    {searchAll ? "All products" : scope.label}
                  </span>
                  <button
                    type="button"
                    className="font-medium text-primary hover:underline"
                    onClick={() => setSearchAll((v) => !v)}
                  >
                    {searchAll ? `Back to ${scope.label}` : "Search all products"}
                  </button>
                </div>
              ) : null}
              {!liveTerm && recentRows.length ? (
                <div className="border-b px-3 py-1.5">
                  <p className="text-[11px] font-medium text-muted-foreground">Recently used</p>
                  <div className="mt-1 flex flex-col">
                    {recentRows.slice(0, 4).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="truncate rounded px-1 py-1 text-left text-sm hover:bg-muted"
                        onClick={() => choose(p)}
                      >
                        {productLabel(p)}
                        {(p.color ?? "").trim()
                          ? ` · Color ${(p.color ?? "").trim()}`
                          : ""}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div ref={listRef} className="max-h-[min(65vh,32rem)] overflow-y-auto overscroll-contain py-1">
                {matches.length === 0 ? (
                  <p className="px-3 py-3 text-sm text-muted-foreground">
                    {loading ? "Searching…" : "No match in the catalog."}
                  </p>
                ) : (
                  matches.map((p, i) => {
                    const isCarpet = p.category === "carpet";
                    const money = pickerMoney(p, purpose);
                    const showCost =
                      purpose !== "identity" &&
                      (viewerRole
                        ? roleMaySeeCatalogCost(viewerRole, purpose)
                        : !money.cost.missing);
                    const showMargin =
                      purpose === "sell" && roleMaySeeCatalogMargin(viewerRole);
                    const margin =
                      showMargin && !money.cost.missing && !money.sell.missing
                        ? catalogMarginPct(money.cost, money.sell)
                        : null;
                    // Exclusive carpet-tile catalog picker boxed rate onto sq yd is $/coverage, not 1:1 — mixed stretch-in + tile and unanswered carpet stay 1:1. Wrap / count How many stays 1:1. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                    const carpetInstallSystems = catalogCarpetInstallSystemsForBoxedRate(p);
                    const boxedArea = boxedCartonAreaTakeoffAllowed({
                      family: familyFromCatalogCategory(p.category ?? "other"),
                      productUnit: p.unit,
                      sqftPerBox: Number(p.sqft_per_box) > 0 ? Number(p.sqft_per_box) : null,
                      carpetInstallSystems,
                    });
                    const rate = money.primary.amount;
                    const showPerSqyd =
                      isCarpet &&
                      !money.needed &&
                      rate != null &&
                      (isAreaUnit(p.unit) || boxedArea);
                    const perSqyd =
                      showPerSqyd && rate != null
                        ? catalogRateInLineUnit(
                            rate,
                          {
                            unit: p.unit,
                            category: p.category,
                            sqft_per_box: p.sqft_per_box,
                            carpetInstallSystems,
                          },
                          true,
                        )
                      : null;
                    // Hard-surface catalog picker boxed rate onto sq ft is $/coverage, not 1:1. Wrap / count How many stays 1:1. Do not invent coverage.
                    const showPerSqft =
                      !isCarpet && boxedArea && !money.needed && rate != null;
                    const perSqft =
                      showPerSqft && rate != null
                        ? catalogRateInLineUnit(
                            rate,
                            {
                              unit: p.unit,
                              category: p.category,
                              sqft_per_box: p.sqft_per_box,
                            },
                            false,
                          )
                        : null;
                    // Hard-surface catalog picker cost line boxed rate onto sq ft is $/coverage, not 1:1. Wrap / count How many stays 1:1. Do not invent coverage.
                    // Exclusive carpet-tile catalog picker cost line boxed rate onto sq yd is $/coverage, not 1:1 — mixed stretch-in + tile and unanswered carpet stay 1:1. Wrap / count How many stays 1:1. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                    const costAmount = money.cost.amount;
                    const costLine =
                      isCarpet && boxedArea && costAmount != null
                        ? catalogRateInLineUnit(
                            costAmount,
                            {
                              unit: p.unit,
                              category: p.category,
                              sqft_per_box: p.sqft_per_box,
                              carpetInstallSystems,
                            },
                            true,
                          )
                        : !isCarpet && boxedArea && costAmount != null
                          ? catalogRateInLineUnit(
                              costAmount,
                              {
                                unit: p.unit,
                                category: p.category,
                                sqft_per_box: p.sqft_per_box,
                              },
                              false,
                            )
                          : costAmount;
                    // Hard-surface catalog picker cost line boxed rate onto sq ft shows /sq ft, not native /box 1:1. Wrap / count How many stays 1:1. Do not invent coverage.
                    // Exclusive carpet-tile catalog picker cost line boxed rate onto sq yd shows /sq yd, not native /box 1:1 — mixed stretch-in + tile and unanswered carpet stay 1:1. Wrap / count How many stays 1:1. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                    const costUnit =
                      isCarpet && boxedArea && costAmount != null
                        ? "sq yd"
                        : !isCarpet && boxedArea && costAmount != null
                          ? "sq ft"
                          : p.unit;
                    // Hard-surface catalog picker clearance badge boxed rate onto sq ft is $/coverage, not 1:1. Wrap / count How many stays 1:1. Do not invent coverage.
                    // Exclusive carpet-tile catalog picker clearance badge boxed rate onto sq yd is $/coverage, not 1:1 — mixed stretch-in + tile and unanswered carpet stay 1:1. Wrap / count How many stays 1:1. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                    const clearanceAmount = p.clearance_price;
                    const clearanceLine =
                      isCarpet && boxedArea && clearanceAmount != null
                        ? catalogRateInLineUnit(
                            clearanceAmount,
                            {
                              unit: p.unit,
                              category: p.category,
                              sqft_per_box: p.sqft_per_box,
                              carpetInstallSystems,
                            },
                            true,
                          )
                        : !isCarpet && boxedArea && clearanceAmount != null
                          ? catalogRateInLineUnit(
                              clearanceAmount,
                              {
                                unit: p.unit,
                                category: p.category,
                                sqft_per_box: p.sqft_per_box,
                              },
                              false,
                            )
                          : clearanceAmount;
                    const clearanceUnit =
                      isCarpet && boxedArea && clearanceAmount != null
                        ? "sq yd"
                        : !isCarpet && boxedArea && clearanceAmount != null
                          ? "sq ft"
                          : p.unit;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => {
                          // Replacing an existing product? Stage it and ask.
                          // A first pick on an empty line commits straight away
                          // — there's nothing to lose and nothing to compare.
                          if (value && p.id !== value) {
                            setPending(p);
                            setOpen(false);
                            return;
                          }
                          choose(p);
                        }}
                        className={cn(
                          "flex w-full items-start justify-between gap-3 border-b border-border/40 px-3.5 py-3 text-left last:border-b-0",
                          i === activeIndex ? "bg-muted/70" : "hover:bg-muted/60",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-1.5 text-[15px] font-semibold leading-snug">
                            {p.id === value ? (
                              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                            ) : null}
                            <span className="break-words">{productLabel(p)}</span>
                          </span>
                          {(p.color ?? "").trim() ? (
                            <span className="mt-0.5 block text-sm font-medium">
                              Color: {(p.color ?? "").trim()}
                            </span>
                          ) : null}
                          {(() => {
                            const detail = catalogPickerDetail({
                              name: p.name,
                              manufacturer: p.manufacturer,
                              style: p.style,
                              color: p.color,
                              sku: p.sku,
                              notes: p.notes,
                              categoryLabel: PRODUCT_CATEGORY_LABELS[p.category],
                            });
                            if (!detail) return null;
                            return (
                              <span className="mt-0.5 block break-words text-xs text-muted-foreground">
                                {detail}
                              </span>
                            );
                          })()}
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {p.clearance && p.clearance_price != null ? (
                              <span className="inline-block rounded bg-amber-200 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                                🔖 Clearance {formatMoney(clearanceLine ?? 0)}/
                                {clearanceUnit}
                              </span>
                            ) : null}
                            {p.track_stock ? (
                              <span
                                className={cn(
                                  "inline-block rounded px-1.5 py-0.5 text-xs font-medium",
                                  p.on_hand > 0
                                    ? "bg-emerald-100 text-emerald-700"
                                    : "bg-amber-100 text-amber-700",
                                )}
                              >
                                {p.on_hand > 0
                                  ? onHandLabel(p)
                                  : "Out of stock — order"}
                              </span>
                            ) : null}
                            {(() => {
                              const mill = millFactLabel({
                                availableQty: p.mill_available,
                                availableUom: p.mill_uom,
                                rollWidthFt: p.mill_width_ft,
                                rollLengthFt: p.mill_length_ft,
                              });
                              if (!mill) return null;
                              return (
                                <span className="inline-block rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800">
                                  {mill}
                                </span>
                              );
                            })()}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          {purpose === "identity" ? null : (
                            <>
                              <span
                                className={cn(
                                  "block font-medium tabular-nums",
                                  money.needed && "text-amber-700",
                                )}
                              >
                                {money.label}
                                {money.needed ? null : (
                                  <span className="font-normal text-muted-foreground">
                                    /{p.unit}
                                  </span>
                                )}
                              </span>
                              {isCarpet && showPerSqyd && perSqyd != null ? (
                                <span className="block text-xs font-medium tabular-nums text-primary">
                                  {formatMoney(perSqyd)}/sq yd
                                </span>
                              ) : null}
                              {showPerSqft && perSqft != null ? (
                                <span className="block text-xs font-medium tabular-nums text-primary">
                                  {formatMoney(perSqft)}/sq ft
                                </span>
                              ) : null}
                              {showCost && !money.cost.missing ? (
                                <span className="block text-xs tabular-nums text-muted-foreground">
                                  cost {formatMoney(costLine ?? 0)}/
                                  {costUnit}
                                  {showMargin && margin != null
                                    ? ` · ${Math.round(margin)}% gm`
                                    : ""}
                                </span>
                              ) : null}
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <div className="border-t p-1">
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(matches.length)}
                  onClick={() => {
                    setAdding(true);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded px-2 py-2 text-sm font-medium text-primary",
                    activeIndex === matches.length
                      ? "bg-primary/10"
                      : "hover:bg-primary/5",
                  )}
                >
                  <Plus className="size-4" />
                  Add{q.trim() ? ` “${q.trim()}”` : " a new product"} to catalog
                </button>
              </div>
            </>
          }
        </div>
      ) : null}

      {/* Add a product — roomy modal so every field (unit, cost, price) is clear. */}
      <Dialog
        open={adding}
        onOpenChange={(o) => {
          setAdding(o);
          if (!o) setOpen(false);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a product</DialogTitle>
            <DialogDescription>
              Saved to your catalog so it&apos;s reusable — with its own unit,
              cost, and price. Pick the unit carefully: it drives the pricing math.
            </DialogDescription>
          </DialogHeader>
          <AddProductForm
            initialName={q}
            initialCategory={defaultCategory}
            onCancel={() => {
              setAdding(false);
              setOpen(false);
            }}
            onCreated={(p) => {
              onCreated(p);
              setOpen(false);
              setAdding(false);
            }}
            onUseOnce={
              onUseOnce
                ? (input) => {
                    onUseOnce(input);
                    setOpen(false);
                    setAdding(false);
                  }
                : undefined
            }
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AddProductForm({
  initialName,
  initialCategory,
  onCancel,
  onCreated,
  onUseOnce,
}: {
  initialName: string;
  initialCategory?: string;
  onCancel: () => void;
  onCreated: (p: Product) => void;
  onUseOnce?: (input: CustomProductInput) => void;
}) {
  const [saving, startSave] = useTransition();
  const [unitTouched, setUnitTouched] = useState(false);
  const [f, setF] = useState({
    name: initialName,
    manufacturer: "",
    style: "",
    color: "",
    category: isCatalogProductCategory(initialCategory) ? initialCategory : "",
    unit: defaultUnitForCategory(
      isCatalogProductCategory(initialCategory) ? initialCategory : "",
    ),
    sku: "",
    material_rate: "",
    labor_rate: "",
    coverage_sqft: "",
    coverage_thickness_in: "",
    piece_length_in: "",
    specs: {} as Record<string, string>,
  });
  const set = (patch: Partial<typeof f>) => setF((p) => ({ ...p, ...patch }));
  // Changing the category re-suggests the unit — until the user picks one
  // themselves, at which point their choice sticks.
  const setCategory = (category: string) => {
    if (!isCatalogProductCategory(category)) return;
    setF((p) => ({
      ...p,
      category,
      unit: unitTouched ? p.unit : defaultUnitForCategory(category),
      // Drop the previous kind's specs. Filling in a carpet's face weight and
      // then switching to LVP would otherwise write "22 oz face weight" onto a
      // plank — the fields disappear from the form but the values don't.
      specs: {},
    }));
  };
  const pickUnit = (unit: string) => {
    setUnitTouched(true);
    set({ unit });
  };

  const save = () =>
    startSave(async () => {
      if (!f.name.trim()) {
        toast.error("Give the product a name.");
        return;
      }
      if (!isCatalogProductCategory(f.category)) {
        toast.error("Pick a material category. Labor is not a product.");
        return;
      }
      const res = await createProductInline(f);
      if (res.error || !res.product) {
        toast.error(res.error ?? "Couldn't add product.");
        return;
      }
      toast.success("Added to catalog");
      onCreated(res.product);
    });

  const useOnce = () => {
    if (!f.name.trim()) {
      toast.error("Give the product a name.");
      return;
    }
    onUseOnce?.(f);
  };

  const allowedUnits = unitsForCategory(f.category);
  const specFields = specFieldsFor(f.category);
  const setSpec = (key: string, value: string) =>
    setF((p) => ({ ...p, specs: { ...p.specs, [key]: value } }));
  const rateLbl = `$ / ${unitLabel(f.unit) || "unit"}`;
  const previewCost = catalogUnitCost({
    material_rate: f.material_rate,
    vendors: [],
  });
  const previewSell = catalogSellPrice({
    material_rate: f.material_rate,
    labor_rate: f.labor_rate,
    category: f.category,
    targetMarginPct: 40,
    freightMarkupPct: 0,
  });

  return (
    <div className="space-y-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          Product name *
        </label>
        <Input
          autoFocus
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="e.g. Mapei self-leveler"
          className="h-10"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Input
          value={f.manufacturer}
          onChange={(e) => set({ manufacturer: e.target.value })}
          placeholder="Manufacturer"
          className="h-10"
        />
        <Input
          value={f.style}
          onChange={(e) => set({ style: e.target.value })}
          placeholder="Style"
          className="h-10"
        />
        <Input
          value={f.color}
          onChange={(e) => set({ color: e.target.value })}
          placeholder="Color"
          className="h-10"
        />
        <Input
          value={f.sku}
          onChange={(e) => set({ sku: e.target.value })}
          placeholder="SKU / item #"
          className="h-10"
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          Category
        </label>
        <SegmentedField
          size="sm"
          value={f.category}
          onChange={setCategory}
          options={CATALOG_PRODUCT_CATEGORIES.map((c) => ({
            value: c,
            label: PRODUCT_CATEGORY_LABELS[c],
          }))}
        />
      </div>

      {/* Unit — the one thing you can't get wrong. Prominent, tap to choose. */}
      <div className="rounded-lg border bg-muted/30 p-2.5">
        <label className="mb-1.5 block text-xs font-semibold">
          Sold by <span className="text-destructive">*</span>
          <span className="ml-1 font-normal text-muted-foreground">
            — how this item is priced
          </span>
        </label>
        {/* Only the units this category is actually sold in. Offering all twelve
            for a carpet is how a roll ends up priced per "each" — see
            unitsForCategory. "Other" still gets the full list. */}
        <div className="space-y-1.5">
          {(["area", "count"] as const).map((kind) => {
            const opts = allowedUnits.filter((u) => u.kind === kind);
            if (!opts.length) return null;
            return (
              <div key={kind} className="flex flex-wrap items-center gap-1.5">
                <span className="w-14 shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                  {kind === "area" ? "Area" : "By item"}
                </span>
                {opts.map((u) => (
                  <UnitChip
                    key={u.value}
                    label={u.label}
                    active={f.unit === u.value}
                    onClick={() => pickUnit(u.value)}
                  />
                ))}
              </div>
            );
          })}
          {/* Sold by the piece → we need the stick length, or a measured run in
              linear feet can't be turned into a piece count. Without it the
              trims step hides its "Linear ft" box entirely and you're left
              working the number out yourself. */}
          {f.unit === "each" || f.unit === "pc" ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="w-14 shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                Length
              </span>
              <Input
                type="number"
                inputMode="decimal"
                value={f.piece_length_in}
                onChange={(e) => set({ piece_length_in: e.target.value })}
                placeholder={`${TYPICAL_PIECE_LENGTH_IN} typical`}
                className={cn(inputSm, "h-9 w-24")}
              />
              <span className="text-xs text-muted-foreground">
                inches per piece — blank leaves TBD; {TYPICAL_PIECE_LENGTH_IN}&quot; is typical, not assumed
              </span>
            </div>
          ) : null}

          {billsBySquareYard(f.category) ? (
            <p className="text-[11px] text-muted-foreground">
              {f.category === "underlayment"
                ? "Carpet pad is sold by the square yard; laminate underlayment usually by the square foot."
                : "Carpet and sheet vinyl are sold by the square yard — enter the price you pay per yard."}
            </p>
          ) : !f.unit ? (
            <p className="text-[11px] text-amber-800 dark:text-amber-200">
              Choose the unit this product is sold in before you price it.
              {/* Unit TBD — pick how this is sold. We do not plant sq ft on Other / adhesive. */}
            </p>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            Our cost ({rateLbl})
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            value={f.material_rate}
            onChange={(e) => set({ material_rate: e.target.value })}
            placeholder="cost"
            className="h-10"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            Install rate ({rateLbl}) — optional
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            value={f.labor_rate}
            onChange={(e) => set({ labor_rate: e.target.value })}
            placeholder="install"
            className="h-10"
          />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {previewCost.missing
          ? "No cost yet — the estimate line will show PRICE NEEDED until you enter one."
          : `At the shop’s 40% target margin this sells for ${formatCatalogPrice(previewSell, formatMoney)} / ${unitLabel(f.unit) || "unit"}.`}
      </p>

      {/* ── What this KIND of product is described by ──────────────────────
          Carpet gets face weight, fibre and a 12'/15' roll. Sheet vinyl gets a
          wear layer and a 6'/12' roll. LVP gets wear layer, thickness and sq ft
          per box. A bag of patch gets none of it. Everything used to be shown
          to everything, which is why it read as noise. */}
      {specFields.length ? (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-2.5">
          <label className="mb-2 block text-xs font-semibold">
            {PRODUCT_CATEGORY_LABELS[f.category as keyof typeof PRODUCT_CATEGORY_LABELS] ??
              "Product"}{" "}
            specs
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            {specFields.map((sf) => (
              <div key={sf.key} className={sf.kind === "text" ? "sm:col-span-2" : undefined}>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {sf.label}
                </label>
                {sf.kind === "choice" ? (
                  <select
                    value={f.specs[sf.key] ?? ""}
                    onChange={(e) => setSpec(sf.key, e.target.value)}
                    className={cn(inputSm, "h-10 w-full")}
                  >
                    <option value="">—</option>
                    {(sf.options ?? []).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    type={sf.kind === "number" ? "number" : "text"}
                    inputMode={sf.kind === "number" ? "decimal" : undefined}
                    step="0.01"
                    min="0"
                    value={f.specs[sf.key] ?? ""}
                    onChange={(e) => setSpec(sf.key, e.target.value)}
                    className="h-10"
                  />
                )}
                {sf.hint ? (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{sf.hint}</p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Coverage — prep goods (self-leveler / patch) sold by the bag. Powers the
          estimate bag calculator. Shown for count units only. */}
      {!isAreaUnit(f.unit) ? (
        <div className="rounded-lg border bg-muted/30 p-2.5">
          <label className="mb-1.5 block text-xs font-semibold">
            Coverage — prep goods (optional)
          </label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">SF / bag</label>
              <Input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={f.coverage_sqft}
                onChange={(e) => set({ coverage_sqft: e.target.value })}
                placeholder="e.g. 28"
                className="h-10"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">at thickness (in)</label>
              <Input
                type="number"
                step="0.0001"
                min="0"
                inputMode="decimal"
                value={f.coverage_thickness_in}
                onChange={(e) => set({ coverage_thickness_in: e.target.value })}
                placeholder='0.25 for 1/4"'
                className="h-10"
              />
            </div>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Blank thickness = flat coverage (primers/adhesives). Self-levelers
            scale: e.g. 28 SF @ 1/4&quot;.
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {onUseOnce ? (
          <Button type="button" variant="outline" onClick={useOnce} disabled={saving}>
            Use once
          </Button>
        ) : null}
        <Button type="button" onClick={save} disabled={saving}>
          {saving ? "Adding…" : "Add to catalog"}
        </Button>
      </div>
      {onUseOnce ? (
        <p className="text-[11px] text-muted-foreground">
          <strong>Use once</strong> puts it on this estimate only.{" "}
          <strong>Add to catalog</strong> also saves it for next time (name, unit,
          cost & price) so it&apos;s reusable.
        </p>
      ) : null}
    </div>
  );
}

function UnitChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-md border px-2.5 py-1 text-sm font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-input hover:bg-muted",
      )}
    >
      {label}
    </button>
  );
}
