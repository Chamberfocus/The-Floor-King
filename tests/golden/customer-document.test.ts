import { describe, expect, it } from "vitest";
import {
  customerDocFileName,
  groupPricedLinesByRoom,
} from "@/lib/customer-document";

describe("customerDocFileName", () => {
  it("builds a stable estimate basename", () => {
    expect(customerDocFileName("estimate", "EST-3F9A2C", "Jane Doe")).toBe(
      "Estimate-EST-3F9A2C-Jane-Doe.pdf",
    );
  });

  it("builds an invoice basename and strips unsafe characters", () => {
    expect(
      customerDocFileName("invoice", "INV-12 / 34", "O'Brien & Sons"),
    ).toBe("Invoice-INV-12-34-O-Brien-Sons.pdf");
  });

  it("omits a blank customer name", () => {
    expect(customerDocFileName("estimate", "EST-1", "   ")).toBe(
      "Estimate-EST-1.pdf",
    );
  });
});

describe("groupPricedLinesByRoom", () => {
  it("drops zero amounts and groups by room", () => {
    const groups = groupPricedLinesByRoom([
      { room: "Living Room", label: "LVP", amount: 1200 },
      { room: "Living Room", label: "Tear-out", note: "old carpet", amount: 200 },
      { room: "Kitchen", label: "LVP", amount: 800 },
      { room: "Hall", label: "Skip me", amount: 0 },
    ]);
    expect(groups).toEqual([
      {
        room: "Living Room",
        items: [
          { label: "LVP", note: "", amount: 1200 },
          { label: "Tear-out", note: "old carpet", amount: 200 },
        ],
      },
      {
        room: "Kitchen",
        items: [{ label: "LVP", note: "", amount: 800 }],
      },
    ]);
  });

  it("uses Project when the room is blank", () => {
    const groups = groupPricedLinesByRoom([
      { label: "Flooring", amount: 500 },
    ]);
    expect(groups[0]?.room).toBe("Project");
  });
});
