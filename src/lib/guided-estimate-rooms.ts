/**
 * Measured rooms are the only room list in Guided Estimate.
 * Carpet & Cuts hangs cut pieces on those rooms. It does not collect a
 * second set of room names. Cut length × width is the order quantity.
 * Measured square feet stays the measured area.
 */

import { formatMeasureAreaLabel, type MeasureAreaUnit } from "@/lib/measure-area-unit";

export interface MeasuredCutRoom<P = unknown> {
  id: string;
  name: string;
  sqft: number;
  lenIn: number | null;
  widIn: number | null;
  /** Already chosen on the floor map. Not a suggestion. */
  product?: P | null;
}

export interface AlignableCut {
  id: string;
  lf: string;
  li: string;
  width: string;
}

export interface AlignableCutGroup<P = unknown> {
  id: string;
  area: string;
  product: P | null;
  cuts: AlignableCut[];
  /** Area-row id. Set on measured rooms. Absent on an unplanned cut. */
  sourceRoomId?: string;
  /** A cut that was not one of the measured rooms. */
  unplanned?: boolean;
}

function normName(s: string): string {
  return s.trim().toLowerCase();
}

export function cutHasEnteredSize(cuts: AlignableCut[]): boolean {
  return cuts.some((c) => c.lf.trim() !== "" || c.li.trim() !== "" || c.width.trim() !== "");
}

/**
 * First-pass warehouse cut from a measured rectangle. Roll width × the longer
 * room side — not taped sq ft ÷ 9. Empty L×W cannot invent a piece.
 */
export function suggestedCutFromMeasuredRoom(
  room: { lenIn?: number | null; widIn?: number | null },
  rollWidthFt?: number | null,
): {
  length_in: number;
  width_in: number;
  width_ft: number;
  lf: string;
  li: string;
  width: string;
} | null {
  const len = Number(room.lenIn) || 0;
  const wid = Number(room.widIn) || 0;
  if (!(len > 0) || !(wid > 0)) return null;
  const minFt = Math.min(len, wid) / 12;
  let roll = Number(rollWidthFt) || 0;
  if (!(roll > 0)) {
    if (minFt <= 12.25) roll = 12;
    else if (minFt <= 15.25) roll = 15;
    else roll = 12;
  }
  const lengthIn = Math.max(len, wid);
  const lf = Math.floor(lengthIn / 12 + 1e-9);
  let li = Math.round(lengthIn - lf * 12);
  let feet = lf;
  if (li === 12) {
    feet += 1;
    li = 0;
  }
  return {
    length_in: feet * 12 + li,
    width_in: roll * 12,
    width_ft: roll,
    lf: String(feet),
    li: li ? String(li) : "",
    width: String(roll),
  };
}

export function matchSavedArea<T extends { name?: string | null }>(
  roomName: string | null | undefined,
  areas: T[],
): T | null {
  const key = (roomName ?? "").trim().toLowerCase();
  if (!key) return null;
  return areas.find((a) => (a.name ?? "").trim().toLowerCase() === key) ?? null;
}

/** 12' (or catalog) strip that covers measured area when L×W was not stored. */
export function suggestedCutFromMeasuredSqft(
  sqft: number,
  rollWidthFt?: number | null,
): ReturnType<typeof suggestedCutFromMeasuredRoom> | null {
  const area = Number(sqft);
  if (!(area > 0)) return null;
  const roll = Number(rollWidthFt) > 0 ? Number(rollWidthFt) : 12;
  return suggestedCutFromMeasuredRoom(
    { lenIn: (area / roll) * 12, widIn: roll * 12 },
    roll,
  );
}

/** Attach a room's L×W as the missing roll cut so Builder can price the line. */
export function recoverRollCutFromSavedArea(args: {
  room?: string | null;
  hasCuts: boolean;
  rollWidthFt?: number | null;
  areas: {
    name?: string | null;
    length_in?: number | null;
    width_in?: number | null;
    sqft?: number | null;
  }[];
}): ReturnType<typeof suggestedCutFromMeasuredRoom> | null {
  if (args.hasCuts) return null;
  const area = matchSavedArea(args.room, args.areas);
  if (!area) return null;
  return (
    suggestedCutFromMeasuredRoom(
      { lenIn: area.length_in, widIn: area.width_in },
      args.rollWidthFt,
    ) ?? suggestedCutFromMeasuredSqft(Number(area.sqft) || 0, args.rollWidthFt)
  );
}

/** A measured room already has a name. The cut step must not ask for it again. */
export function cutGroupAsksForRoomName(g: {
  sourceRoomId?: string;
  unplanned?: boolean;
}): boolean {
  return !g.sourceRoomId || !!g.unplanned;
}

export function isUntouchedCutPlaceholder(groups: AlignableCutGroup[]): boolean {
  if (groups.length !== 1) return false;
  const g = groups[0];
  if (g.unplanned || g.sourceRoomId || g.area.trim() || g.product) return false;
  return !cutHasEnteredSize(g.cuts);
}

