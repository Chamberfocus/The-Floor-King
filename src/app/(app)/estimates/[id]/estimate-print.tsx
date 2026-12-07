"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Save, ListChecks, Receipt } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EstimateOptionCards } from "@/components/estimate-option-cards";
import { customerCopyNarrative, customerFacingJobNotes, customerFacingLineNote, customerLineLabel, buildCustomerScope, projectDetailsShown } from "@/lib/customer-scope";
import { CustomerScopeView } from "@/components/customer-scope-view";
import {
  CustomerDocumentShell,
  CustomerDocHeader,
  CustomerDocParties,
  CustomerDocAmountTable,
  CustomerDocTotals,
  CustomerDocClose,
} from "@/components/customer-document";
import { DocumentActions } from "@/components/document-actions";
import { customerDocFileName, groupPricedLinesByRoom } from "@/lib/customer-document";
import { optionTotalsWithDiscount, lineTotal } from "@/lib/estimate-calc";
import { computeBillRecovery, presentCustomerBill, type BillRecoverySettings } from "@/lib/bill-recovery";
import { docRef } from "@/lib/format";
import { formatMoney, formatDate } from "@/lib/format";
import { PRODUCT_CATEGORY_LABELS } from "@/lib/types";
import type { Customer, Estimate, OrgSettings } from "@/lib/types";
import { saveEstimateNotes, setEstimatePresentation, setEstimateProjectDetails } from "../actions";

function Seg({
  value,
  options,
  onChange,
  disabled,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex rounded-md border p-0.5 text-sm">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-3 py-1 font-medium",
            value === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Two independent per-estimate switches for the customer copy:
 *  • Itemized (a price on each line) vs Lump sum (one total).
 *  • Whether the captured questionnaire answers (Project details) appear.
 * Presentation only — the underlying totals and the firewall on quantities /
 * unit costs / margins never change.
 */
export function EstimateCustomerControls({
  estimateId,
  presentation,
  showProjectDetails,
}: {
  estimateId: string;
  presentation: string;
  showProjectDetails: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [detailsOn, setDetailsOn] = useState(showProjectDetails);
  useEffect(() => {
    setDetailsOn(showProjectDetails);
  }, [showProjectDetails]);
  const itemized = presentation !== "summary";
  const setPres = (v: string) =>
    start(async () => {
      await setEstimatePresentation(estimateId, v === "summary" ? "summary" : "detailed");
      router.refresh();
    });
  const setPD = (v: string) => {
    const next = v === "on";
    setDetailsOn(next);
    start(async () => {
      const res = await setEstimateProjectDetails(estimateId, next);
      if (!res.ok) {
        setDetailsOn(showProjectDetails);
        toast.error("Couldn't update project details. Try again.");
        return;
      }
      router.refresh();
    });
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-8">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Receipt className="size-4 text-muted-foreground" /> Customer sees
        </span>
        <Seg
          value={itemized ? "detailed" : "summary"}
          disabled={pending}
          onChange={setPres}
          options={[
            { value: "detailed", label: "Itemized" },
            { value: "summary", label: "Lump sum" },
          ]}
        />
        <span className="text-xs text-muted-foreground">
          {itemized ? "A price on each line." : "One all-inclusive total."}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <ListChecks className="size-4 text-muted-foreground" /> Project details
        </span>
        <Seg
          value={detailsOn ? "on" : "off"}
          disabled={pending}
          onChange={setPD}
          options={[
            { value: "on", label: "On" },
            { value: "off", label: "Off" },
          ]}
        />
      </div>
    </div>
  );
}

/** Opens the print dialog automatically (used after "Create & print"). */
export function AutoPrint() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, []);
  return null;
}

/** Print and Download PDF as two separate actions. */
export function PrintEstimateButton({
  number,
  customerName,
}: {
  number: string;
  customerName?: string | null;
}) {
  return (
    <DocumentActions
      size="lg"
      fileName={customerDocFileName("estimate", number, customerName)}
    />
  );
}

/** Editable notes shown on the estimate and its printed copy. */
export function EstimateNotesEditor({
  estimateId,
  notes,
}: {
  estimateId: string;
  notes: string | null;
}) {
  const [value, setValue] = useState(notes ?? "");
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const fd = new FormData();
      fd.set("id", estimateId);
      fd.set("notes", value);
      await saveEstimateNotes(fd);
      toast.success("Notes saved");
    });
  return (
    <div className="space-y-2">
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={5}
        placeholder="Description — fills the body of the estimate. Describe the whole job in words: what's being installed and where, take-up & haul-away, matching stairnosing & transitions, toilet reset, undercuts, etc. Shown to the customer."
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={save} disabled={pending}>
          <Save className="size-3.5" /> {pending ? "Saving…" : "Save description"}
        </Button>
      </div>
    </div>
  );
}

