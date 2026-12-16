import { describe, expect, it } from "vitest";
import { assignmentSetsSalesperson } from "@/lib/lead-intake";
import { claimSalespersonIfUnassigned } from "@/lib/data/customer-salesperson";

describe("assignmentSetsSalesperson", () => {
  it("always makes a salesman or sales manager the salesperson", () => {
    expect(assignmentSetsSalesperson({ assigneeRole: "salesman", currentSalespersonId: null })).toBe(true);
    expect(assignmentSetsSalesperson({ assigneeRole: "sales_manager", currentSalespersonId: "rep-1" })).toBe(true);
  });

  it("makes the owner (admin) the salesperson only when the file has none", () => {
    expect(assignmentSetsSalesperson({ assigneeRole: "admin", currentSalespersonId: null })).toBe(true);
    expect(assignmentSetsSalesperson({ assigneeRole: "admin", currentSalespersonId: "rep-1" })).toBe(false);
  });

  it("never makes a non-selling role the salesperson", () => {
    for (const role of ["office", "scheduler", "crew", "warehouse", "customer", null]) {
      expect(assignmentSetsSalesperson({ assigneeRole: role, currentSalespersonId: null })).toBe(false);
    }
  });
});

/** Tiny stand-in for the Supabase client: customers + profiles, records updates. */
function fakeDb(customer: { assigned_to: string | null } | null, roles: Record<string, string>) {
  const updates: { patch: Record<string, unknown>; nullGuard: boolean }[] = [];
  const db = {
    updates,
    from(table: string) {
      let id = "";
      let patch: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          patch = p;
          return q;
        },
        eq: (_col: string, v: string) => {
          id = v;
          return q;
        },
        is: (col: string, v: null) => {
          if (patch) updates.push({ patch, nullGuard: col === "assigned_to" && v === null });
          return Promise.resolve({ error: null });
        },
        maybeSingle: () =>
          Promise.resolve({
            data: table === "customers" ? customer : roles[id] ? { role: roles[id] } : null,
          }),
      };
      return q;
    },
  };
  return db;
}

describe("claimSalespersonIfUnassigned", () => {
  it("fills an empty salesperson from the visit's rep", async () => {
    const db = fakeDb({ assigned_to: null }, { "rep-1": "salesman" });
    await claimSalespersonIfUnassigned(db, "cust-1", "rep-1");
    expect(db.updates).toEqual([{ patch: { assigned_to: "rep-1" }, nullGuard: true }]);
  });

  it("keeps a salesperson already on the file", async () => {
    const db = fakeDb({ assigned_to: "rep-0" }, { "rep-1": "salesman" });
    await claimSalespersonIfUnassigned(db, "cust-1", "rep-1");
    expect(db.updates).toEqual([]);
  });

  it("does not make an installer the salesperson", async () => {
    const db = fakeDb({ assigned_to: null }, { "crew-1": "crew" });
    await claimSalespersonIfUnassigned(db, "cust-1", "crew-1");
    expect(db.updates).toEqual([]);
  });

  it("does nothing without a customer or a rep", async () => {
    const db = fakeDb({ assigned_to: null }, {});
    await claimSalespersonIfUnassigned(db, null, "rep-1");
    await claimSalespersonIfUnassigned(db, "cust-1", null);
    expect(db.updates).toEqual([]);
  });
});
