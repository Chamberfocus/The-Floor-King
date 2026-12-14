import {
  lineTotal,
  lineCost,
  optionCostTotals,
  customerBill,
  num,
  type CalcLine,
} from "@/lib/estimate-calc";
import {
  resolveCommission,
  type CommissionOverrideKind,
} from "@/lib/estimate-commission";

/**
 * THE profit calculation. One definition, used by every screen that shows a
 * margin — the live builder, the saved estimate, the invoice, job costing.
 *
 * Revenue is the flooring sale after discount, plus the fuel line. Car
 * allowance and commission are internal costs, so they come out of profit.
 * The salesperson's gas is a share of the fuel charge, not a second cost.
 */
export interface ProfitInputs {
  /** Freight & fees markup on material cost, as a percent (org settings). */
  freightMarkupPct?: number | string | null;
  /**
   * Fuel line on the customer bill (business_settings.job_fuel_charge).
   * `jobProfit` adds it to revenue. `allInProfit` only records it — pass
   * revenue that already includes it.
   */
  fuelCharge?: number | string | null;
  /** Salesperson's share of the gas charge. A payout, not a job cost. */
  fuelFee?: number | string | null;
  /** Fleet upkeep. An internal cost, not part of the customer price. */
  carAllowance?: number | string | null;
  /** Commission percent of the flooring sale. An internal cost. */
  commissionPct?: number | string | null;
  /** Per-estimate manual percent. Ignored when `commissionOverrideAmount` is set. */
  commissionOverridePct?: number | string | null;
  /** Per-estimate manual dollars. An internal cost, not added to the bill. */
  commissionOverrideAmount?: number | string | null;
}

export interface ProfitResult {
  subtotal: number;
  discount: number;
  /** Pre-tax, after any estimate-level discount. */
  revenue: number;
  /** Material at cost, already carrying the freight markup. */
  material: number;
  labor: number;
  /** material + labor. */
  cost: number;
  /** Fuel line included in revenue. */
  fuelCharge: number;
  /** Salesperson's share of that gas. Not subtracted from profit. */
  fuelFee: number;
  carAllowance: number;
  commission: number;
  commissionPct: number;
  /** True when this estimate's commission is a manual override, not org default. */
  commissionOverridden: boolean;
  commissionKind: CommissionOverrideKind;
  /** revenue − material − labor − car allowance − commission. */
  profit: number;
  /** profit ÷ revenue, as a percent. Zero revenue ⇒ 0. */
  margin: number;
}

/**
 * All-in profit when revenue is already known (e.g. invoice subtotal) and cost
 * is bare material + labor from the estimate. Freight is applied once here.
 *
 * Use this instead of reimplementing jobProfit's fee/freight math. Do not feed
 * already-freighted material into `materialBare` or freight is double-counted.
 */
export function allInProfit(
  args: {
    revenue: number;
    /** Optional bookkeeping; defaults keep the result shape filled. */
    subtotal?: number;
    discount?: number;
    /** Material cost BEFORE freight markup. */
    materialBare: number;
    labor: number;
  } & ProfitInputs,
): ProfitResult {
  const revenue = Number(args.revenue) || 0;
  const freightMult = 1 + num(args.freightMarkupPct) / 100;
  const material = (Number(args.materialBare) || 0) * freightMult;
  const labor = Number(args.labor) || 0;
  const hasRevenue = revenue > 0;
  const fuelCharge = hasRevenue ? num(args.fuelCharge) : 0;
  // Salesperson gas is a share of the fuel charge when that charge is known.
  // It is recorded for the owner and never subtracted from profit.
  const salespersonGas = hasRevenue
    ? fuelCharge > 0
      ? Math.min(Math.max(0, num(args.fuelFee)), fuelCharge)
      : Math.max(0, num(args.fuelFee))
    : 0;
  const carAllowance = hasRevenue ? Math.max(0, num(args.carAllowance)) : 0;
  // Commission is a percent of the flooring sale. Fuel is inside `revenue`
  // and is not commissioned. A dollar override is a fixed cost either way.
  const commissionBase = Math.max(
    0,
    Math.round((revenue - fuelCharge) * 100) / 100,
  );
  const resolved = hasRevenue
    ? resolveCommission(commissionBase, {
        defaultPct: args.commissionPct,
        overridePct: args.commissionOverridePct,
        overrideAmount: args.commissionOverrideAmount,
      })
    : {
        commission: 0,
        commissionPct: 0,
        kind: "none" as const,
        overridden: false,
      };
  const cost = material + labor + carAllowance + resolved.commission;
  const profit = revenue - cost;
  const subtotal = args.subtotal ?? revenue;
  const discount = args.discount ?? 0;

  return {
    subtotal,
    discount,
    revenue,
    material,
    labor,
    cost,
    fuelCharge,
    fuelFee: salespersonGas,
    carAllowance,
    commission: resolved.commission,
    commissionPct: resolved.commissionPct,
    commissionOverridden: resolved.overridden,
    commissionKind: resolved.kind,
    profit,
    margin: revenue > 0 ? (profit / revenue) * 100 : 0,
  };
}

