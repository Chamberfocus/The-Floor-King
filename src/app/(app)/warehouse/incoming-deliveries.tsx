"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Truck, PackageCheck, AlertTriangle, ChevronDown, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { hardSurfaceAreaCartonCount } from "@/lib/estimate-calc";
import { computeMaterialTakeoff } from "@/lib/flooring-knowledge";
import { padRollCount } from "@/lib/job-scope";
import { billedQtyToSqft, normalizeUnit } from "@/lib/units";
import { receivePoLines, unreceivePoLine } from "./receiving-actions";
import type { ReceiveCondition } from "@/lib/material-notice";

import type { IncomingPoRow, IncomingPoItem } from "./receiving-actions";

// Re-exported so the page has one name to import.
export type IncomingItem = IncomingPoItem;
export type IncomingPo = IncomingPoRow;

const num = (v: string) => {
  const n = parseFloat(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** What the box should say on it, so a delivery can be matched by eye. */
function itemLabel(i: IncomingItem): string {
  return (
    [i.manufacturer, i.description, i.style, i.color].filter(Boolean).join(" · ") ||
    "Item"
  );
}

function cartonCountFor(i: IncomingItem, billedQty: number): number {
  // Exclusive carpet-tile warehouse incoming-delivery carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
  // Hard-surface warehouse incoming-delivery carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
  return hardSurfaceAreaCartonCount(
    {
      description: i.description,
      category: i.category,
      unit: i.unit,
      quantity: i.quantity,
      sqft_per_box: i.sqft_per_box,
      roll_width_ft: i.roll_width_ft,
    },
    billedQty,
  );
}

function PoCard({ po }: { po: IncomingPo }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, start] = useTransition();
  const receiveLock = useRef(false);
  // Pre-filled with what was ordered — the common case is that it all arrived,
  // and typing the same number 12 times is how checking stops happening.
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      po.items.map((i) => [
        i.id,
        String(i.received_qty ?? i.quantity ?? 0),
      ]),
    ),
  );
  const [notes, setNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      po.items.map((i) => [
        i.id,
        (i.receiving_note ?? "").replace(/^(Missing|Damaged)\s+—\s+/, ""),
      ]),
    ),
  );
  const [conditions, setConditions] = useState<Record<string, ReceiveCondition>>(() =>
    Object.fromEntries(
      po.items.map((i) => {
        const note = i.receiving_note ?? "";
        const condition: ReceiveCondition = note.startsWith("Damaged")
          ? "damaged"
          : note.startsWith("Missing")
            ? "missing"
            : "good";
        return [i.id, condition];
      }),
    ),
  );
  const [poNote, setPoNote] = useState("");

  const checked = po.items.filter((i) => i.received_at).length;
  const short = po.items.reduce(
    (s, i) => s + Math.max(Number(i.quantity ?? 0) - Number(i.received_qty ?? 0), 0),
    0,
  );
  const allChecked = po.items.length > 0 && checked === po.items.length;
  const complete = allChecked && short <= 0.005;
  // Exclusive carpet-tile warehouse incoming Short mixed-product SUM is not the order — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
  // Hard-surface warehouse incoming Short leftover planted mixed-product SUM stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage.
  const shortUnits = po.items.map((i) => (i.unit || "").trim());
  const mixedShort = new Set(shortUnits).size > 1;

  const submit = () => {
    if (receiveLock.current) return;
    receiveLock.current = true;
    start(async () => {
      try {
      const res = await receivePoLines({
        poId: po.id,
        lines: po.items.map((i) => ({
          itemId: i.id,
          receivedQty: counts[i.id] ?? "0",
          note: notes[i.id] ?? "",
          condition: conditions[i.id] ?? "good",
        })),
        note: poNote,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      // Exclusive carpet-tile warehouse incoming Short toast mixed-product SUM is not the order — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
      // Hard-surface warehouse incoming Short leftover planted toast mixed-product SUM stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage.
      toast.success(
        res.fullyReceived
          ? "Purchase order received. The job is not warehouse-ready until the warehouse confirms it."
          : mixedShort ? "Checked in. Still outstanding." : `Checked in. ${(res.short ?? 0).toFixed(2)} still outstanding.`,
      );
      router.refresh();
      } finally {
        receiveLock.current = false;
      }
    });
  };

  const undo = (itemId: string) =>
    start(async () => {
      await unreceivePoLine({ poId: po.id, itemId });
      router.refresh();
    });

  return (
    <div
      id={`po-${po.id}`}
      className={cn(
        "scroll-mt-24 rounded-lg border",
        po.backordered && "border-amber-300 dark:border-amber-900",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left"
      >
        <Truck className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {po.po_number ? `PO-${po.po_number}` : "Draft PO"}
              {po.supplier ? ` · ${po.supplier}` : ""}
            </span>
            {complete ? (
              <Badge className="bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300">
                Received
              </Badge>
            ) : allChecked ? (
              <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {mixedShort ? "Short" : `Short ${short}`}
              </Badge>
            ) : checked > 0 ? (
              <Badge variant="outline">
                {checked} of {po.items.length} checked
              </Badge>
            ) : (
              <Badge variant="outline">{po.items.length} items to check</Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">
            {[po.customerName, po.jobTitle].filter(Boolean).join(" · ") ||
              "No job attached"}
            {po.eta_date ? ` · ETA ${formatDate(po.eta_date)}` : " · no ETA"}
          </p>
        </div>
        <ChevronDown
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>

      {open ? (
        <div className="border-t p-3">
          <p className="mb-2 text-xs text-muted-foreground">
            Count what is good enough to install. Mark anything missing or
            damaged, and say what happened. A full good count confirms the
            order. It does not tell the customer.
          </p>

          <div className="space-y-2">
            {po.items.map((i) => {
              const entered = num(counts[i.id] ?? "0");
              const ordered = Number(i.quantity ?? 0);
              const differs = Math.abs(entered - ordered) > 0.005;
              const orderedCartons = cartonCountFor(i, ordered);
              // Exclusive carpet-tile warehouse incoming-delivery arrived order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Hard-surface warehouse incoming-delivery arrived order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
              const enteredCartons = cartonCountFor(i, entered);
              const outstanding = Math.max(ordered - entered, 0);
              // Exclusive carpet-tile warehouse incoming-delivery outstanding order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Hard-surface warehouse incoming-delivery outstanding order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
              const outstandingCartons = cartonCountFor(i, outstanding);
              const unitKey = normalizeUnit(i.unit);
              // Exclusive carpet-tile incoming-delivery pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Hard-surface incoming-delivery pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
              const incomingPadTakeoff =
                i.category === "underlayment" && i.unit !== "sheet"
                  ? computeMaterialTakeoff({
                      family: "other",
                      measuredSqft:
                        billedQtyToSqft(ordered, unitKey === "sqyd" ? "sqyd" : "sqft") ?? 0,
                      wasteAlreadyInQuantity: true,
                      sqftPerBox: Number(i.sqft_per_box) > 0 ? Number(i.sqft_per_box) : null,
                      billingUnit: unitKey === "sqyd" ? "sqyd" : "sqft",
                      takeoffLabel: "Carpet pad",
                    })
                  : null;
              // Exclusive carpet-tile incoming-delivery arrived pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Hard-surface incoming-delivery arrived pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
              const incomingArrivedPadTakeoff =
                i.category === "underlayment" && i.unit !== "sheet"
                  ? computeMaterialTakeoff({
                      family: "other",
                      measuredSqft:
                        billedQtyToSqft(entered, unitKey === "sqyd" ? "sqyd" : "sqft") ?? 0,
                      wasteAlreadyInQuantity: true,
                      sqftPerBox: Number(i.sqft_per_box) > 0 ? Number(i.sqft_per_box) : null,
                      billingUnit: unitKey === "sqyd" ? "sqyd" : "sqft",
                      takeoffLabel: "Carpet pad",
                    })
                  : null;
              // Exclusive carpet-tile incoming-delivery outstanding pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Hard-surface incoming-delivery outstanding pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
              const incomingOutstandingPadTakeoff =
                i.category === "underlayment" && i.unit !== "sheet"
                  ? computeMaterialTakeoff({
                      family: "other",
                      measuredSqft:
                        billedQtyToSqft(outstanding, unitKey === "sqyd" ? "sqyd" : "sqft") ?? 0,
                      wasteAlreadyInQuantity: true,
                      sqftPerBox: Number(i.sqft_per_box) > 0 ? Number(i.sqft_per_box) : null,
                      billingUnit: unitKey === "sqyd" ? "sqyd" : "sqft",
                      takeoffLabel: "Carpet pad",
                    })
                  : null;
              // Exclusive carpet-tile incoming-delivery pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Underlayment incoming-delivery pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll.
              const padRolls = padRollCount(i.category, ordered, unitKey);
              // Exclusive carpet-tile warehouse incoming-delivery arrived order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Underlayment warehouse incoming-delivery arrived order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll.
              const enteredPadRolls = padRollCount(i.category, entered, unitKey);
              // Exclusive carpet-tile warehouse incoming-delivery outstanding order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
              // Underlayment warehouse incoming-delivery outstanding order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll.
              const outstandingPadRolls = padRollCount(i.category, outstanding, unitKey);
              return (
                <div
                  key={i.id}
                  className={cn(
                    "rounded-md border p-2",
                    differs && "border-amber-300 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30",
                  )}
                >
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{itemLabel(i)}</p>
                      <p className="text-xs text-muted-foreground">
                        Ordered {ordered} {i.unit}
                        {/* Exclusive carpet-tile warehouse incoming-delivery carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Hard-surface warehouse incoming-delivery carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
                        {orderedCartons
                          ? ` · 📦 ${orderedCartons} carton${orderedCartons === 1 ? "" : "s"}`
                          : incomingPadTakeoff?.cartons
                            ? ` · 📦 ${incomingPadTakeoff.cartons.cartonCount} carton${incomingPadTakeoff.cartons.cartonCount === 1 ? "" : "s"}`
                          : ""}
                        {/* Exclusive carpet-tile incoming-delivery pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Underlayment incoming-delivery pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll. */}
                        {orderedCartons || incomingPadTakeoff?.cartons
                          ? ""
                          : padRolls
                          ? ` · ${padRolls} roll${padRolls === 1 ? "" : "s"}`
                          : ""}
                        {i.item_no ? ` · item ${i.item_no}` : ""}
                        {i.received_at ? ` · checked ${formatDate(i.received_at)}` : ""}
                      </p>
                    </div>
                    <div className="flex items-end gap-2">
                      <div>
                        <label className="mb-1 block text-xs text-muted-foreground">
                          Arrived
                        </label>
                        <p className="mb-1 max-w-40 text-xs text-muted-foreground">
                          Ordered: {ordered} {i.unit || "units"}
                          {i.received_at
                            ? ` · Previously received: ${Number(i.received_qty ?? 0)} ${i.unit || "units"} · Remaining: ${Math.max(ordered - Number(i.received_qty ?? 0), 0)} ${i.unit || "units"}`
                            : " · Not checked in yet"}
                        </p>
                        <Input
                          inputMode="decimal"
                          value={counts[i.id] ?? ""}
                          onChange={(e) =>
                            setCounts({ ...counts, [i.id]: e.target.value })
                          }
                          className="w-24"
                          aria-label={`Quantity received for ${itemLabel(i)}`}
                        />
                        {/* Exclusive carpet-tile warehouse incoming-delivery arrived order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Hard-surface warehouse incoming-delivery arrived order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
                        {enteredCartons
                          ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              📦 {enteredCartons} carton{enteredCartons === 1 ? "" : "s"}
                            </p>
                          )
                          : incomingArrivedPadTakeoff?.cartons
                            ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              📦 {incomingArrivedPadTakeoff.cartons.cartonCount} carton{incomingArrivedPadTakeoff.cartons.cartonCount === 1 ? "" : "s"}
                            </p>
                            )
                          : null}
                        {/* Exclusive carpet-tile warehouse incoming-delivery outstanding order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Hard-surface warehouse incoming-delivery outstanding order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
                        {outstandingCartons
                          ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              📦 {outstandingCartons} carton{outstandingCartons === 1 ? "" : "s"} still outstanding
                            </p>
                          )
                          : incomingOutstandingPadTakeoff?.cartons
                            ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              📦 {incomingOutstandingPadTakeoff.cartons.cartonCount} carton{incomingOutstandingPadTakeoff.cartons.cartonCount === 1 ? "" : "s"} still outstanding
                            </p>
                            )
                          : null}
                        {/* Exclusive carpet-tile warehouse incoming-delivery arrived order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Underlayment warehouse incoming-delivery arrived order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll. */}
                        {enteredCartons || incomingArrivedPadTakeoff?.cartons
                          ? null
                          : enteredPadRolls
                          ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              {enteredPadRolls} roll{enteredPadRolls === 1 ? "" : "s"}
                            </p>
                          )
                          : null}
                        {/* Exclusive carpet-tile warehouse incoming-delivery outstanding order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Underlayment warehouse incoming-delivery outstanding order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll. */}
                        {outstandingCartons || incomingOutstandingPadTakeoff?.cartons
                          ? null
                          : outstandingPadRolls
                          ? (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              {outstandingPadRolls} roll{outstandingPadRolls === 1 ? "" : "s"} still outstanding
                            </p>
                          )
                          : null}
                      </div>
                      {i.received_at ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Undo this line"
                          onClick={() => undo(i.id)}
                          disabled={saving}
                        >
                          <Undo2 className="size-4" />
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1">
                    {(
                      [
                        ["good", "Good"],
                        ["missing", "Missing"],
                        ["damaged", "Damaged"],
                      ] as const
                    ).map(([value, label]) => {
                      const on = (conditions[i.id] ?? "good") === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          onClick={() =>
                            setConditions({ ...conditions, [i.id]: value })
                          }
                          className={cn(
                            "min-h-9 rounded-md border px-2.5 text-xs font-medium",
                            on
                              ? value === "good"
                                ? "border-emerald-600 bg-emerald-600 text-white"
                                : "border-amber-600 bg-amber-600 text-white"
                              : "hover:bg-muted",
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {differs || (conditions[i.id] ?? "good") !== "good" ? (
                    <Input
                      value={notes[i.id] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [i.id]: e.target.value })}
                      placeholder={
                        (conditions[i.id] ?? "good") === "damaged"
                          ? "What is damaged, and how much cannot be installed?"
                          : "What is missing, and how much is still on the way?"
                      }
                      className="mt-2"
                      aria-label={`Note for ${itemLabel(i)}`}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>

          <Input
            value={poNote}
            onChange={(e) => setPoNote(e.target.value)}
            placeholder="Note for the whole delivery (optional)"
            className="mt-3"
            aria-label="Delivery note"
          />

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button onClick={submit} disabled={saving}>
              <PackageCheck className="size-4" />
              {saving ? "Saving…" : "Check this delivery in"}
            </Button>
            <span className="text-xs text-muted-foreground">
              {po.items.every(
                (i) => Math.abs(num(counts[i.id] ?? "0") - Number(i.quantity ?? 0)) <= 0.005,
              )
                ? "A full count marks this purchase order received. It does not email the supplier, and it does not mark the job warehouse-ready."
                : "A short count stays partial. The purchase order is not marked fully received."}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * What's on order and what's landed. The warehouse could see jobs to stage but
 * never the purchase orders behind them, so there was no way to check a
 * delivery against what was actually ordered.
 */
export function IncomingDeliveries({
  pos,
  receivedTotal,
}: {
  pos: IncomingPo[];
  receivedTotal?: number;
}) {
  const waiting = pos.filter((p) => p.status === "ordered");
  const receivedRows = pos.filter((p) => p.status === "received");
  const problems = pos.filter((p) => p.backordered);

  if (!pos.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Nothing on order right now. Purchase orders show up here the moment
        they&apos;re placed.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {problems.length ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-900 dark:bg-amber-950/40">
          <AlertTriangle className="size-4 text-amber-600" />
          <span>
            <strong>{problems.length}</strong>{" "}
            {problems.length === 1 ? "purchase order is" : "purchase orders are"} marked
            backordered.
          </span>
        </div>
      ) : null}

      {waiting.map((po) => (
        <PoCard key={po.id} po={po} />
      ))}

      {receivedRows.length ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            Already received ({receivedTotal ?? receivedRows.length})
          </summary>
          <div className="mt-3 space-y-3">
            {receivedRows
              .map((po) => (
                <PoCard key={po.id} po={po} />
              ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
