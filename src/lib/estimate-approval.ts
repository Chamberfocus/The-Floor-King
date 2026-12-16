/**
 * Step 6 — approval snapshots, commercial material-change detection,
 * accepted-option protection helpers.
 *
 * APPROVED SNAPSHOT = immutable what the customer accepted
 * LIVE ESTIMATE = editable commercial working record
 * JOB = operational (never auto-pushed from estimate saves)
 */
import {
  customerBill,
  lineTotal,
  type CalcLine,
} from "@/lib/estimate-calc";
import { FUEL_LINE_ID, FUEL_LINE_LABEL } from "@/lib/estimate-totals";
import type {
  Estimate,
  EstimateLineItem,
  EstimateOption,
  EstimatePresentation,
} from "@/lib/types";

export const ACCEPTED_OPTION_PROTECTED_MESSAGE =
  "That option was accepted by the customer or is linked to a job, so it can’t be removed. Keep it and add another option if you need a different package.";

export const REAPPROVAL_REQUIRED_MESSAGE =
  "Commercial changes were saved. The previous customer approval is unchanged — send this revised estimate for reapproval. The job, POs, and invoices were not updated.";

export type ApprovalSource = "staff" | "portal";

/** One immutable approval version payload (stored as jsonb). */
export interface ApprovalSnapshotPayload {
  schema_version: 1;
  estimate_id: string;
  customer_id: string;
  title: string | null;
  presentation: EstimatePresentation;
  show_project_details: boolean;
  job_description: string | null;
  notes: string | null;
  accepted_option_id: string | null;
  option: {
    id: string;
    name: string;
    notes: string | null;
    lines: ApprovalSnapshotLine[];
  };
  tax_rate: number;
  discount_kind: "amount" | "percent";
  discount_value: number;
  discount_amount: number;
  subtotal: number;
  tax_amount: number;
  total: number;
}

export interface ApprovalSnapshotLine {
  id: string;
  position: number;
  room: string | null;
  description: string;
  note: string | null;
  line_type: string;
  category: string | null;
  sqft: number | null;
  length_in: number | null;
  width_in: number | null;
  measure_unit: string | null;
  material_rate: number | null;
  labor_rate: number | null;
  installed_rate: number | null;
  flat_amount: number | null;
  waste_pct: number | null;
  product_id: string | null;
  manufacturer: string | null;
  style: string | null;
  color: string | null;
  item_no: string | null;
  quantity: number | null;
  unit: string | null;
  measurements: unknown;
  /** Customer-facing line sell total at approval (canonical lineTotal). */
  line_total: number;
  /**
   * Staff snapshot may hold carton coverage for operational job seed.
   * Exclusive carpet-tile approval-snapshot job-seed carton coverage from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box
   * Hard-surface approval-snapshot job-seed carton coverage from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
   * Customer sanitize strips these — do not add them to CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS.
   */
  sqft_per_box?: number | null;
  roll_width_ft?: number | null;
  order_as_roll?: boolean;
  /** Staff-only ops flags copied onto job_line_items at seed. */
  from_stock?: boolean;
  is_fill?: boolean;
  /**
   * What the work order and purchase order need from the approved copy.
   * Staff-only: the customer projection is an allowlist and drops these.
   * Do not add them to CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS.
   */
  material_cost?: number | null;
  labor_cost?: number | null;
  is_optional?: boolean;
  coverage_sqft?: number | null;
  coverage_thickness_in?: number | null;
  prep_thickness_in?: number | null;
  prep_key?: string | null;
}

/** Keys that must never appear on a customer-facing approval payload. */
export const CUSTOMER_HIDDEN_SNAPSHOT_LINE_KEYS = [
  "material_cost",
  "labor_cost",
  "margin_pct",
  "from_stock",
  "is_fill",
  "target_margin",
  "markup",
  "gross_profit",
  "product_id",
  "measurements",
] as const;

/** Explicit customer-visible line keys (allowlist — unknown keys fail closed). */
export const CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS = [
  "id",
  "position",
  "room",
  "description",
  "note",
  "line_type",
  "category",
  "sqft",
  "length_in",
  "width_in",
  "measure_unit",
  "material_rate",
  "labor_rate",
  "installed_rate",
  "flat_amount",
  "waste_pct",
  "manufacturer",
  "style",
  "color",
  "item_no",
  "quantity",
  "unit",
  "line_total",
] as const;

