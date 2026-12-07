/**
 * Shared helpers for the customer-facing estimate and invoice documents.
 * Presentation only — never exposes quantities, unit costs, or margins.
 */

export type CustomerDocKind = "estimate" | "invoice";

export type PricedCustomerItem = {
  label: string;
  note: string;
  amount: number;
};

export type PricedCustomerGroup = {
  room: string;
  items: PricedCustomerItem[];
};

/** Safe PDF basename: "Estimate-EST-3F9A2C-Jane-Doe.pdf" */
export function customerDocFileName(
  kind: CustomerDocKind,
  number: string,
  customerName?: string | null,
): string {
  const stem = kind === "estimate" ? "Estimate" : "Invoice";
  const ref = slugDocPart(number) || stem;
  const who = slugDocPart(customerName ?? "");
  const parts = [stem, ref === stem ? "" : ref, who].filter(Boolean);
  return `${parts.join("-")}.pdf`;
}

function slugDocPart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Group priced customer lines by room, dropping $0 rows. A blank room becomes
 * "Project" so a one-area job still reads as a single list.
 */
export function groupPricedLinesByRoom(
  lines: {
    room?: string | null;
    label: string;
    note?: string | null;
    amount: number;
  }[],
): PricedCustomerGroup[] {
  const groups: PricedCustomerGroup[] = [];
  const at = new Map<string, number>();
  for (const line of lines) {
    if (!(line.amount > 0)) continue;
    const room = (line.room ?? "").trim() || "Project";
    let idx = at.get(room);
    if (idx === undefined) {
      idx = groups.length;
      at.set(room, idx);
      groups.push({ room, items: [] });
    }
    groups[idx].items.push({
      label: line.label.trim() || "Flooring",
      note: (line.note ?? "").trim(),
      amount: line.amount,
    });
  }
  return groups;
}
