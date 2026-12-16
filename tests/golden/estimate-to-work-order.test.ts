import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { operationalSnapshotLines, buildJobLineSeedRows } from "@/lib/job-operational-scope";
import { FUEL_LINE_ID } from "@/lib/estimate-totals";
import { CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS } from "@/lib/estimate-approval";

const read = (p: string) => readFileSync(p, "utf8");
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

describe("approved estimate → work order", () => {
  it("never copies the fuel charge onto the work order", () => {
    const out = operationalSnapshotLines(
      [
        { id: UUID_A, description: "LVP" },
        { id: FUEL_LINE_ID, description: "Fuel charge" },
      ],
      [],
    );
    expect(out.map((l) => l.id)).toEqual([UUID_A]);
    const rows = buildJobLineSeedRows(out, "job-1");
    expect(rows.every((r) => r.id !== FUEL_LINE_ID)).toBe(true);
  });

  it("fills cost, stock, coverage, prep and style number an older copy left out", () => {
    const [line] = operationalSnapshotLines(
      [{ id: UUID_A, quantity: 400, item_no: "" } as Record<string, unknown> & { id: string }],
      [
        {
          id: UUID_A,
          material_cost: 2.1,
          labor_cost: 1.5,
          from_stock: true,
          is_fill: false,
          is_optional: false,
          coverage_sqft: 50,
          coverage_thickness_in: 0.125,
          prep_thickness_in: 0.25,
          prep_key: "self_level",
          item_no: "SKU-9",
          quantity: 999,
        },
      ],
    );
    expect(line).toMatchObject({
      quantity: 400, // the approved quantity wins
      material_cost: 2.1,
      labor_cost: 1.5,
      from_stock: true,
      coverage_sqft: 50,
      prep_key: "self_level",
      item_no: "SKU-9",
    });
  });

  it("keeps what the approved copy did set, even when the estimate changed later", () => {
    const [line] = operationalSnapshotLines(
      [{ id: UUID_A, material_cost: 2, from_stock: false, item_no: "OLD-1" }],
      [{ id: UUID_A, material_cost: 9, from_stock: true, item_no: "NEW-2" }],
    );
    expect(line).toMatchObject({ material_cost: 2, from_stock: false, item_no: "OLD-1" });
  });

  it("leaves a line with no matching estimate line as approved", () => {
    const [line] = operationalSnapshotLines([{ id: UUID_B, quantity: 3 }], [{ id: UUID_A, material_cost: 1 }]);
    expect(line).toEqual({ id: UUID_B, quantity: 3 });
  });

  it("migration 0524 adds the work-order fields to the database's approved copy", () => {
    const sql = read("supabase/migrations/0524_approval_copy_keeps_work_order_fields.sql");
    expect(sql).toContain("create or replace function public.build_estimate_approval_payload_live(");
    for (const key of [
      "material_cost",
      "labor_cost",
      "is_optional",
      "coverage_sqft",
      "coverage_thickness_in",
      "prep_thickness_in",
      "prep_key",
    ]) {
      expect(sql).toContain(`'${key}', `);
    }
    // Fuel line stays exactly as 0522 wrote it.
    expect(sql).toContain("'id', 'fuel-charge'");
    expect(FUEL_LINE_ID).toBe("fuel-charge");
  });

  it("keeps cost off the customer copy", () => {
    for (const key of ["material_cost", "labor_cost", "from_stock", "coverage_sqft", "prep_key"]) {
      expect(CUSTOMER_SAFE_SNAPSHOT_LINE_KEYS as readonly string[]).not.toContain(key);
    }
  });

  it("puts the catalog style number on guided estimate lines", () => {
    const src = read("src/app/(app)/estimates/smart-actions.ts");
    expect(src).toContain('.select("id, sku")');
    expect(src).toContain("item_no: (l.product_id ? skuByProduct.get(l.product_id) : null) ?? null");
  });

  it("writes the purchase orders before the job opens, not after the response", () => {
    const src = read("src/app/(app)/jobs/actions.ts");
    expect(src).not.toContain("after(() => prepareJobMaterialsFor(job.id as string, { admin: true }))");
    expect(src).toContain("await prepareMaterialsNow(job.id as string);");
    expect(src).toContain("if (restamp.restamped) await prepareMaterialsNow(existing.id as string);");
  });
});
