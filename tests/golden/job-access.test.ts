import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  JOB_CLOSEOUT_ROLES,
  JOB_EDIT_ROLES,
  canCloseOutJob,
  canEditJob,
  canOpenPurchaseOrder,
  purchaseOrderNoteHref,
} from "@/lib/job-access";

const read = (p: string) => readFileSync(p, "utf8");

describe("job screen access", () => {
  it("shows Edit to everyone the edit page lets in", () => {
    for (const role of ["admin", "office", "sales_manager", "scheduler"] as const) {
      expect(canEditJob(role)).toBe(true);
    }
    for (const role of ["salesman", "crew", "warehouse", "customer"] as const) {
      expect(canEditJob(role)).toBe(false);
    }
    expect(canEditJob(null)).toBe(false);
  });

  it("shows Close out to everyone the close-out page lets in", () => {
    for (const role of ["admin", "office", "sales_manager"] as const) {
      expect(canCloseOutJob(role)).toBe(true);
    }
    for (const role of ["scheduler", "salesman", "crew", "warehouse", "customer"] as const) {
      expect(canCloseOutJob(role)).toBe(false);
    }
  });

  it("guards the pages, the save actions and the buttons from the same lists", () => {
    expect(read("src/app/(app)/jobs/[id]/edit/page.tsx")).toContain("requireRole([...JOB_EDIT_ROLES])");
    expect(read("src/app/(app)/jobs/[id]/closeout/page.tsx")).toContain("requireRole([...JOB_CLOSEOUT_ROLES])");
    expect(read("src/app/(app)/jobs/[id]/closeout/actions.ts")).toContain("const OFFICE = JOB_CLOSEOUT_ROLES;");
    expect(read("src/app/(app)/jobs/actions.ts")).toContain("!canEditJob(profile.role)");
    const job = read("src/app/(app)/jobs/[id]/page.tsx");
    expect(job).toContain("canEditJob(profile.role)");
    expect(job).toContain("canCloseOutJob(profile.role)");
    expect(JOB_EDIT_ROLES).toEqual(["admin", "office", "sales_manager", "scheduler"]);
    expect(JOB_CLOSEOUT_ROLES).toEqual(["admin", "office", "sales_manager"]);
  });

  it("sends a warehouse order note to the delivery card, not a page it can't open", () => {
    expect(canOpenPurchaseOrder("admin")).toBe(true);
    expect(canOpenPurchaseOrder("office")).toBe(true);
    expect(canOpenPurchaseOrder("warehouse")).toBe(false);
    expect(purchaseOrderNoteHref("po1", "office")).toBe("/purchase-orders/po1");
    expect(purchaseOrderNoteHref("po1", "warehouse")).toBe("/warehouse#po-po1");
    expect(purchaseOrderNoteHref("po1", "sales_manager")).toBe("/warehouse#po-po1");
    expect(read("src/app/(app)/warehouse/incoming-deliveries.tsx")).toContain("id={`po-${po.id}`}");
    expect(read("src/app/(app)/warehouse/page.tsx")).toContain("role={profile.role}");
  });

  it("keeps the Accounting page up when a ledger report fails", () => {
    const page = read("src/app/(app)/accounting/page.tsx");
    expect(page).toContain("loadLedgerReports(today, monthStart)");
    expect(page).toContain("The ledger reports did not load.");
  });
});