/**
 * The professional, print-only estimate. Shows the customer the FULL scope —
 * every room, product, and piece of work — for a single LUMP-SUM price, with no
 * square footage, linear footage, quantities, or unit pricing. The staff copy on
 * the same page keeps the numbers; only this printed copy hides them.
 */
export function EstimatePrintDoc({
  org,
  customer,
  estimate,
  preparedBy,
  siteAddress = null,
  preview = false,
  billSettings = null,
}: {
  org: OrgSettings;
  customer: Customer | null;
  estimate: Estimate;
  preparedBy?: string | null;
  /** The property the work is at, when it isn't the account's own address. */
  siteAddress?: {
    label: string | null;
    street: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  } | null;
  /** On-screen document preview: show the doc as a white sheet (not print-only). */
  preview?: boolean;
  /** Buried into the line prices. Never itemized on this copy. */
  billSettings?: BillRecoverySettings | null;
}) {
  const options = estimate.options ?? [];
  // Multiple options with no choice made yet → present them side by side so the
  // customer can compare. Once one is accepted (or there's only one), collapse to
  // that single scope + price.
  const showComparison = options.length > 1 && !estimate.accepted_option_id;
  const chosen =
    options.find((o) => o.id === estimate.accepted_option_id) ?? options[0] ?? null;
  const lines = chosen?.line_items ?? [];
  const flooringTotals = optionTotalsWithDiscount(
    lines,
    estimate.tax_rate,
    estimate.discount_kind,
    estimate.discount_value,
  );
  const recovery = computeBillRecovery(
    flooringTotals.subtotal - flooringTotals.discount,
    billSettings ?? {},
  );
  const presented = presentCustomerBill({
    lineTotals: lines.map((l) => lineTotal(l)),
    discount: flooringTotals.discount,
    taxRatePct: estimate.tax_rate,
    added: recovery.added,
  });
  const totals = {
    subtotal: presented.subtotal,
    discount: presented.discount,
    tax: presented.tax,
    total: presented.total,
  };
  const shownLineAmount = (index: number) => presented.lineTotals[index] ?? 0;
  // "Itemized" prices each line; otherwise one lump sum. Firewall-safe either way
  // (no sq ft / quantities / unit costs / margins / carpet cuts).
  const itemized = estimate.presentation !== "summary";
  const number = docRef("EST", estimate.id);

  // Body content (customer-facing): the job description. Never internal
  // estimate.notes (cost/margin commentary).
  const showDetails = projectDetailsShown(estimate.show_project_details);
  const description = customerCopyNarrative(
    showDetails ? customerFacingJobNotes(estimate.job_description) : estimate.job_description,
    showDetails,
  );
  /**
   * The headline on a lump-sum quote.
   *
   * It used to be whichever PRODUCT cost most, run through customerLineLabel —
   * so a quote went out headed "Perfect 10 TBD", a placeholder product name
   * sitting where the description of the work should be. On a summary quote
   * that line is the first thing the customer reads.
   *
   * Describe the WORK instead, from the material categories actually on the
   * option: "Luxury vinyl plank & carpet — materials and installation". No
   * single product can hijack it, and a mixed job stops being described by one
   * of its parts.
   */
  const primaryLabel = (() => {
    // Only the floor itself names the job. Underlayment, trim and sundries are
    // companions — they ride along with whatever is being laid, and a quote
    // headed "Underlayment" describes nothing.
    const FLOOR = new Set([
      "carpet",
      "lvp",
      "hardwood",
      "laminate",
      "tile",
      "vinyl",
    ]);
    const named = [
      ...new Set(
        lines
          .filter(
            (l) => l.category && FLOOR.has(l.category) && lineTotal(l) > 0,
          )
          .map((l) => PRODUCT_CATEGORY_LABELS[l.category!])
          .filter(Boolean),
      ),
    ].slice(0, 3);
    if (named.length) {
      const list =
        named.length === 1
          ? named[0]
          : `${named.slice(0, -1).join(", ")} & ${named[named.length - 1]}`;
      return `${list} — materials and installation`;
    }
    // No recognised floor category — a tile job written as one lump, say. Fall
    // back to the priciest line's own label, which is usually written for the
    // customer already, then to the estimate title.
    const primary = lines
      .filter((l) => l.category !== "labor" && lineTotal(l) > 0)
      .sort((a, b) => lineTotal(b) - lineTotal(a))[0];
    return primary
      ? customerLineLabel(primary)
      : estimate.title || "Flooring — materials and installation";
  })();
  const taxLabel =
    Number(estimate.tax_rate) > 0 ? `Tax (${estimate.tax_rate}%)` : "Tax (Non-taxable 0%)";
  const custAddr = customer
    ? [customer.street, [customer.city, customer.state].filter(Boolean).join(", "), customer.zip]
        .filter(Boolean)
        .join(", ")
    : "";
  const custContact = customer
    ? [customer.phone, customer.email].filter(Boolean).join("   ·   ")
    : "";
  /**
   * The job site, printed.
   *
   * A landlord's five estimates were identical on paper — same name, same
   * billing address — so the only way to tell which unit a quote covered was to
   * open it. Shown only when it differs from the billing address, so a normal
   * homeowner's estimate doesn't gain a redundant second address.
   */
  const siteLine = siteAddress
    ? [
        siteAddress.street,
        [siteAddress.city, siteAddress.state].filter(Boolean).join(", "),
        siteAddress.zip,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const siteText = siteAddress
    ? siteAddress.label && siteLine
      ? `${siteAddress.label} — ${siteLine}`
      : siteAddress.label || siteLine
    : "";
  const showSite = !!siteText && siteText !== custAddr;
  const scope = buildCustomerScope(lines, description);
  const pricedGroups = groupPricedLinesByRoom(
    lines.map((l, i) => ({
      room: l.room,
      label: customerLineLabel(l),
      note: customerFacingLineNote(l.note),
      amount: shownLineAmount(i),
    })),
  );
  const meta = [
    { label: "Date", value: formatDate(estimate.created_at) },
    estimate.valid_until
      ? { label: "Valid until", value: formatDate(estimate.valid_until) }
      : null,
  ].filter((row): row is { label: string; value: string } => !!row);
  const totalRows = [
    { label: "Subtotal", value: formatMoney(totals.subtotal) },
    ...(totals.discount > 0
      ? [{ label: "Discount", value: `−${formatMoney(totals.discount)}` }]
      : []),
    { label: taxLabel, value: formatMoney(totals.tax) },
  ];

  return (
    <CustomerDocumentShell preview={preview}>
      <CustomerDocHeader
        org={org}
        kind="Estimate"
        number={number}
        meta={meta}
        totalLabel={showComparison ? undefined : "Total"}
        total={showComparison ? null : totals.total}
      />
      <CustomerDocParties
        leftLabel="Prepared for"
        name={customer?.full_name}
        lines={[custAddr, custContact]}
        jobSite={showSite ? siteText : null}
        org={org}
      />

      {showComparison ? (
        <div className="mt-6">
          <div
            className="mb-3 text-[10px] font-bold uppercase tracking-[0.14em]"
            style={{ color: "#b51a00" }}
          >
            Your options — choose the one that fits
          </div>
          {description ? (
            <p className="mb-4 whitespace-pre-wrap text-[14px] leading-relaxed">
              {description}
            </p>
          ) : null}
          <EstimateOptionCards estimate={estimate} printMode billSettings={billSettings} />
          <p className="mt-4 text-[13px] leading-relaxed text-neutral-600">
            Each option is one all-inclusive price — materials, professional
            installation, and site preparation as described. Applicable tax
            included. Approve the option you want, or tell us what to change.
          </p>
        </div>
      ) : (
        <>
          {options.length > 1 && chosen?.name ? (
            <div className="mt-6 text-[18px] font-bold">{chosen.name}</div>
          ) : null}
          {itemized && description ? (
            <p className="mt-5 whitespace-pre-wrap text-[14px] leading-relaxed">
              {description}
            </p>
          ) : null}

          {itemized ? (
            <CustomerDocAmountTable groups={pricedGroups} />
          ) : (
            <div className="mt-5">
              <div className="mb-3 text-[16px] font-bold">{primaryLabel}</div>
              <CustomerScopeView
                scope={scope}
                variant="full"
                narrative={description}
              />
            </div>
          )}

          <CustomerDocTotals
            rows={itemized ? totalRows : []}
            totalLabel="Total"
            total={totals.total}
            note="Applicable tax included."
          />
        </>
      )}

      <CustomerDocClose org={org} preparedBy={preparedBy} kind="estimate" />
    </CustomerDocumentShell>
  );
}
