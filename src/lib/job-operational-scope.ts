/**
 * Operational job scope — pure helpers.
 *
 * After an approved estimate becomes a job, `job_line_items` is the source of
 * truth for performing the work (WO, staging, stock, PO, installer). The
 * approved estimate remains the commercial/customer record and is not rewritten
 * by ordinary job-scope edits.
 *
 * Quantity split (Step 2 + Step 3):
 *   - Measured / install qty  → lineQty        (work-order display)
 *   - Physical material need  → lineOrderQty   (stage / reserve / pull / PO)
 */
import { lineOrderQty, lineQty, type CalcLine } from "@/lib/estimate-calc";
import { FUEL_LINE_ID } from "@/lib/estimate-totals";

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Prefer the job's own lines when present; otherwise fall back to the estimate
 * option (legacy jobs that were never seeded). Never merges the two lists.
 */
export function resolveOperationalLines<T>(
  jobLines: T[],
  estimateFallbackLines: T[],
): T[] {
  return jobLines.length > 0 ? jobLines : estimateFallbackLines;
}

/** Seed only when the job has no operational lines yet — never overwrite edits. */
export function shouldSeedJobScope(existingJobLineCount: number): boolean {
  return existingJobLineCount === 0;
}

/**
 * Rebuild job_line_items from a new approval snapshot only when warehouse,
 * installer billing, and purchasing have not started. Price-fix after guided
 * estimate must land on the work order; once the job is in motion, leave it.
 */
export function jobScopeMayRestamp(args: {
  stockMovementCount: number;
  installerBillCount: number;
  purchaseOrderCount: number;
  jobStatus: string;
}): boolean {
  if (args.stockMovementCount > 0) return false;
  if (args.installerBillCount > 0) return false;
  if (args.purchaseOrderCount > 0) return false;
  return args.jobStatus === "unscheduled" || args.jobStatus === "scheduled";
}

/**
 * Build insert rows for `job_line_items` from estimate lines.
 * Preserves estimate line UUIDs so stock_movements / PO links that already key
 * off those ids stay coherent for newly seeded jobs.
 */
/** Commercial snapshot fields that are not columns on job_line_items. */
const SNAPSHOT_ONLY_LINE_KEYS = new Set(["line_total", "markup", "gross_profit"]);

export function buildJobLineSeedRows<T extends object>(
  estimateLines: T[],
  jobId: string,
): Array<T & { job_id: string }> {
  return estimateLines.map((line) => {
    const row: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(line)) {
      if (SNAPSHOT_ONLY_LINE_KEYS.has(key)) continue;
      row[key] = value;
    }
    row.job_id = jobId;
    return row as T & { job_id: string };
  });
}

/**
 * Fields the work order and purchase orders need that approval copies made
 * before migration 0524 left out. Filled from the estimate line with the same
 * id; a field the copy did set stays exactly as approved.
 */
const OPERATIONAL_FILL_KEYS = [
  "material_cost",
  "labor_cost",
  "from_stock",
  "is_fill",
  "is_optional",
  "coverage_sqft",
  "coverage_thickness_in",
  "prep_thickness_in",
  "prep_key",
  "item_no",
] as const;

/**
 * The approved copy's lines, ready to become work-order lines.
 *
 * - The fuel charge is billing, not work: it is dropped. Its id is not a uuid,
 *   so copying it made the whole work-order insert fail.
 * - Fields an older copy omitted are filled from the live estimate line.
 */
export function operationalSnapshotLines<
  S extends { id?: string | null },
  L extends { id?: string | null },
>(snapshotLines: readonly S[], liveLines: readonly L[]): S[] {
  const liveById = new Map<string, L>();
  for (const line of liveLines) {
    if (line.id) liveById.set(line.id, line);
  }
  return snapshotLines
    .filter((line) => line.id !== FUEL_LINE_ID)
    .map((line) => {
      const live = line.id ? liveById.get(line.id) : undefined;
      if (!live) return line;
      const next = { ...(line as Record<string, unknown>) };
      const fromLive = live as Record<string, unknown>;
      for (const key of OPERATIONAL_FILL_KEYS) {
        const mine = next[key];
        const missing = mine === undefined || (key === "item_no" && !String(mine ?? "").trim());
        if (missing && fromLive[key] !== undefined) next[key] = fromLive[key];
      }
      return next as S;
    });
}

/**
 * Prefer approval-snapshot commercial lines when seeding operational scope.
 * Falls back to live estimate lines only when no snapshot lines exist.
 */
export function preferSnapshotLinesForSeed<T>(
  snapshotLines: T[] | null | undefined,
  liveEstimateLines: T[],
): { lines: T[]; source: "snapshot" | "live_estimate" } {
  if (snapshotLines && snapshotLines.length > 0) {
    return { lines: snapshotLines, source: "snapshot" };
  }
  return { lines: liveEstimateLines, source: "live_estimate" };
}

/** Physical material requirement (waste-inclusive). Staging / reserve / PO. */
export function materialNeedQty(line: CalcLine): number {
  return round2(lineOrderQty(line));
}

/**
 * Stock pull requirement — same as material need (waste-inclusive).
 * Step 3 decision D2: reserve, stage, pull, and PO agree on physical qty.
 */
export function stockPullNeedQty(line: CalcLine): number {
  return materialNeedQty(line);
}

/** Measured installation quantity for work-order display (no waste baked in). */
export function workOrderMeasuredQty(line: CalcLine): number {
  return lineQty(line);
}