export function formatInchDim(inches: number | null | undefined): string | null {
  if (inches == null || !(inches > 0)) return null;
  let ft = Math.floor(inches / 12);
  let inch = Math.round(inches % 12);
  if (inch === 12) {
    ft += 1;
    inch = 0;
  }
  if (inch) return ft ? `${ft}' ${inch}"` : `${inch}"`;
  return `${ft}'`;
}

/** Reference only. This string is not an order quantity. Width, then length. */
export function formatMeasuredRoomReference(
  room: {
    sqft: number;
    lenIn: number | null;
    widIn: number | null;
  },
  unit: MeasureAreaUnit = "sqft",
): string {
  const width = formatInchDim(room.widIn);
  const length = formatInchDim(room.lenIn);
  const area = formatMeasureAreaLabel(room.sqft, unit);
  if (width && length) return `${width} × ${length} = ${area}`;
  return area;
}

/**
 * Carpet rooms, or sheet-vinyl rooms, from the measured list.
 * With no floor-map assignment yet, every measured room stays — the
 * salesperson has not split the job. Once a room has a product family,
 * only rooms of this roll family are cuts for this step.
 */
export function selectRoomsForRollCuts<R extends { id: string }>(
  roll: "carpet" | "vinyl",
  rooms: R[],
  assignments: { roomId: string; family: string | null; category: string | null }[] | null,
): R[] {
  if (!assignments || !assignments.length) return rooms;
  const anyAssigned = assignments.some((a) => a.family && a.family !== "other");
  if (!anyAssigned) return rooms;
  const wanted = new Set(
    assignments
      .filter((a) => {
        if (roll === "vinyl") return a.family === "vinyl" || a.category === "vinyl";
        return a.family === "carpet" || a.category === "carpet";
      })
      .map((a) => a.roomId),
  );
  return rooms.filter((r) => wanted.has(r.id));
}

