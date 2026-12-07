/**
 * Guided Estimate product price → estimate line.
 *
 * Catalog cost and customer sell stay separate. A selling price the
 * salesperson types is the line sell (`material_rate`). It is not written
 * into cost, and it is not run through target-margin a second time.
 * A missing catalog cost with no typed sell stays unresolved — the line
 * must show PRICE NEEDED, not a $0 price.
 */
import { PRICE_NEEDED } from "@/lib/catalog-pricing";
import { lineTotal, marginPct, type CalcLine } from "@/lib/estimate-calc";

const num = (v: number | string | null | undefined): number => {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

const cents = (n: number) => Math.round(n * 100) / 100;

export type GuidedProductRates = {
  /** Customer unit sell. Null when the price is unresolved. */
  material_rate: number | null;
  /** Catalog / vendor cost in the line's billing unit. Never the typed sell. */
  material_cost: number;
  unresolved: boolean;
  /** True when the salesperson typed the sell. Catalog-derived sells stay unlocked and still transfer into the builder. */
  sellLocked: boolean;
};

/**
 * A price typed on a trim row or on stair labor is the customer sell.
 * It is not catalog cost, and it is not marked up again on the way into Builder.
 */
export function guidedTypedCustomerSell(typed: string | number | null | undefined): {
  material_rate: number;
  material_cost: number;
  sellLocked: boolean;
} {
  const sell = cents(num(typed));
  return {
    material_rate: sell > 0 ? sell : 0,
    material_cost: 0,
    sellLocked: sell > 0,
  };
}

export function resolveGuidedProductRates(args: {
  /** Catalog cost already converted into the line billing unit. Ignored when missing. */
  catalogCostInLineUnit: number;
  costMissing: boolean;
  /** Raw selling-price input in the line billing unit. Blank = use derived catalog sell. */
  enteredSell: string;
  /** sellMaterialFromTargetMargin(catalog cost). Not applied to a typed sell. */
  derivedSell: number;
}): GuidedProductRates {
  const typed = num(args.enteredSell);
  if (typed > 0) {
    return {
      material_rate: cents(typed),
      material_cost: args.costMissing ? 0 : cents(num(args.catalogCostInLineUnit)),
      unresolved: false,
      sellLocked: true,
    };
  }
  const cost = args.costMissing ? 0 : cents(num(args.catalogCostInLineUnit));
  const derived = args.costMissing ? 0 : cents(num(args.derivedSell));
  if (!args.costMissing && derived > 0) {
    return {
      material_rate: derived,
      material_cost: cost,
      unresolved: false,
      sellLocked: false,
    };
  }
  return {
    material_rate: null,
    material_cost: 0,
    unresolved: true,
    sellLocked: false,
  };
}

/**
 * Sell written onto the estimate. Guided prices transfer as shown on the
 * review — a typed sell and a catalog-derived sell both stay, including when
 * the salesperson opens the builder to fix them. Unresolved stays 0 in the
 * NOT NULL column; the builder hydrates that as PRICE NEEDED.
 */
export function guidedLineSellForSave(line: {
  material_rate: number | null;
}): number {
  return persistGuidedSell(line.material_rate);
}

/** DB material_rate is NOT NULL. Unresolved stores 0; the UI must not call that a price. */
export function persistGuidedSell(rate: number | null | undefined): number {
  const n = num(rate);
  return n > 0 ? cents(n) : 0;
}

/**
 * Gross margin to persist on a guided line so the builder can price by
 * profit % without rediscovering cost/sell. Null = follow the estimate target.
 */
export function guidedLineMarginPct(line: {
  category?: string | null;
  material_cost?: number | string | null;
  material_rate?: number | string | null;
  labor_cost?: number | string | null;
  labor_rate?: number | string | null;
}): number | null {
  const laborOnly = line.category === "labor";
  const cost = laborOnly ? num(line.labor_cost) : num(line.material_cost);
  const sell = laborOnly ? num(line.labor_rate) : num(line.material_rate);
  if (!(cost > 0) || !(sell > 0)) return null;
  const m = marginPct(sell, cost);
  if (!Number.isFinite(m) || m < 0 || m >= 100) return null;
  return cents(m);
}

export function materialSellUnresolved(line: {
  category?: string | null;
  material_rate?: number | string | null;
  material_cost?: number | string | null;
  labor_rate?: number | string | null;
  /** A per-unit installed price is a real sell. */
  installed_rate?: number | string | null;
  /** A flat amount is a real sell. */
  flat_amount?: number | string | null;
}): boolean {
  if (line.category === "labor") return false;
  const sell = num(line.material_rate);
  const cost = num(line.material_cost);
  const labor = num(line.labor_rate);
  const installed = num(line.installed_rate);
  const flat = num(line.flat_amount);
  if (installed > 0 || flat > 0) return false;
  if (labor > 0 && sell <= 0 && cost <= 0) return false;
  return !(sell > 0) && !(cost > 0);
}

/** Builder field value. Unresolved 0 from the database becomes an empty sell, not "$0.00". */
export function hydrateBuilderMaterialRate(
  materialRate: number | string | null | undefined,
  materialCost: number | string | null | undefined,
  category?: string | null,
  laborRate?: number | string | null,
): string {
  if (
    materialSellUnresolved({
      category,
      material_rate: materialRate,
      material_cost: materialCost,
      labor_rate: laborRate,
    })
  ) {
    return "";
  }
  if (materialRate == null || materialRate === "") return "";
  return String(materialRate);
}

/** Review / Builder line amount. Unresolved is PRICE NEEDED, never formatMoney(0). */
export function guidedMaterialPriceLabel(
  line: {
    category?: string | null;
    material_rate?: number | string | null;
    material_cost?: number | string | null;
    labor_rate?: number | string | null;
  },
  extended: number,
  formatMoney: (n: number) => string,
): string {
  if (materialSellUnresolved(line)) return PRICE_NEEDED;
  return formatMoney(extended);
}

/**
 * Entered sell → stored line → reload → extended amount.
 * Uses the existing lineTotal (qty × sell × waste). Does not reprice from cost.
 */
export function roundTripGuidedMaterialPrice(args: {
  enteredSell: string;
  catalogCostInLineUnit: number;
  costMissing: boolean;
  derivedSell: number;
  quantity: number;
  wastePct?: number;
}): {
  sell: number;
  cost: number;
  hydratedSell: string;
  extended: number;
  unresolved: boolean;
  sellLocked: boolean;
} {
  const resolved = resolveGuidedProductRates(args);
  const sell = persistGuidedSell(resolved.material_rate);
  const cost = resolved.material_cost;
  const hydratedSell = hydrateBuilderMaterialRate(sell, cost, "carpet", 0);
  const calc: CalcLine = {
    line_type: "mat_labor",
    category: "carpet",
    unit: "sq yd",
    measure_unit: "sqyd",
    quantity: args.quantity,
    material_rate: hydratedSell,
    material_cost: cost,
    labor_rate: 0,
    labor_cost: 0,
    waste_pct: args.wastePct ?? 0,
  };
  return {
    sell,
    cost,
    hydratedSell,
    extended: lineTotal(calc),
    unresolved: materialSellUnresolved({
      category: "carpet",
      material_rate: hydratedSell,
      material_cost: cost,
    }),
    sellLocked: resolved.sellLocked,
  };
}
