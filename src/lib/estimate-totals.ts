/**
 * The only customer estimate total.
 *
 * A line total is quantity × rate, rounded to the cent. Waste belongs inside
 * the quantity the caller passes. Fuel is its own line. Car allowance and
 * commission are internal costs and are not arguments here.
 */

export const FUEL_LINE_LABEL = "Fuel charge";
/**
 * Id of the fuel line on an approval snapshot (the SQL builder,
 * build_estimate_approval_payload_live, writes the same literal). It is not a
 * real estimate line, so it is never copied onto the work order.
 */
export const FUEL_LINE_ID = "fuel-charge";

export interface EstimateMoneyLine {
  quantity: number;
  rate: number;
}

export interface EstimateTotalLine extends EstimateMoneyLine {
  /** Quantity × rate, rounded to the cent. */
  total: number;
  /** The synthetic fuel line. Product lines omit this. */
  fuel?: true;
}

export interface EstimateTotals {
  lines: EstimateTotalLine[];
  /** Fuel dollars on the bill. Zero when there is no flooring to bill. */
  fuel: number;
  /** Flooring line totals plus the fuel line. */
  subtotal: number;
  /** Discount on the flooring subtotal only. Fuel is not discounted. */
  discount: number;
  tax: number;
  total: number;
}

export function roundCents(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function money(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function discountOnFlooring(
  flooring: number,
  kind: string | null | undefined,
  value: number | string | null | undefined,
): number {
  const v = money(value);
  if (v <= 0 || flooring <= 0) return 0;
  const raw = kind === "percent" ? (flooring * v) / 100 : v;
  return roundCents(Math.min(raw, flooring));
}

/**
 * Customer bill for one estimate option.
 * Pass billed quantity and sell rate. Do not pass car allowance or commission.
 */
export function estimateTotals(args: {
  lines: EstimateMoneyLine[];
  discountKind?: string | null;
  discountValue?: number | string | null;
  taxRatePct?: number | string | null;
  fuelCharge?: number | string | null;
}): EstimateTotals {
  const product: EstimateTotalLine[] = args.lines.map((line) => {
    const quantity = money(line.quantity);
    const rate = money(line.rate);
    return { quantity, rate, total: roundCents(quantity * rate) };
  });
  const flooring = roundCents(product.reduce((sum, line) => sum + line.total, 0));
  const fuel =
    flooring > 0 ? roundCents(Math.max(0, money(args.fuelCharge))) : 0;
  const lines = [...product];
  if (fuel > 0) {
    lines.push({ quantity: 1, rate: fuel, total: fuel, fuel: true });
  }
  const discount = discountOnFlooring(flooring, args.discountKind, args.discountValue);
  const subtotal = roundCents(flooring + fuel);
  const taxable = roundCents(subtotal - discount);
  const tax = roundCents(taxable * (money(args.taxRatePct) / 100));
  return {
    lines,
    fuel,
    subtotal,
    discount,
    tax,
    total: roundCents(taxable + tax),
  };
}
