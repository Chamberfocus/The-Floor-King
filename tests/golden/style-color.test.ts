import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { familyTakesJobColor } from "@/lib/flooring-knowledge";
import {
  categoryTakesJobColor,
  colorKey,
  preferredColorLabel,
  uniqueColorLabels,
} from "@/lib/style-color";

describe("job color stays on the catalog style", () => {
  it("treats Seagull and seagull as one color", () => {
    expect(colorKey("  Sea  Gull ")).toBe("sea gull");
    expect(preferredColorLabel(["seagull", "Seagull", "SEAGULL"])).toBe("Seagull");
    expect(uniqueColorLabels(["Seagull", "seagull", "Harbor"])).toEqual([
      "Harbor",
      "Seagull",
    ]);
  });

  it("asks for a color on flooring styles, not pad or labor", () => {
    expect(familyTakesJobColor("carpet")).toBe(true);
    expect(familyTakesJobColor("lvp")).toBe(true);
    expect(familyTakesJobColor("other")).toBe(false);
    expect(categoryTakesJobColor("carpet")).toBe(true);
    expect(categoryTakesJobColor("underlayment")).toBe(false);
    expect(categoryTakesJobColor("labor")).toBe(false);
  });

  it("guided estimate types color on the line instead of cloning a catalog SKU", () => {
    const q = readFileSync("src/app/(app)/estimates/questionnaire.tsx", "utf8");
    const field = readFileSync("src/app/(app)/estimates/style-color-field.tsx", "utf8");
    const colors = readFileSync("src/lib/data/style-colors.ts", "utf8");
    const products = readFileSync("src/lib/data/products.ts", "utf8");
    expect(q).toContain("JobStyleColor");
    expect(q).toContain("StyleColorField");
    expect(field).toContain("Does not create a second product");
    expect(field).toContain("listProductColorways");
    expect(colors).toContain("getColorwaySales");
    expect(colors).not.toContain("insert(");
    expect(colors).not.toContain("from(\"products\")\n          .insert");
    expect(products).toContain("mergeQuotedColorHits");
    expect(products).toContain("productsQuotedInColor");
    expect(products).not.toContain("posting_enabled");
  });
});
