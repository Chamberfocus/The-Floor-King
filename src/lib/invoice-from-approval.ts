/**
 * Build invoice item rows from an approval snapshot (Step 6 commercial SoT).
 * Never reads live estimate_line_items or job_line_items.
 */
import { lineBilledQty, lineSkipsAreaCartonMath, discountAmount, type CalcLine } from "@/lib/estimate-calc";
import { FUEL_LINE_LABEL } from "@/lib/estimate-totals";
import { lineDisplayUnit } from "@/lib/units";
import { snapshotLinesAsEstimateLines } from "@/lib/approval-snapshot-view";
import { customerLineLabel } from "@/lib/customer-scope";
import type { ApprovalSnapshotPayload, ApprovalSnapshotLine } from "@/lib/estimate-approval";
import type { EstimateLineItem } from "@/lib/types";

function unitLabelFor(l: EstimateLineItem): string {
  return lineDisplayUnit({
    ...l,
    sqft: lineSkipsAreaCartonMath(l) ? null : l.sqft,
  });
}

/** One invoice item from an approved snapshot line. Quantity × rate equals the frozen line total. */
export function invoiceItemFromSnapshotLine(
  invoiceId: string,
  snapLine: ApprovalSnapshotLine,
  estLine: EstimateLineItem,
  position: number,
): {
  invoice_id: string;
  position: number;
  description: string;
  quantity: number;
  unit: string;
  rate: number;
} {
  // Customer / invoice / portal copy strips wrap / carton-coverage TBD / qty TBD / order TBD identity — those stamps stay on stored lines so Builder / PO / WO / hydrate still skip leftover taped sq ft.
  const label = customerLineLabel(estLine);
  const description = estLine.room ? `${estLine.room} — ${label}` : label;
  const fullTotal = Number(snapLine.line_total) || 0;
  if (estLine.line_type === "flat" || description === FUEL_LINE_LABEL) {
    const amount = fullTotal || Number(estLine.flat_amount) || 0;
    return {
      invoice_id: invoiceId,
      position,
      description,
      quantity: 1,
      unit: "ea",
      rate: amount,
    };
  }
  const billed = lineBilledQty(estLine as CalcLine);
  const quantity = billed.quantity;
  const rate = quantity > 0 ? fullTotal / quantity : billed.rate;
  return {
    invoice_id: invoiceId,
    position,
    description,
    quantity,
    unit: unitLabelFor(estLine),
    rate,
  };
}

export interface SnapshotInvoiceBuild {
  customerId: string;
  optionId: string | null;
  taxRate: number;
  items: ReturnType<typeof invoiceItemFromSnapshotLine>[];
}

/**
 * Build invoice items from the approval snapshot.
 * If selectedLineIds is provided/non-empty, only those snapshot lines are billed
 * (IDs match estimate line ids frozen at approval). Discount follows snapshot rules.
 */
export function buildInvoiceItemsFromApprovalSnapshot(args: {
  invoiceId: string;
  payload: ApprovalSnapshotPayload;
  selectedLineIds?: string[] | null;
}): SnapshotInvoiceBuild {
  const { invoiceId, payload } = args;
  const estLines = snapshotLinesAsEstimateLines(payload);
  const byId = new Map(payload.option.lines.map((l) => [l.id, l]));
  const selected = args.selectedLineIds?.filter(Boolean) ?? [];
  const useAll = selected.length === 0;
  const selectedSet = new Set(selected);

  const chosenEst = estLines.filter((l) => useAll || selectedSet.has(l.id));
  const items = chosenEst.map((l, i) => {
    const snap = byId.get(l.id)!;
    return invoiceItemFromSnapshotLine(invoiceId, snap, l, i);
  });

  // Discount from approved snapshot commercial terms.
  if (payload.discount_value > 0 && chosenEst.length) {
    const selectedSub = chosenEst.reduce(
      (s, l) => s + (Number(byId.get(l.id)?.line_total) || 0),
      0,
    );
    let disc = 0;
    if (payload.discount_kind === "percent") {
      disc = discountAmount(selectedSub, "percent", payload.discount_value);
    } else if (useAll) {
      disc = Math.min(payload.discount_amount, selectedSub);
    } else {
      const fullSub = payload.option.lines.reduce(
        (s, l) => s + (Number(l.line_total) || 0),
        0,
      );
      const share = fullSub > 0 ? Math.min(1, selectedSub / fullSub) : 0;
      disc = Math.min(payload.discount_value * share, selectedSub);
    }
    if (disc > 0) {
      items.push({
        invoice_id: invoiceId,
        position: items.length,
        description: "Discount",
        quantity: 1,
        unit: "ea",
        rate: -Math.round(disc * 100) / 100,
      });
    }
  }

  return {
    customerId: payload.customer_id,
    optionId: payload.accepted_option_id ?? payload.option.id,
    taxRate: Number(payload.tax_rate) || 0,
    items,
  };
}

/** Put the frozen fuel line on a partial invoice that did not select it. */
export function withFrozenFuelLine<
  T extends {
    invoice_id: string;
    position: number;
    description: string;
    quantity: number;
    unit: string;
    rate: number;
  },
>(items: T[], payload: ApprovalSnapshotPayload, invoiceId: string): T[] {
  const fuel = payload.option.lines.find((l) => l.description === FUEL_LINE_LABEL);
  if (!fuel) return items;
  const already = items.some(
    (it) =>
      it.description === FUEL_LINE_LABEL ||
      it.description.endsWith(`— ${FUEL_LINE_LABEL}`),
  );
  if (already) return items;
  const amount = Number(fuel.line_total) || Number(fuel.flat_amount) || 0;
  if (!(amount > 0)) return items;
  const fuelItem = {
    invoice_id: invoiceId,
    position: 0,
    description: FUEL_LINE_LABEL,
    quantity: 1,
    unit: "ea",
    rate: amount,
  } as T;
  const disc = items.findIndex((it) => it.description === "Discount");
  const next =
    disc >= 0
      ? [...items.slice(0, disc), fuelItem, ...items.slice(disc)]
      : [...items, fuelItem];
  return next.map((it, i) => ({ ...it, position: i }));
}
