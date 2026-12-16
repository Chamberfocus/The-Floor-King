import type { UserRole } from "@/lib/types";

/**
 * Who may open a job's Edit and Close-out screens. One list each, read by the
 * page guard, the save action, and the button on the job page, so a button
 * never hides from someone the page lets in (or shows to someone it refuses).
 */
export const JOB_EDIT_ROLES: readonly UserRole[] = ["admin", "office", "sales_manager", "scheduler"];
export const JOB_CLOSEOUT_ROLES: readonly UserRole[] = ["admin", "office", "sales_manager"];

export function canEditJob(role: UserRole | null | undefined): boolean {
  return !!role && JOB_EDIT_ROLES.includes(role);
}

export function canCloseOutJob(role: UserRole | null | undefined): boolean {
  return !!role && JOB_CLOSEOUT_ROLES.includes(role);
}

/** Purchase orders are readable by admin and office only (`is_staff()` RLS). */
export function canOpenPurchaseOrder(role: UserRole | null | undefined): boolean {
  return role === "admin" || role === "office";
}

/**
 * Where a note about a purchase order should take this person. Everyone else
 * lands on that delivery's card on the warehouse board, not a missing page.
 */
export function purchaseOrderNoteHref(poId: string, role: UserRole | null | undefined): string {
  return canOpenPurchaseOrder(role) ? `/purchase-orders/${poId}` : `/warehouse#po-${poId}`;
}
