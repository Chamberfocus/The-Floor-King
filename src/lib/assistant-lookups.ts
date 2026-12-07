import { getProfile } from "@/lib/auth";
import { listCustomers, getCustomer } from "@/lib/data/customers";
import { listJobs, getJob } from "@/lib/data/jobs";
import { listEstimatesQueue } from "@/lib/data/estimates";
import { listInvoicesQueue, listInvoicesForCustomer, invoiceDisplayTotals } from "@/lib/data/invoices";
import { searchCatalog } from "@/lib/data/products";
import { getTodayTasks } from "@/lib/data/day-tasks";
import { getBusinessPulse } from "@/lib/data/pulse";
import { formatMoney, formatDate } from "@/lib/format";
import { navItemsForRole } from "@/lib/nav";
import { lineSkipsAreaCartonMath } from "@/lib/estimate-calc";
import {
  REPORT_KINDS,
  roleCanSeeMoney,
  type ReportKind,
} from "@/lib/assistant-runtime";
import type { UserRole } from "@/lib/types";

function ftIn(inches: number | null): string {
  const n = Number(inches) || 0;
  if (n <= 0) return "";
  const ft = Math.floor(n / 12);
  const inch = Math.round(n % 12);
  return inch > 0 ? `${ft}'${inch}"` : `${ft}'`;
}

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export async function runAssistantLookup(
  name: string,
  input: Record<string, unknown>,
  role: UserRole,
): Promise<string> {
  switch (name) {
    case "search_customers":
      return searchCustomers(s(input.query));
    case "get_customer":
      return loadCustomer(s(input.customerId));
    case "search_jobs":
      return searchJobs(s(input.query), s(input.status), role);
    case "get_job":
      return loadJob(s(input.jobId));
    case "search_estimates":
      return searchEstimates(s(input.query));
    case "search_invoices":
      return searchInvoices(s(input.query), s(input.view), role);
    case "search_catalog":
      return searchProducts(s(input.query));
    case "run_report":
      return runReport(s(input.kind) as ReportKind, role);
    case "list_pages":
      return listPages(role);
    default:
      return `Unknown tool: ${name}`;
  }
}

async function searchCustomers(query: string): Promise<string> {
  if (query.length < 2) return "Give me at least 2 letters to search customers.";
  const rows = (await listCustomers({ search: query, excludeCancelled: true })).slice(0, 8);
  if (!rows.length) return `No customers matched "${query}".`;
  return rows
    .map((c) => {
      const where = [c.street, c.city, c.state].filter(Boolean).join(", ");
      const due = c.next_action_due ? `; follow-up ${formatDate(c.next_action_due)}` : "";
      return `- customerId=${c.id} | ${c.full_name}${c.phone ? ` ${c.phone}` : ""} — ${c.stage}${where ? `; ${where}` : ""}${due}`;
    })
    .join("\n");
}

async function loadCustomer(id: string): Promise<string> {
  if (!id) return "Need a customerId.";
  const c = await getCustomer(id);
  if (!c) return "I couldn't find that customer (or you don't have access).";
  const addr = [c.street, c.city, c.state, c.zip].filter(Boolean).join(", ");
  const lines = [
    `customerId=${c.id}`,
    c.full_name,
    c.phone ? `Phone ${c.phone}` : null,
    c.email ? `Email ${c.email}` : null,
    addr ? `Address ${addr}` : null,
    `Stage ${c.stage}`,
    c.next_action_due ? `Follow-up ${formatDate(c.next_action_due)}` : null,
    c.notes ? `Notes ${c.notes.slice(0, 400)}` : null,
  ];
  try {
    const inv = await customerInvoiceSummary(id);
    if (inv !== "No open invoices.") lines.push(`Open invoices: ${inv}`);
  } catch {
    /* crew/warehouse may not have invoice access */
  }
  lines.push(`Open /customers/${c.id}`);
  return lines.filter(Boolean).join("\n");
}