export function sanitizeApprovalPayloadForCustomer(
  payload: ApprovalSnapshotPayload,
): ApprovalSnapshotPayload {
  return {
    schema_version: 1,
    estimate_id: payload.estimate_id,
    customer_id: payload.customer_id,
    title: payload.title,
    presentation: payload.presentation,
    show_project_details: payload.show_project_details,
    job_description: payload.job_description,
    notes: null,
    accepted_option_id: payload.accepted_option_id,
    option: {
      id: payload.option.id,
      name: payload.option.name,
      notes: null,
      lines: payload.option.lines.map((line) => {
        const src = line as unknown as Record<string, unknown>;
        const next: Record<string, unknown> = {};
        for (const k of CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS) {
          next[k] = src[k] ?? null;
        }
        return next as unknown as ApprovalSnapshotLine;
      }),
    },
    tax_rate: payload.tax_rate,
    discount_kind: payload.discount_kind,
    discount_value: payload.discount_value,
    discount_amount: payload.discount_amount,
    subtotal: payload.subtotal,
    tax_amount: payload.tax_amount,
    total: payload.total,
  };
}

export interface EstimateApprovalSnapshot {
  id: string;
  estimate_id: string;
  version: number;
  accepted_option_id: string | null;
  approved_at: string;
  approval_source: ApprovalSource;
  approved_by_user_id: string | null;
  approved_by_customer_id: string | null;
  payload: ApprovalSnapshotPayload;
  created_at: string;
}

/** Commercial fields that affect what the customer owes / accepted scope. */
export function commercialLineFingerprint(line: {
  id?: string | null;
  product_id?: string | null;
  line_type?: string | null;
  category?: string | null;
  sqft?: number | string | null;
  quantity?: number | string | null;
  waste_pct?: number | string | null;
  measure_unit?: string | null;
  material_rate?: number | string | null;
  labor_rate?: number | string | null;
  installed_rate?: number | string | null;
  flat_amount?: number | string | null;
  length_in?: number | string | null;
  width_in?: number | string | null;
  measurements?: unknown;
  from_stock?: boolean | null;
  is_optional?: boolean | null;
  /** When no product_id, description identifies sold material. */
  description?: string | null;
}): string {
  const n = (v: unknown) => {
    if (v == null || v === "") return null;
    const x = typeof v === "number" ? v : parseFloat(String(v));
    return Number.isFinite(x) ? Math.round(x * 10000) / 10000 : null;
  };
  const body = {
    product_id: line.product_id || null,
    // Description is commercial identity when there is no catalog product.
    description: line.product_id ? null : (line.description || "").trim(),
    line_type: line.line_type || null,
    category: line.category || null,
    sqft: n(line.sqft),
    quantity: n(line.quantity),
    waste_pct: n(line.waste_pct) ?? 0,
    measure_unit: line.measure_unit || "sqft",
    material_rate: n(line.material_rate),
    labor_rate: n(line.labor_rate),
    installed_rate: n(line.installed_rate),
    flat_amount: n(line.flat_amount),
    length_in: n(line.length_in),
    width_in: n(line.width_in),
    measurements: line.measurements ?? null,
    from_stock: !!line.from_stock,
    is_optional: !!line.is_optional,
  };
  return JSON.stringify(body);
}

export function commercialHeaderFingerprint(header: {
  tax_rate?: number | string | null;
  discount_kind?: string | null;
  discount_value?: number | string | null;
  accepted_option_id?: string | null;
}): string {
  const n = (v: unknown) => {
    if (v == null || v === "") return 0;
    const x = typeof v === "number" ? v : parseFloat(String(v));
    return Number.isFinite(x) ? Math.round(x * 10000) / 10000 : 0;
  };
  return JSON.stringify({
    tax_rate: n(header.tax_rate),
    discount_kind: header.discount_kind === "percent" ? "percent" : "amount",
    discount_value: n(header.discount_value),
    accepted_option_id: header.accepted_option_id || null,
  });
}

export function commercialOptionFingerprint(
  lines: Parameters<typeof commercialLineFingerprint>[0][],
): string {
  // Stable order by position index as given (caller sorts).
  return JSON.stringify(lines.map((l) => commercialLineFingerprint(l)));
}

/**
 * True when the live commercial obligation differs from the approved snapshot
 * (or from the prior live state when no snapshot exists — caller compares before/after).
 */
