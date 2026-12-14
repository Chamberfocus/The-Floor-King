import { describe, expect, it } from "vitest";
import { periodJobCosts } from "@/lib/data/finance";
import { allInProfit, jobProfit } from "@/lib/job-profit";
import type { CalcLine } from "@/lib/estimate-calc";

describe("period job costs", () => {
  it("takes car and commission out of net and leaves the fuel payout as a memo", () => {
    const costs = periodJobCosts({
      collectedPreTax: 10_000,
      jobCount: 2,
      commissionPct: 3.5,
      carAllowance: 110,
      fuelFee: 50,
    });
    expect(costs.commission).toBeCloseTo(350);
    expect(costs.carAllowance).toBe(220);
    expect(costs.fuelPayout).toBe(100);
    expect(costs.deducted).toBeCloseTo(570);
    const net =
      10_000 - 1_000 - 400 - 200 - costs.deducted;
    expect(net).toBeCloseTo(7_830);
  });

  it("does not invent costs when nothing was collected and no job was paid", () => {
    const costs = periodJobCosts({
      collectedPreTax: 0,
      jobCount: 0,
      commissionPct: 3.5,
      carAllowance: 110,
      fuelFee: 50,
    });
    expect(costs.deducted).toBe(0);
    expect(costs.fuelPayout).toBe(0);
  });
});

describe("commission base excludes the fuel line", () => {
  const line: CalcLine = {
    line_type: "mat_labor",
    category: "lvp",
    measure_unit: "sqft",
    sqft: 100,
    waste_pct: 0,
    material_rate: 5,
    labor_rate: 2,
    material_cost: 3,
    labor_cost: 1,
  };

  it("jobProfit and allInProfit commission the flooring sale, not the fuel line", () => {
    const viaJob = jobProfit([line], {
      fuelCharge: 60,
      fuelFee: 50,
      carAllowance: 25,
      commissionPct: 3,
    });
    const viaParts = allInProfit({
      revenue: viaJob.revenue,
      subtotal: viaJob.subtotal,
      discount: viaJob.discount,
      materialBare: 300,
      labor: 100,
      fuelCharge: 60,
      fuelFee: 50,
      carAllowance: 25,
      commissionPct: 3,
    });
    expect(viaJob.revenue).toBeCloseTo(760);
    expect(viaJob.commission).toBeCloseTo(21);
    expect(viaParts.commission).toBeCloseTo(21);
    expect(viaParts.profit).toBeCloseTo(viaJob.profit);
  });
});
