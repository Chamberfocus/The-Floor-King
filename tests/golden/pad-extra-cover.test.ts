import { describe, expect, it } from "vitest";
import {
  extraAreaCoverSqft,
  coverSqftAfterExtraAreas,
  deductCoverSqftFromRooms,
} from "@/lib/flooring-knowledge";

describe("extra pad area comes out of the original cover", () => {
  it("sums measured extra pad and leaves the rest on the original", () => {
    const extra = extraAreaCoverSqft({
      extras: [
        { family: "other", productUnit: "sqyd", measuredSqft: 90 },
        { family: "other", productUnit: "sqyd", measuredSqft: 45 },
      ],
    });
    expect(extra).toBe(135);
    expect(coverSqftAfterExtraAreas(540, extra)).toBe(405);
  });

  it("does not go below zero", () => {
    expect(coverSqftAfterExtraAreas(100, 180)).toBe(0);
  });

  it("counts extra area before a pad SKU is picked", () => {
    expect(
      extraAreaCoverSqft({
        extras: [{ family: "other", productUnit: "sqft", measuredSqft: 90 }],
      }),
    ).toBe(90);
  });

  it("ignores count extras that are not taped area", () => {
    expect(
      extraAreaCoverSqft({
        extras: [{ family: "other", productUnit: "roll", measuredSqft: 90 }],
      }),
    ).toBe(0);
  });

  it("pulls extra area off the last rooms first", () => {
    const rooms = deductCoverSqftFromRooms(
      [
        { name: "Living", sqft: 300 },
        { name: "Hall", sqft: 90 },
      ],
      90,
    );
    expect(rooms).toEqual([{ name: "Living", sqft: 300 }]);
  });

  it("splits a room when extra pad is only part of it", () => {
    const rooms = deductCoverSqftFromRooms([{ name: "Living", sqft: 300 }], 40);
    expect(rooms).toEqual([{ name: "Living", sqft: 260 }]);
  });
});