export function jobProfit(
  lines: CalcLine[],
  opts: {
    discountKind?: string | null;
    discountValue?: number | string | null;
  } & ProfitInputs = {},
): ProfitResult {
  const bill = customerBill(lines, {
    discountKind: opts.discountKind,
    discountValue: opts.discountValue,
    taxRatePct: 0,
    fuelCharge: opts.fuelCharge,
  });
  const subtotal = Math.round((bill.subtotal - bill.fuel) * 100) / 100;
  const discount = bill.discount;
  const revenue = Math.round((bill.subtotal - bill.discount) * 100) / 100;
  const flooringBase = Math.max(0, Math.round((revenue - bill.fuel) * 100) / 100);
  const resolved =
    flooringBase > 0
      ? resolveCommission(flooringBase, {
          defaultPct: opts.commissionPct,
          overridePct: opts.commissionOverridePct,
          overrideAmount: opts.commissionOverrideAmount,
        })
      : {
          commission: 0,
          commissionPct: 0,
          kind: "none" as const,
          overridden: false,
        };
  const fuelCharge = bill.fuel;
  const salespersonGas =
    fuelCharge > 0
      ? Math.min(Math.max(0, num(opts.fuelFee)), fuelCharge)
      : 0;
  const carAllowance = revenue > 0 ? Math.max(0, num(opts.carAllowance)) : 0;

  // optionCostTotals already applies quantity, waste, the flat-line rule, and
  // the labor-line rule. Reusing it is the whole point — a second split here is
  // how the two definitions diverged in the first place.
  const ct = optionCostTotals(lines);
  const result = allInProfit({
    revenue,
    subtotal,
    discount,
    materialBare: ct.material,
    labor: ct.labor,
    freightMarkupPct: opts.freightMarkupPct,
    fuelCharge,
    fuelFee: salespersonGas,
    carAllowance,
    // Commission is a percent of the flooring sale, not of revenue that
    // already includes the fuel line.
    commissionOverrideAmount: resolved.commission,
    commissionPct: resolved.commissionPct,
  });
  return {
    ...result,
    commission: resolved.commission,
    commissionPct: resolved.commissionPct,
    commissionOverridden: resolved.overridden,
    commissionKind: resolved.kind,
  };
}

/**
 * A single line's margin, on the same cost basis as the job (freight included).
 *
 * Fuel, car allowance, and commission sit on the job, not on one line, so a
 * line still reads the flooring margin. `marginShortfall` names lines priced
 * under the flooring target.
 */
export function lineMargin(
  line: CalcLine,
  freightMarkupPct?: number | string | null,
): number {
  const sell = lineTotal(line);
  if (sell <= 0) return 0;
  const ct = optionCostTotals([line]);
  const cost = ct.material * (1 + num(freightMarkupPct) / 100) + ct.labor;
  return ((sell - cost) / sell) * 100;
}

/** A line priced below the target, with the dollars that costs. */
export interface OffTargetLine {
  index: number;
  description: string;
  margin: number;
  sell: number;
  /** Extra revenue this line would carry at the target margin. */
  shortfall: number;
}

/**
 * Why the job margin misses the target, line by line.
 *
 * A blended margin below target is usually not a bug — it is one or two lines
 * priced deliberately low, and the app should say which rather than leave the
 * estimator to wonder whether the arithmetic is broken.
 */
export function marginShortfall(
  lines: CalcLine[],
  targetPct: number | string | null | undefined,
  freightMarkupPct?: number | string | null,
): { target: number; offTarget: OffTargetLine[]; totalShortfall: number } {
  const target = num(targetPct);
  const offTarget: OffTargetLine[] = [];
  if (target <= 0 || target >= 100) return { target, offTarget, totalShortfall: 0 };

  lines.forEach((l, index) => {
    const sell = lineTotal(l);
    if (sell <= 0) return;
    const m = lineMargin(l, freightMarkupPct);
    if (m >= target - 0.05) return;
    const ct = optionCostTotals([l]);
    const cost = ct.material * (1 + num(freightMarkupPct) / 100) + ct.labor;
    // What this line would sell for at the target, and the gap it leaves.
    const atTarget = cost / (1 - target / 100);
    offTarget.push({
      index,
      description: String((l as { description?: string }).description ?? "Line"),
      margin: m,
      sell,
      shortfall: atTarget - sell,
    });
  });

  offTarget.sort((a, b) => b.shortfall - a.shortfall);
  return {
    target,
    offTarget,
    totalShortfall: offTarget.reduce((s, l) => s + l.shortfall, 0),
  };
}

/** Kept so callers don't reach past this module for a raw line cost. */
export { lineCost };