export function distinctRoomProducts<P extends { productId?: string; label?: string }>(
  rooms: { product?: P | null }[],
): P[] {
  const out: P[] = [];
  const seen = new Set<string>();
  for (const r of rooms) {
    const p = r.product;
    if (!p) continue;
    const k = (p.productId || "").trim() || (p.label || "").trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

/**
 * One cut group per measured room. Cuts already entered for that room stay.
 * A blank "Area / room" row is not a second room — it is dropped, or its
 * cuts move onto a measured room when that is the only place they can live.
 * Extra groups the salesperson marked unplanned stay.
 */
export function alignCutGroupsToMeasuredRooms<P, G extends AlignableCutGroup<P>>(
  rooms: MeasuredCutRoom<P>[],
  groups: G[],
  createGroup: (room: MeasuredCutRoom<P> | null) => G,
): G[] {
  if (!rooms.length) {
    const kept = groups.filter(
      (g) => g.unplanned || g.area.trim() !== "" || cutHasEnteredSize(g.cuts) || g.product,
    );
    if (kept.length) return kept;
    return groups.length ? groups : [createGroup(null)];
  }

  const used = new Set<G>();
  const take = (g: G | undefined): G | undefined => {
    if (!g || used.has(g)) return undefined;
    used.add(g);
    return g;
  };

  const aligned = rooms.map((room) => {
    const name = normName(room.name);
    const byId = take(groups.find((g) => !g.unplanned && g.sourceRoomId === room.id));
    const byName =
      byId ??
      (name
        ? take(
            groups.find(
              (g) => !g.unplanned && !g.sourceRoomId && normName(g.area) === name,
            ),
          )
        : undefined);
    const byStaleName =
      byName ??
      (name
        ? take(
            groups.find(
              (g) =>
                !g.unplanned &&
                !!g.sourceRoomId &&
                g.sourceRoomId !== room.id &&
                normName(g.area) === name,
            ),
          )
        : undefined);
    const existing = byId ?? byName ?? byStaleName;
    if (!existing) {
      const fresh = createGroup(room);
      return {
        ...fresh,
        area: room.name,
        sourceRoomId: room.id,
        unplanned: false,
        product: room.product ?? null,
      };
    }
    return {
      ...existing,
      area: room.name,
      sourceRoomId: room.id,
      unplanned: false,
      product: existing.product ?? room.product ?? null,
    };
  });

  const unplanned: G[] = [];
  for (const g of groups) {
    if (used.has(g)) continue;
    if (g.unplanned) {
      unplanned.push(g);
      continue;
    }
    if (!g.area.trim() && !cutHasEnteredSize(g.cuts) && !g.product) continue;
    unplanned.push({ ...g, unplanned: true, sourceRoomId: undefined });
  }

  const blankOrphans = unplanned.filter((g) => !g.area.trim() && cutHasEnteredSize(g.cuts));
  if (blankOrphans.length === 1) {
    const target = aligned.find((g) => !cutHasEnteredSize(g.cuts));
    if (target) {
      target.cuts = blankOrphans[0].cuts;
      const idx = unplanned.indexOf(blankOrphans[0]);
      if (idx >= 0) unplanned.splice(idx, 1);
    }
  }

  return [...aligned, ...unplanned];
}

/**
 * Same SKU for every existing room. Does not create rooms.
 * Different per area keeps those same rooms and a product on each.
 */
export function planCutGroups<
  P extends { productId?: string; label?: string },
  G extends AlignableCutGroup<P>,
>(args: {
  rooms: MeasuredCutRoom<P>[];
  groups: G[];
  same: boolean;
  product: P | null;
  earlierProduct?: P | null;
  createGroup: (room: MeasuredCutRoom<P> | null) => G;
}): { groups: G[]; same: boolean; product: P | null } {
  const placeholder = isUntouchedCutPlaceholder(args.groups);
  let same = args.same;
  let product = args.product;
  if (placeholder) {
    const distinct = distinctRoomProducts(args.rooms);
    if (distinct.length > 1) {
      same = false;
      product = null;
    } else if (distinct.length === 1) {
      same = true;
      product = product ?? distinct[0];
    } else if (!product && args.earlierProduct) {
      same = true;
      product = args.earlierProduct;
    }
  }
  const aligned = alignCutGroupsToMeasuredRooms(args.rooms, args.groups, args.createGroup);
  const groups = prefillEmptyCutsFromMeasuredRooms(aligned, args.rooms);
  return { groups, same, product };
}

/** Empty cut rows on a measured room get that room's L×W as the first-pass piece. */
export function prefillEmptyCutsFromMeasuredRooms<P, G extends AlignableCutGroup<P>>(
  groups: G[],
  rooms: MeasuredCutRoom<P>[],
  rollWidthFt?: number | null,
): G[] {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  return groups.map((g) => {
    if (cutHasEnteredSize(g.cuts)) return g;
    const room =
      (g.sourceRoomId ? byId.get(g.sourceRoomId) : undefined) ??
      rooms.find((r) => normName(r.name) === normName(g.area));
    if (!room) return g;
    const productWidth = (room.product as { rollWidthFt?: number | null } | null | undefined)
      ?.rollWidthFt;
    const cut = suggestedCutFromMeasuredRoom(room, rollWidthFt ?? productWidth ?? null);
    if (!cut) return g;
    const first = g.cuts[0] ?? { id: `${g.id}-cut`, lf: "", li: "", width: "" };
    return {
      ...g,
      cuts: [{ ...first, lf: cut.lf, li: cut.li, width: cut.width }],
    };
  });
}

/** Room name that must land on the estimate line. Empty names stay empty. */
export function roomLabelForCutGroup(g: { area?: string | null }): string | null {
  const name = (g.area ?? "").trim();
  return name || null;
}

/**
 * Same SKU still gets one builder line per measured room.
 * "I'll fix prices in the builder" groups by line.room — collapsing rooms
 * onto one job-level line is what made those rooms disappear.
 */
export function cutGroupEmitPlan<
  P,
  G extends { area?: string | null; product: P | null },
>(args: {
  same: boolean;
  jobProduct: P | null;
  groups: G[];
}): Array<{ product: P | null; room: string | null }> {
  return args.groups.map((g) => ({
    product: args.same ? args.jobProduct : g.product,
    room: roomLabelForCutGroup(g),
  }));
}

/**
 * Recover a builder room when Guided Estimate saved cuts labeled with one
 * room but left line.room empty (the old same-carpet collapse).
 * Several different labels stay empty — the caller must emit per room instead.
 */
export function inferLineRoom(
  lineRoom: string | null | undefined,
  measurementLabels: Array<string | null | undefined> = [],
): string {
  const existing = (lineRoom ?? "").trim();
  if (existing) return existing;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const raw of measurementLabels) {
    const name = (raw ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.length === 1 ? names[0] : "";
}

export function cutGroupsEqual<P extends { productId?: string; label?: string; sellPrice?: string }>(
  a: AlignableCutGroup<P>[],
  b: AlignableCutGroup<P>[],
): boolean {
  if (a.length !== b.length) return false;
  const key = (p: P | null) =>
    p ? `${p.productId ?? ""}|${p.label ?? ""}|${p.sellPrice ?? ""}` : "";
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.id !== y.id) return false;
    if (x.area !== y.area) return false;
    if ((x.sourceRoomId ?? "") !== (y.sourceRoomId ?? "")) return false;
    if (!!x.unplanned !== !!y.unplanned) return false;
    if (key(x.product) !== key(y.product)) return false;
    if (x.cuts.length !== y.cuts.length) return false;
    for (let j = 0; j < x.cuts.length; j++) {
      const c = x.cuts[j];
      const d = y.cuts[j];
      if (c.id !== d.id || c.lf !== d.lf || c.li !== d.li || c.width !== d.width) return false;
    }
  }
  return true;
}
