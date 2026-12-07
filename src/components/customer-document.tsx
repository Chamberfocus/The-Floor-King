import type { OrgSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import type { PricedCustomerGroup } from "@/lib/customer-document";

/** Floor King red — used on the customer estimate and invoice only. */
export const CUSTOMER_DOC_BRAND = "#b51a00";

/**
 * Letter-size customer document chrome. Marked `data-print-root` so Download
 * PDF can capture it independently of the browser print dialog.
 */
export function CustomerDocumentShell({
  preview = false,
  children,
}: {
  preview?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      data-print-root
      className={cn(
        "text-black print:block",
        preview
          ? "mx-auto max-w-[816px] bg-white p-8 shadow-sm ring-1 ring-black/10 sm:p-10"
          : "hidden",
      )}
      style={{ fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif' }}
    >
      {children}
    </div>
  );
}

export function CustomerDocHeader({
  org,
  kind,
  number,
  meta,
  totalLabel,
  total,
}: {
  org: OrgSettings;
  kind: string;
  number: string;
  meta: { label: string; value: string }[];
  totalLabel?: string;
  total?: number | null;
}) {
  const contact = [org.phone, org.email].filter(Boolean).join("  ·  ");
  return (
    <div className="flex items-start justify-between gap-8">
      <div className="min-w-0">
        {org.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={org.logo_url}
            alt={org.company_name}
            className="h-20 w-auto max-w-[280px] object-contain"
          />
        ) : (
          <div className="text-[28px] font-extrabold tracking-tight leading-none">
            {org.company_name}
          </div>
        )}
        {org.logo_url ? (
          <div className="mt-1.5 text-[15px] font-semibold">{org.company_name}</div>
        ) : null}
        {org.address ? (
          <div className="mt-1 whitespace-pre-line text-[12px] leading-snug text-neutral-600">
            {org.address}
          </div>
        ) : null}
        {contact ? (
          <div className="mt-1 text-[12px] text-neutral-600">{contact}</div>
        ) : null}
      </div>
      <div className="w-[240px] shrink-0 text-right">
        <div
          className="text-[11px] font-bold uppercase tracking-[0.18em]"
          style={{ color: CUSTOMER_DOC_BRAND }}
        >
          {kind}
        </div>
        <div className="mt-0.5 text-[22px] font-extrabold tracking-tight">{number}</div>
        <dl className="mt-3 space-y-1 text-[12px]">
          {meta.map((row) => (
            <div key={row.label} className="flex justify-between gap-3">
              <dt className="text-neutral-500">{row.label}</dt>
              <dd className="font-medium">{row.value}</dd>
            </div>
          ))}
        </dl>
        {totalLabel && total != null ? (
          <div
            className="mt-3 border-t-2 pt-2"
            style={{ borderColor: CUSTOMER_DOC_BRAND }}
          >
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
              {totalLabel}
            </div>
            <div className="text-[26px] font-extrabold tabular-nums leading-none">
              {formatMoney(total)}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function CustomerDocParties({
  leftLabel,
  name,
  lines,
  jobSite,
  org,
}: {
  leftLabel: string;
  name?: string | null;
  lines?: string[];
  jobSite?: string | null;
  org: OrgSettings;
}) {
  const shownLines = (lines ?? []).filter(Boolean);
  const orgContact = [org.phone, org.email].filter(Boolean);
  if (!name && !jobSite) return null;
  return (
    <div
      className="mt-6 grid gap-6 border-l-4 px-4 py-3 sm:grid-cols-2"
      style={{
        borderColor: CUSTOMER_DOC_BRAND,
        background: "#faf6f5",
      }}
    >
      <div>
        <div
          className="text-[10px] font-bold uppercase tracking-[0.14em]"
          style={{ color: CUSTOMER_DOC_BRAND }}
        >
          {leftLabel}
        </div>
        {name ? (
          <div className="mt-0.5 text-[20px] font-extrabold leading-tight">{name}</div>
        ) : null}
        {shownLines.map((line) => (
          <div key={line} className="mt-0.5 text-[13px] text-neutral-700">
            {line}
          </div>
        ))}
        {jobSite ? (
          <div className="mt-2.5">
            <div
              className="text-[10px] font-bold uppercase tracking-[0.14em]"
              style={{ color: CUSTOMER_DOC_BRAND }}
            >
              Job site
            </div>
            <div className="text-[13px] font-semibold text-neutral-900">{jobSite}</div>
          </div>
        ) : null}
      </div>
      <div className="text-[13px] text-neutral-700 sm:text-right">
        <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
          Questions?
        </div>
        <div className="mt-0.5 font-semibold text-neutral-900">{org.company_name}</div>
        {org.phone ? <div className="mt-1">{org.phone}</div> : null}
        {org.email ? <div>{org.email}</div> : null}
        {orgContact.length === 0 && org.address ? (
          <div className="mt-1 whitespace-pre-line">{org.address}</div>
        ) : null}
      </div>
    </div>
  );
}

export function CustomerDocAmountTable({
  groups,
}: {
  groups: PricedCustomerGroup[];
}) {
  if (!groups.length) return null;
  const hideRoom = groups.length === 1 && groups[0].room === "Project";
  return (
    <table className="mt-5 w-full border-collapse">
      <thead>
        <tr
          className="text-[10px] font-bold uppercase tracking-[0.14em]"
          style={{ color: CUSTOMER_DOC_BRAND, borderBottom: `2px solid ${CUSTOMER_DOC_BRAND}` }}
        >
          <th className="pb-1.5 pr-3 text-left">Item</th>
          <th className="pb-1.5 pl-3 text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <CustomerDocGroupRows
            key={group.room}
            group={group}
            hideRoom={hideRoom}
          />
        ))}
      </tbody>
    </table>
  );
}

function CustomerDocGroupRows({
  group,
  hideRoom,
}: {
  group: PricedCustomerGroup;
  hideRoom: boolean;
}) {
  return (
    <>
      {hideRoom ? null : (
        <tr>
          <td
            colSpan={2}
            className="pt-3.5 pb-1 text-[12px] font-bold uppercase tracking-[0.08em] text-neutral-800"
          >
            {group.room}
          </td>
        </tr>
      )}
      {group.items.map((item, i) => (
        <tr key={`${group.room}-${i}`} className="align-top border-b border-neutral-200">
          <td className="py-2 pr-3">
            <div className="text-[14px] font-semibold leading-snug">{item.label}</div>
            {item.note ? (
              <div className="mt-0.5 text-[12px] leading-snug text-neutral-600">
                {item.note}
              </div>
            ) : null}
          </td>
          <td className="py-2 pl-3 text-right text-[14px] tabular-nums text-neutral-800">
            {formatMoney(item.amount)}
          </td>
        </tr>
      ))}
    </>
  );
}

export function CustomerDocTotals({
  rows,
  totalLabel,
  total,
  note,
}: {
  rows: { label: string; value: string }[];
  totalLabel: string;
  total: number;
  note?: string;
}) {
  return (
    <div className="ml-auto mt-6 w-[280px] break-inside-avoid">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex justify-between border-b border-neutral-200 py-1.5 text-[13px]"
        >
          <span className="text-neutral-600">{row.label}</span>
          <span className="tabular-nums">{row.value}</span>
        </div>
      ))}
      <div
        className="mt-1 flex items-baseline justify-between border-t-2 pt-2.5"
        style={{ borderColor: CUSTOMER_DOC_BRAND }}
      >
        <span className="text-[15px] font-bold">{totalLabel}</span>
        <span className="text-[22px] font-extrabold tabular-nums">
          {formatMoney(total)}
        </span>
      </div>
      {note ? (
        <div className="mt-1 text-[11px] text-neutral-500">{note}</div>
      ) : null}
    </div>
  );
}