export function isMaterialCommercialChange(args: {
  beforeHeader: Parameters<typeof commercialHeaderFingerprint>[0];
  afterHeader: Parameters<typeof commercialHeaderFingerprint>[0];
  beforeLines: Parameters<typeof commercialLineFingerprint>[0][];
  afterLines: Parameters<typeof commercialLineFingerprint>[0][];
}): boolean {
  if (
    commercialHeaderFingerprint(args.beforeHeader) !==
    commercialHeaderFingerprint(args.afterHeader)
  ) {
    return true;
  }
  return (
    commercialOptionFingerprint(args.beforeLines) !==
    commercialOptionFingerprint(args.afterLines)
  );
}

/** Compare live accepted-option commercial state to a snapshot payload. */
export function liveDiffersFromSnapshot(
  snapshot: ApprovalSnapshotPayload,
  live: {
    tax_rate: number | string | null;
    discount_kind: string | null;
    discount_value: number | string | null;
    accepted_option_id: string | null;
    lines: Parameters<typeof commercialLineFingerprint>[0][];
  },
): boolean {
  return isMaterialCommercialChange({
    beforeHeader: {
      tax_rate: snapshot.tax_rate,
      discount_kind: snapshot.discount_kind,
      discount_value: snapshot.discount_value,
      accepted_option_id: snapshot.accepted_option_id,
    },
    afterHeader: {
      tax_rate: live.tax_rate,
      discount_kind: live.discount_kind,
      discount_value: live.discount_value,
      accepted_option_id: live.accepted_option_id,
    },
    beforeLines: snapshot.option.lines,
    afterLines: live.lines,
  });
}

export function buildApprovalSnapshotPayload(args: {
  estimate: Pick<
    Estimate,
    | "id"
    | "customer_id"
    | "title"
    | "presentation"
    | "show_project_details"
    | "job_description"
    | "notes"
    | "tax_rate"
    | "discount_kind"
    | "discount_value"
  >;
  option: EstimateOption;
  lines: EstimateLineItem[];
  /** Frozen fuel line. Car allowance and commission are not part of this total. */
  fuelCharge?: number | null;
}): ApprovalSnapshotPayload {
  const { estimate, option, lines } = args;
  const sorted = [...lines].sort((a, b) => a.position - b.position);
  const bill = customerBill(sorted as CalcLine[], {
    taxRatePct: estimate.tax_rate,
    discountKind: estimate.discount_kind,
    discountValue: estimate.discount_value,
    fuelCharge: args.fuelCharge ?? 0,
  });
  const productLines = sorted.map((l, index) => ({
    id: l.id,
    position: l.position,
    room: l.room,
    description: l.description,
    note: l.note,
    line_type: l.line_type,
    category: l.category,
    sqft: l.sqft,
    length_in: l.length_in,
    width_in: l.width_in,
    measure_unit: l.measure_unit,
    material_rate: l.material_rate,
    labor_rate: l.labor_rate,
    installed_rate: l.installed_rate,
    flat_amount: l.flat_amount,
    waste_pct: l.waste_pct,
    product_id: l.product_id,
    manufacturer: l.manufacturer,
    style: l.style,
    color: l.color,
    item_no: l.item_no,
    quantity: l.quantity,
    unit: l.unit,
    measurements: l.measurements ?? null,
    line_total: bill.lines[index]?.total ?? lineTotal(l as CalcLine),
    // Exclusive carpet-tile approval-snapshot job-seed carton coverage from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box
    // Hard-surface approval-snapshot job-seed carton coverage from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
    sqft_per_box: l.sqft_per_box ?? null,
    roll_width_ft: l.roll_width_ft ?? null,
    order_as_roll: l.order_as_roll,
    from_stock: !!l.from_stock,
    is_fill: !!l.is_fill,
    material_cost: l.material_cost ?? null,
    labor_cost: l.labor_cost ?? null,
    is_optional: !!l.is_optional,
    coverage_sqft: l.coverage_sqft ?? null,
    coverage_thickness_in: l.coverage_thickness_in ?? null,
    prep_thickness_in: l.prep_thickness_in ?? null,
    prep_key: l.prep_key ?? null,
  }));
  const snapshotLines =
    bill.fuel > 0
      ? [
          ...productLines,
          {
            id: FUEL_LINE_ID,
            position: 100000,
            room: null,
            description: FUEL_LINE_LABEL,
            note: null,
            line_type: "flat",
            category: null,
            sqft: null,
            length_in: null,
            width_in: null,
            measure_unit: "sqft" as const,
            material_rate: null,
            labor_rate: null,
            installed_rate: null,
            flat_amount: bill.fuel,
            waste_pct: 0,
            product_id: null,
            manufacturer: null,
            style: null,
            color: null,
            item_no: null,
            quantity: 1,
            unit: "ea",
            measurements: null,
            line_total: bill.fuel,
          },
        ]
      : productLines;
  return {
    schema_version: 1,
    estimate_id: estimate.id,
    customer_id: estimate.customer_id,
    title: estimate.title,
    presentation: estimate.presentation ?? "detailed",
    show_project_details: estimate.show_project_details !== false,
    job_description: estimate.job_description,
    notes: estimate.notes,
    accepted_option_id: option.id,
    option: {
      id: option.id,
      name: option.name,
      notes: option.notes,
      lines: snapshotLines,
    },
    tax_rate: Number(estimate.tax_rate) || 0,
    discount_kind: estimate.discount_kind === "percent" ? "percent" : "amount",
    discount_value: Number(estimate.discount_value) || 0,
    discount_amount: bill.discount,
    subtotal: bill.subtotal,
    tax_amount: bill.tax,
    total: bill.total,
  };
}