async function searchJobs(query: string, status: string, role: UserRole): Promise<string> {
  const profile = await getProfile();
  const mine =
    role === "crew" && profile
      ? await listJobs({ assignedTo: profile.id })
      : role === "salesman" && profile
        ? await listJobs({ mineFor: profile.id })
        : await listJobs();
  const q = query.toLowerCase();
  const rows = mine
    .filter((j) => {
      if (status && j.status !== status) return false;
      if (!q) return j.status !== "completed" && j.status !== "cancelled";
      const hay = `${j.customer_name ?? ""} ${j.title ?? ""} ${j.site_city ?? ""} ${j.status}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 10);
  if (!rows.length) return query ? `No jobs matched "${query}".` : "No open jobs.";
  return rows
    .map((j) => {
      const where = [j.site_city, j.site_state].filter(Boolean).join(", ");
      return `- jobId=${j.id} customerId=${j.customer_id} | ${j.customer_name ?? "Customer"}${j.title ? ` (${j.title})` : ""} — ${j.status}, ${j.scheduled_date ? formatDate(j.scheduled_date) : "unscheduled"}${where ? `, ${where}` : ""}`;
    })
    .join("\n");
}

async function loadJob(id: string): Promise<string> {
  if (!id) return "Need a jobId.";
  const d = await getJob(id);
  if (!d) return "I couldn't find that job (or you don't have access).";
  const addr = [d.site_street, d.site_city, d.site_state, d.site_zip]
    .filter(Boolean)
    .join(", ");
  const lines = [
    `jobId=${d.id} customerId=${d.customer_id}`,
    `${d.customer?.full_name ?? "Customer"}${d.customer?.phone ? `, ${d.customer.phone}` : ""}`,
    addr ? `Address: ${addr}` : null,
    `Scheduled: ${d.scheduled_date ? formatDate(d.scheduled_date) : "unscheduled"}, status ${d.status}`,
  ];
  for (const li of d.line_items.slice(0, 30)) {
    const meas =
      li.length_in && li.width_in
        ? `${ftIn(li.length_in)} x ${ftIn(li.width_in)}`
        : li.quantity
          ? `${li.quantity} ${li.unit ?? ""}`.trim()
          : li.sqft && !lineSkipsAreaCartonMath(li)
            ? `${li.sqft} sq ft`
            : "";
    lines.push(
      `  - ${li.room ? `${li.room}: ` : ""}${li.description ?? "Item"}${meas ? ` (${meas})` : ""}`,
    );
  }
  if (d.notes) lines.push(`Notes: ${d.notes}`);
  lines.push(`Open /jobs/${d.id}`);
  return lines.filter(Boolean).join("\n");
}

async function searchEstimates(query: string): Promise<string> {
  if (query.length < 2) return "Give me at least 2 letters to search estimates.";
  const profile = await getProfile();
  const mineFor =
    profile?.role === "salesman" ? profile.id : undefined;
  const { rows } = await listEstimatesQueue({
    view: "all",
    search: query,
    page: 1,
    mineFor,
  });
  if (!rows.length) return `No estimates matched "${query}".`;
  return rows
    .slice(0, 8)
    .map(
      (e) =>
        `- estimateId=${e.id} customerId=${e.customer_id} | ${e.customer_name ?? "Customer"} — ${e.title || "Estimate"} (${e.status})  Open /estimates/${e.id}`,
    )
    .join("\n");
}

async function searchInvoices(
  query: string,
  view: string,
  role: UserRole,
): Promise<string> {
  if (!roleCanSeeMoney(role) && role !== "salesman") {
    return "Invoices aren't on this login.";
  }
  const v = view === "overdue" || view === "open" || view === "all" ? view : "open";
  const { rows } = await listInvoicesQueue({
    view: v,
    search: query || undefined,
    page: 1,
  });
  if (!rows.length) return query ? `No invoices matched "${query}".` : "No invoices in that view.";
  return rows
    .slice(0, 8)
    .map((inv) => {
      const tot = invoiceDisplayTotals(inv);
      return `- invoiceId=${inv.id} customerId=${inv.customer_id} | ${inv.customer_name ?? "Customer"} ${inv.number || ""} — ${inv.status}, due ${inv.due_date ? formatDate(inv.due_date) : "—"}, balance ${formatMoney(tot.balance)}  Open /invoices/${inv.id}`;
    })
    .join("\n");
}

async function searchProducts(query: string): Promise<string> {
  if (query.length < 2) return "Give me at least 2 letters to search the catalog.";
  const rows = (await searchCatalog(query, { limit: 8 })).slice(0, 8);
  if (!rows.length) return `No catalog items matched "${query}".`;
  return rows
    .map((p) => {
      const label = [p.manufacturer, p.style, p.color].filter(Boolean).join(" ");
      return `- ${label || p.name}${p.sku ? ` (${p.sku})` : ""}`;
    })
    .join("\n");
}

async function runReport(kind: ReportKind, role: UserRole): Promise<string> {
  if (!(REPORT_KINDS as readonly string[]).includes(kind)) {
    return `Reports I can build: ${REPORT_KINDS.join(", ")}.`;
  }
  if (kind === "pulse" && !roleCanSeeMoney(role)) {
    return "Business pulse is for office/owner logins.";
  }
  if ((kind === "collect" || kind === "overdue_invoices") && !roleCanSeeMoney(role) && role !== "salesman") {
    return "Collections reports are for office/sales logins.";
  }

  if (kind === "today" || kind === "followups" || kind === "collect") {
    const tasks = await getTodayTasks();
    const want =
      kind === "today"
        ? tasks
        : kind === "followups"
          ? tasks.filter((t) => t.kind === "followup")
          : tasks.filter((t) => t.kind === "collect");
    if (!want.length) return kind === "today" ? "Nothing queued for today." : "Nothing in that list.";
    return want
      .slice(0, 15)
      .map(
        (t) =>
          `- ${t.urgent ? "URGENT " : ""}${t.title}${t.amount ? ` ${formatMoney(t.amount)}` : ""}${t.sub ? ` — ${t.sub}` : ""}  ${t.href}`,
      )
      .join("\n");
  }

  if (kind === "overdue_invoices") {
    const { rows } = await listInvoicesQueue({ view: "overdue", page: 1 });
    if (!rows.length) return "No overdue invoices.";
    return rows
      .slice(0, 12)
      .map((inv) => {
        const tot = invoiceDisplayTotals(inv);
        return `- ${inv.customer_name ?? "Customer"} ${inv.number || ""} due ${inv.due_date ? formatDate(inv.due_date) : "—"}  ${formatMoney(tot.balance)}  /invoices/${inv.id}`;
      })
      .join("\n");
  }

  if (kind === "open_jobs") {
    return searchJobs("", "", role);
  }

  if (kind === "pulse") {
    const pulse = await getBusinessPulse();
    const lines = [
      `Month ${pulse.monthLabel}`,
      `Collected ${formatMoney(pulse.thisMonth.collected)}, net ${formatMoney(pulse.thisMonth.net)} (last month net ${formatMoney(pulse.lastMonth.net)})`,
      `AR ${formatMoney(pulse.ar.total)} across ${pulse.ar.count} invoices; 90+ days ${formatMoney(pulse.ar.d90plus)}`,
      `Average job margin ${Math.round(pulse.avgJobMargin)}% (target ${Math.round(pulse.settings.target_gross_margin_pct)}%)`,
    ];
    if (pulse.bestSeller) {
      lines.push(
        `Best seller ${pulse.bestSeller.name} — ${formatMoney(pulse.bestSeller.revenue)} / ${pulse.bestSeller.jobs} jobs`,
      );
    }
    if (pulse.losingJobs.length) {
      lines.push("Jobs that lost money:");
      for (const j of pulse.losingJobs.slice(0, 5)) {
        lines.push(`- ${j.customer ?? j.title}: ${formatMoney(j.profit)}`);
      }
    }
    lines.push("Open /pulse for the full board. Accounting posting stays off.");
    return lines.join("\n");
  }

  return "I don't have that report.";
}

function listPages(role: UserRole): string {
  const items = navItemsForRole(role);
  return items.map((i) => `- ${i.label}: ${i.href}`).join("\n");
}

export async function customerInvoiceSummary(customerId: string): Promise<string> {
  const invoices = await listInvoicesForCustomer(customerId);
  const open = invoices.filter((inv) => invoiceDisplayTotals(inv).balance > 0.005);
  if (!open.length) return "No open invoices.";
  return open
    .slice(0, 8)
    .map((inv) => {
      const tot = invoiceDisplayTotals(inv);
      return `${inv.number || "Invoice"} ${formatMoney(tot.balance)} due ${inv.due_date ? formatDate(inv.due_date) : "—"}`;
    })
    .join("; ");
}