export function CustomerDocClose({
  org,
  preparedBy,
  kind,
  extra,
}: {
  org: OrgSettings;
  preparedBy?: string | null;
  kind: "estimate" | "invoice";
  extra?: React.ReactNode;
}) {
  const website = org.website
    ? org.website.replace(/^https?:\/\//, "")
    : "";
  return (
    <div className="mt-10 break-inside-avoid">
      {kind === "estimate" ? (
        <p className="text-[13px] leading-relaxed text-neutral-800">
          Thank you for the opportunity. Look this over and call or text if
          anything should be different — we&apos;re happy to adjust it.
        </p>
      ) : (
        <div className="text-[13px] leading-relaxed text-neutral-800">
          <div
            className="text-[10px] font-bold uppercase tracking-[0.14em]"
            style={{ color: CUSTOMER_DOC_BRAND }}
          >
            How to pay
          </div>
          <p className="mt-1">
            Cash, check, or card. Please make checks payable to {org.company_name}.
            {org.financing_url ? " Financing is available — ask us." : ""}
          </p>
        </div>
      )}
      <p className="mt-2 text-[12px] leading-relaxed text-neutral-600">
        A 3.5% surcharge applies to credit card payments. Check or cash has no
        extra fee.
      </p>
      {extra}
      {kind === "estimate" ? (
        <div className="mt-5 text-[13px]">
          <p className="mb-0.5 text-neutral-600">Thank you,</p>
          <p className="font-semibold">{preparedBy || org.company_name}</p>
        </div>
      ) : null}
      <div className="mt-8 flex items-center justify-between border-t border-neutral-300 pt-2 text-[11px] text-neutral-500">
        <span>{org.company_name}</span>
        <span>{website || org.phone || ""}</span>
      </div>
    </div>
  );
}