/** Options that must not be deleted while approved or job-linked. */
export function protectedOptionIds(args: {
  status: string;
  acceptedOptionId: string | null | undefined;
  jobOptionIds: readonly string[];
}): Set<string> {
  const set = new Set<string>();
  if (args.acceptedOptionId) {
    // Always protect the accepted option if set (even when pending reapproval).
    set.add(args.acceptedOptionId);
  }
  for (const id of args.jobOptionIds) {
    if (id) set.add(id);
  }
  // Extra: while currently approved, accepted is already included.
  void args.status;
  return set;
}

export function optionRemovalBlocked(
  removedIds: readonly string[],
  protectedIds: ReadonlySet<string>,
): boolean {
  return removedIds.some((id) => protectedIds.has(id));
}

/** Legacy approved row with no snapshot — do not invent history. */
export function legacyApprovalSnapshotUnavailable(
  status: string,
  hasSnapshot: boolean,
): boolean {
  return status === "approved" && !hasSnapshot;
}

export const INVOICE_REQUIRES_REAPPROVAL_MESSAGE =
  "This estimate has changes that have not been approved yet. Reapprove the estimate before creating an invoice.";

export const INVOICE_REQUIRES_APPROVAL_SNAPSHOT_MESSAGE =
  "This estimate was approved before the approved copy was saved. Approve it again before creating an invoice.";

export const ESTIMATE_CHANGED_AFTER_APPROVAL_MESSAGE =
  "Estimate changed after approval — customer approval is needed again. The earlier approval is still on file. The job, purchase orders, and invoices were not changed.";

export const LEGACY_APPROVAL_UNAVAILABLE_MESSAGE =
  "This estimate was approved before we saved a copy of that approval. Use the job and invoices already on file as the original agreement.";

export const INVOICE_REQUIRES_APPROVED_STATUS_MESSAGE =
  "This estimate is not approved. Approve it before creating an invoice.";

export type InvoiceCommercialGate =
  | { ok: true }
  | { ok: false; reason: "stale" | "no_snapshot" | "not_approved"; message: string };

/**
 * Whether a new invoice may be created from an estimate's commercial agreement.
 * Requires approved status, not stale, and a valid current approval snapshot.
 * Never invents legacy approval history.
 */
export function assessInvoiceCommercialGate(args: {
  status: string | null | undefined;
  approvalStale: boolean | null | undefined;
  hasSnapshot: boolean;
}): InvoiceCommercialGate {
  const status = (args.status ?? "").toLowerCase();
  if (args.approvalStale) {
    return {
      ok: false,
      reason: "stale",
      message: INVOICE_REQUIRES_REAPPROVAL_MESSAGE,
    };
  }
  if (status !== "approved") {
    return {
      ok: false,
      reason: "not_approved",
      message: INVOICE_REQUIRES_APPROVED_STATUS_MESSAGE,
    };
  }
  if (!args.hasSnapshot) {
    return {
      ok: false,
      reason: "no_snapshot",
      message: INVOICE_REQUIRES_APPROVAL_SNAPSHOT_MESSAGE,
    };
  }
  return { ok: true };
}

