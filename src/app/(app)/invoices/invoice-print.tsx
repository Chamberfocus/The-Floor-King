import {
  CustomerDocumentShell,
  CustomerDocHeader,
  CustomerDocParties,
  CustomerDocAmountTable,
  CustomerDocTotals,
  CustomerDocClose,
} from "@/components/customer-document";
import { CustomerScopeView } from "@/components/customer-scope-view";
import type { CustomerScope } from "@/lib/customer-scope";
import { groupPricedLinesByRoom } from "@/lib/customer-document";
import { formatDate, formatMoney } from "@/lib/format";
import type { EstimatePresentation, OrgSettings } from "@/lib/types";

export type InvoicePrintParty = {
  full_name: string;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phone?: string | null;
  email?: string | null;
};

export type InvoicePrintItem = {
  description: string;
  amount: number;
};

export type InvoicePrintTotals = {
  subtotal: number;
  tax: number;
  total: number;
  paid: number;
  credited: number;
  deposited?: number;
  writtenOff?: number;
  balance: number;
};

/** Customer invoice — scope in words, amounts without qty/rate. */
export function InvoicePrintDoc({
  org,
  customer,
  number,
  issueDate,
  dueDate,
  presentation,
  notes,
  terms,
  items,
  totals,
  scope,
  narrative,
  preview = false,
}: {
  org: OrgSettings;
  customer: InvoicePrintParty | null;
  number: string;
  issueDate: string;
  dueDate: string;
  presentation: EstimatePresentation;
  notes: string;
  terms: string;
  items: InvoicePrintItem[];
  totals: InvoicePrintTotals;
  scope: CustomerScope | null;
  narrative: string | null;
  preview?: boolean;
}) {
  const itemized = presentation !== "summary";
  const paidOff = totals.balance <= 0.005;
  const addr = customer
    ? [
        customer.street,
        [customer.city, customer.state].filter(Boolean).join(", "),
        customer.zip,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const contact = customer
    ? [customer.phone, customer.email].filter(Boolean).join("  ·  ")
    : "";
  const priced = groupPricedLinesByRoom(
    items
      .filter((it) => it.description.trim() && it.amount > 0)
      .map((it) => ({
        label: it.description.trim(),
        amount: it.amount,
      })),
  );
  const fallbackLines = items
    .map((it) => it.description.trim())
    .filter(Boolean);
  const meta = [
    issueDate ? { label: "Issued", value: formatDate(issueDate) } : null,
    dueDate ? { label: "Due", value: formatDate(dueDate) } : null,
  ].filter((row): row is { label: string; value: string } => !!row);

  const paymentRows: { label: string; value: string }[] = [];
  if (totals.paid > 0) {
    paymentRows.push({
      label: "Paid to date",
      value: `−${formatMoney(totals.paid)}`,
    });
  }
  if (totals.credited > 0) {
    paymentRows.push({
      label: "Credits applied",
      value: `−${formatMoney(totals.credited)}`,
    });
  }
  if ((totals.deposited ?? 0) > 0) {
    paymentRows.push({
      label: "Deposits applied",
      value: `−${formatMoney(totals.deposited ?? 0)}`,
    });
  }
  if ((totals.writtenOff ?? 0) > 0) {
    paymentRows.push({
      label: "Write-offs",
      value: `−${formatMoney(totals.writtenOff ?? 0)}`,
    });
  }
  const totalRows = [
    ...(itemized
      ? [
          { label: "Subtotal", value: formatMoney(totals.subtotal) },
          { label: "Tax", value: formatMoney(totals.tax) },
        ]
      : []),
    { label: "Invoice total", value: formatMoney(totals.total) },
    ...paymentRows,
  ];

  return (
    <CustomerDocumentShell preview={preview}>
      <CustomerDocHeader
        org={org}
        kind="Invoice"
        number={number}
        meta={meta}
        totalLabel={paidOff ? "Paid in full" : "Balance due"}
        total={paidOff ? totals.total : totals.balance}
      />
      <CustomerDocParties
        leftLabel="Bill to"
        name={customer?.full_name}
        lines={[addr, contact]}
        org={org}
      />

      <div className="mt-6">
        {scope ? (
          <CustomerScopeView
            scope={scope}
            variant={itemized ? "condensed" : "full"}
            narrative={narrative}
          />
        ) : !itemized && fallbackLines.length ? (
          <ul className="list-disc space-y-0.5 pl-5 text-[14px] leading-relaxed">
            {fallbackLines.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        ) : !itemized ? (
          <p className="text-[14px] leading-relaxed">
            Complete flooring project as described.
          </p>
        ) : null}
        {itemized ? <CustomerDocAmountTable groups={priced} /> : null}
        {notes ? (
          <p className="mt-4 whitespace-pre-wrap text-[13px] leading-relaxed text-neutral-700">
            {notes}
          </p>
        ) : null}
      </div>

      <CustomerDocTotals
        rows={totalRows}
        totalLabel={paidOff ? "Paid in full" : "Balance due"}
        total={paidOff ? totals.total : totals.balance}
        note="Applicable tax included."
      />

      <CustomerDocClose
        org={org}
        kind="invoice"
        extra={
          terms ? (
            <p className="mt-3 whitespace-pre-wrap text-[12px] text-neutral-600">
              {terms}
            </p>
          ) : null
        }
      />
    </CustomerDocumentShell>
  );
}
