/**
 * Customer estimate money: quantity × rate, fuel as its own line.
 * Dan Nauman: 405 sq ft × $4.79 is $1,939.95, not a spread-up dollar.
 */
import { describe, expect, it } from "vitest";
import { estimateTotals, FUEL_LINE_LABEL } from "@/lib/estimate-totals";
import { customerBill, lineTotal, type CalcLine } from "@/lib/estimate-calc";
import { jobProfit } from "@/lib/job-profit";

const nauman: CalcLine = {
  line_type: "mat_labor",
  category: "lvp",
  unit: "sq ft",
  measure_unit: "sqft",
  sqft: 405,
  waste_pct: 0,
  material_rate: 4.79,
  labor_rate: 0,
};

describe("estimateTotals", () => {
  it("prices 405 × 4.79 as 1939.95", () => {
    const bill = customerBill([nauman], { fuelCharge: 60, taxRatePct: 0 });
    expect(lineTotal(nauman)).toBe(1939.95);
    expect(bill.lines[0]?.total).toBe(1939.95);
    expect(bill.lines[0]?.fuel).toBeUndefined();
    expect(bill.fuel).toBe(60);
    expect(bill.lines[1]).toMatchObject({
      quantity: 1,
      rate: 60,
      total: 60,
      fuel: true,
    });
    expect(bill.total).toBe(1999.95);
  });

  it("does not let car allowance or commission change a line or the grand total", () => {
    const plain = customerBill([nauman], { fuelCharge: 60, taxRatePct: 8 });
    const withCosts = jobProfit([nauman], {
      fuelCharge: 60,
      carAllowance: 110,
      commissionPct: 3.5,
    });
    expect(withCosts.revenue).toBe(plain.subtotal - plain.discount);
    expect(withCosts.carAllowance).toBe(110);
    expect(withCosts.commission).toBeCloseTo(1939.95 * 0.035, 2);
    expect(withCosts.cost).toBeGreaterThan(0);
    expect(plain.lines[0]?.total).toBe(1939.95);
  });

  it("does not discount the fuel line", () => {
    const bill = estimateTotals({
      lines: [{ quantity: 405, rate: 4.79 }],
      discountKind: "amount",
      discountValue: 100,
      fuelCharge: 60,
      taxRatePct: 0,
    });
    expect(bill.discount).toBe(100);
    expect(bill.fuel).toBe(60);
    expect(bill.total).toBe(1939.95 - 100 + 60);
  });

  it("does not grow a fuel charge on a blank estimate", () => {
    const bill = estimateTotals({
      lines: [],
      fuelCharge: 60,
      taxRatePct: 8,
    });
    expect(bill.fuel).toBe(0);
    expect(bill.lines.some((l) => l.fuel)).toBe(false);
    expect(bill.total).toBe(0);
    expect(FUEL_LINE_LABEL).toBe("Fuel charge");
  });
});