/** True only when an approval operation produced an immutable snapshot id. */
export function approvalCompletedSuccessfully(result: {
  snapshotId: string | null;
  error: string | null;
}): boolean {
  return !!result.snapshotId && !result.error;
}

/** Portal JWT may PATCH only these estimate columns (0179 trigger, kept by 0502). */
export const PORTAL_ESTIMATE_MUTABLE_FIELDS = [
  "status",
  "customer_response_note",
  "updated_at",
] as const;

/**
 * Columns a discussion RPC may change. Not a direct customer PATCH —
 * portal_request_estimate_discussion sets the GUC first (0502).
 */
export const PORTAL_DISCUSSION_MUTABLE_FIELDS = [
  "discussion_requested_at",
  "discussion_note",
  "updated_at",
] as const;

/**
 * Transaction-local GUC set only inside record_estimate_approval_safe immediately
 * before its internal estimates UPDATE. Never grant a setter to authenticated.
 */
export const PORTAL_APPROVAL_MUTATION_GUC =
  "app.allow_portal_approval_mutation";

/**
 * Transaction-local GUC set only inside portal_request_estimate_discussion.
 * Never grant a setter to authenticated.
 */
export const PORTAL_DISCUSSION_MUTATION_GUC =
  "app.allow_portal_discussion_mutation";

export function portalMayMutateEstimateField(field: string): boolean {
  return (PORTAL_ESTIMATE_MUTABLE_FIELDS as readonly string[]).includes(field);
}

/**
 * Direct portal JWT status allowlist (must match 0179 trigger).
 * Approval (status=approved) is not a direct UPDATE — RPC only.
 */
export function portalEstimateStatusChangeAllowed(
  from: string,
  to: string,
): boolean {
  if (from === to) return true;
  if (from === "sent" && (to === "declined" || to === "changes_requested")) {
    return true;
  }
  if (from === "changes_requested" && to === "declined") return true;
  return false;
}

export type PortalDirectUpdateEval = {
  jwtIsServiceRole: boolean;
  actorRole: string;
  trustedApprovalMutation: boolean;
  /** Set only by portal_request_estimate_discussion (0502). */
  trustedDiscussionMutation?: boolean;
  old: Record<string, unknown>;
  next: Record<string, unknown>;
};

function portalColumnDrift(
  oldRow: Record<string, unknown>,
  nextRow: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  const skip = new Set<string>(allowed);
  const keys = new Set([...Object.keys(oldRow), ...Object.keys(nextRow)]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    if (oldRow[k] !== nextRow[k]) return true;
  }
  return false;
}

/**
 * Behavioral mirror of estimates_protect_portal_columns (0179, tightened in 0502).
 * Used so tests prove allow/deny without regex-only SQL matching.
 */
export function evaluatePortalDirectEstimateUpdate(
  args: PortalDirectUpdateEval,
): { ok: true } | { ok: false; code: string } {
  if (args.trustedDiscussionMutation) {
    if (args.next.customer_id !== args.old.customer_id) {
      return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
    }
    if (String(args.next.status ?? "") !== String(args.old.status ?? "")) {
      return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
    }
    if (
      portalColumnDrift(args.old, args.next, PORTAL_DISCUSSION_MUTABLE_FIELDS)
    ) {
      return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
    }
    return { ok: true };
  }
  if (args.jwtIsServiceRole) return { ok: true };
  if (args.trustedApprovalMutation) return { ok: true };
  if (args.actorRole !== "customer") return { ok: true };

  if (args.next.customer_id !== args.old.customer_id) {
    return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
  }

  const oldStatus = String(args.old.status ?? "");
  const newStatus = String(args.next.status ?? "");
  if (oldStatus !== newStatus) {
    if (!portalEstimateStatusChangeAllowed(oldStatus, newStatus)) {
      return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
    }
  }

  if (
    newStatus === "declined" &&
    !String(args.next.customer_response_note ?? "").trim()
  ) {
    return { ok: false, code: "DECLINE_REASON_REQUIRED" };
  }

  if (portalColumnDrift(args.old, args.next, PORTAL_ESTIMATE_MUTABLE_FIELDS)) {
    return { ok: false, code: "PORTAL_ESTIMATE_FORBIDDEN" };
  }
  return { ok: true };
}
