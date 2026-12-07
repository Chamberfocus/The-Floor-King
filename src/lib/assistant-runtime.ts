import type { UserRole } from "@/lib/types";
import type { AiToolSpec } from "@/lib/ai";

export type AssistantAction =
  | { type: "complete_job"; jobId: string; label: string }
  | { type: "set_job_status"; jobId: string; status: string; label: string }
  | { type: "reschedule_job"; jobId: string; date: string; label: string }
  | { type: "add_note"; customerId: string; note: string; label: string }
  | { type: "set_followup"; customerId: string; date: string; label: string }
  | { type: "on_my_way"; customerId: string; label: string }
  | { type: "create_estimate"; customerId: string; description: string; label: string }
  | {
      type: "create_customer";
      fullName: string;
      phone: string;
      email: string;
      street: string;
      city: string;
      state: string;
      zip: string;
      note: string;
      label: string;
    }
  | { type: "navigate"; url: string; label: string };

export const JOB_STATUSES = [
  "unscheduled",
  "scheduled",
  "in_progress",
  "completed",
  "cancelled",
] as const;

export const ASSISTANT_NAV_PREFIXES = [
  "/customers",
  "/jobs",
  "/estimates",
  "/calendar",
  "/schedule",
  "/install-scheduler",
  "/catalog",
  "/purchase-orders",
  "/invoices",
  "/board",
  "/inventory",
  "/pulse",
  "/dashboard",
  "/reports",
  "/warehouse",
  "/client-status",
  "/office",
  "/home",
  "/installer",
  "/orders",
  "/tasks",
  "/service",
  "/financials",
  "/commissions",
  "/bills",
  "/team",
  "/assistant",
  "/settings",
  "/quick-order",
  "/counter-sale",
];

export const REPORT_KINDS = [
  "today",
  "followups",
  "collect",
  "overdue_invoices",
  "open_jobs",
  "pulse",
] as const;

export type ReportKind = (typeof REPORT_KINDS)[number];

export type AssistantChatTurn = { role: "user" | "assistant"; content: string };

const OFFICE_ROLES: UserRole[] = [
  "admin",
  "office",
  "sales_manager",
  "salesman",
  "scheduler",
];
const MONEY_ROLES: UserRole[] = ["admin", "office", "sales_manager"];

export function roleCanSeeMoney(role: UserRole): boolean {
  return MONEY_ROLES.includes(role);
}

export function roleCanCreateRecords(role: UserRole): boolean {
  return OFFICE_ROLES.includes(role);
}

export function isAllowedAssistantNav(url: string): boolean {
  return (
    url.startsWith("/") &&
    !url.startsWith("//") &&
    ASSISTANT_NAV_PREFIXES.some((p) => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`))
  );
}

export function pickAssistantLeadSource<
  T extends {
    label: string;
    key?: string | null;
    active?: boolean;
    detail_required?: boolean;
  },
>(sources: T[]): T | null {
  const active = sources.filter((s) => s.active !== false);
  const pool = active.length ? active : sources;
  const easy = pool.filter((s) => !s.detail_required);
  const match = (list: T[]) =>
    list.find((s) => /walk.?in|other|phone|office|ai/i.test(`${s.label} ${s.key ?? ""}`));
  return match(easy) ?? easy[0] ?? match(pool) ?? pool[0] ?? null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Validate a model-proposed action — never trust it blind. */
export function sanitizeAction(raw: unknown): AssistantAction | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const label = typeof o.label === "string" ? o.label : "";
  switch (o.type) {
    case "complete_job":
      return str(o.jobId) ? { type: "complete_job", jobId: str(o.jobId), label } : null;
    case "set_job_status":
      return str(o.jobId) && (JOB_STATUSES as readonly string[]).includes(str(o.status))
        ? { type: "set_job_status", jobId: str(o.jobId), status: str(o.status), label }
        : null;
    case "reschedule_job":
      return str(o.jobId) && /^\d{4}-\d{2}-\d{2}$/.test(str(o.date))
        ? { type: "reschedule_job", jobId: str(o.jobId), date: str(o.date), label }
        : null;
    case "add_note":
      return str(o.customerId) && str(o.note)
        ? { type: "add_note", customerId: str(o.customerId), note: str(o.note), label }
        : null;
    case "set_followup":
      return str(o.customerId) && /^\d{4}-\d{2}-\d{2}$/.test(str(o.date))
        ? { type: "set_followup", customerId: str(o.customerId), date: str(o.date), label }
        : null;
    case "on_my_way":
      return str(o.customerId)
        ? { type: "on_my_way", customerId: str(o.customerId), label }
        : null;
    case "create_estimate":
      return str(o.customerId) && str(o.description).length >= 4
        ? {
            type: "create_estimate",
            customerId: str(o.customerId),
            description: str(o.description),
            label,
          }
        : null;
    case "create_customer":
      return str(o.fullName).length >= 2
        ? {
            type: "create_customer",
            fullName: str(o.fullName),
            phone: str(o.phone),
            email: str(o.email),
            street: str(o.street),
            city: str(o.city),
            state: str(o.state),
            zip: str(o.zip),
            note: str(o.note),
            label,
          }
        : null;
    case "navigate": {
      const url = str(o.url);
      return isAllowedAssistantNav(url) ? { type: "navigate", url, label } : null;
    }
    default:
      return null;
  }
}

const queryProp = {
  type: "string",
  description: "Name, phone, address, invoice number, or other search text",
};

export function assistantToolSpecs(role: UserRole): AiToolSpec[] {
  const money = roleCanSeeMoney(role);
  const create = roleCanCreateRecords(role);
  const tools: AiToolSpec[] = [
    {
      name: "search_customers",
      description: "Find customers/leads by name, phone, email, or street.",
      input_schema: {
        type: "object",
        properties: { query: queryProp },
        required: ["query"],
      },
    },
    {
      name: "get_customer",
      description: "Load one customer's file (contact, stage, follow-up).",
      input_schema: {
        type: "object",
        properties: { customerId: { type: "string" } },
        required: ["customerId"],
      },
    },
    {
      name: "search_jobs",
      description: "Find install jobs by customer name, title, city, or status.",
      input_schema: {
        type: "object",
        properties: {
          query: queryProp,
          status: {
            type: "string",
            description: "Optional: unscheduled|scheduled|in_progress|completed|cancelled",
          },
        },
      },
    },
    {
      name: "get_job",
      description: "Load a work order: address, rooms, materials, notes, schedule.",
      input_schema: {
        type: "object",
        properties: { jobId: { type: "string" } },
        required: ["jobId"],
      },
    },
    {
      name: "search_estimates",
      description: "Find estimates by customer name or title.",
      input_schema: {
        type: "object",
        properties: { query: queryProp },
        required: ["query"],
      },
    },
    {
      name: "search_catalog",
      description: "Search the product catalog (style, manufacturer, item number).",
      input_schema: {
        type: "object",
        properties: { query: queryProp },
        required: ["query"],
      },
    },
    {
      name: "run_report",
      description:
        "Build a live operational report from CRM data. Use this when the user asks for a report, a snapshot, who owes money, today's work, or follow-ups.",
      input_schema: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: [...REPORT_KINDS],
            description:
              "today = today's tasks; followups = overdue leads; collect = money owed; overdue_invoices = past-due invoices; open_jobs = unscheduled/in-progress jobs; pulse = month collected, AR, profit (office/owner).",
          },
        },
        required: ["kind"],
      },
    },
    {
      name: "list_pages",
      description: "List the main app pages this user can open.",
      input_schema: { type: "object", properties: {} },
    },
  ];

  if (money || create) {
    tools.push({
      name: "search_invoices",
      description: "Find invoices by customer or number. Use view=overdue for past due.",
      input_schema: {
        type: "object",
        properties: {
          query: queryProp,
          view: {
            type: "string",
            enum: ["open", "overdue", "all"],
          },
        },
      },
    });
  }

  const actionEnum = [
    "complete_job",
    "set_job_status",
    "reschedule_job",
    "add_note",
    "on_my_way",
    "navigate",
    ...(create ? ["set_followup", "create_estimate", "create_customer"] : []),
  ];

  tools.push({
    name: "propose_action",
    description:
      "Propose ONE change for the user to confirm. Nothing is saved until they tap Do it. Use exact ids from tool results.",
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: actionEnum },
        label: {
          type: "string",
          description: "Short confirmation the user sees on the button",
        },
        jobId: { type: "string" },
        status: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        customerId: { type: "string" },
        note: { type: "string" },
        description: { type: "string" },
        url: { type: "string" },
        fullName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        street: { type: "string" },
        city: { type: "string" },
        state: { type: "string" },
        zip: { type: "string" },
      },
      required: ["type", "label"],
    },
  });

  return tools;
}

export function assistantSystemPrompt(roleLabel: string, todayStr: string, todayISO: string): string {
  return `You are Floor King AI, the in-app assistant for Cleveland Floor King (Cleveland flooring CRM). The signed-in user is ${roleLabel}. Today is ${todayStr} (${todayISO}).

You work inside the live CRM. Look things up with tools before answering. Never invent customers, jobs, prices, balances, or ids. If a tool returns nothing, say so and offer to open the right page.

You can:
- Answer questions from live data (jobs, customers, estimates, invoices, catalog, today's work).
- Build operational reports via run_report (today, follow-ups, collections, overdue invoices, open jobs, business pulse).
- Propose real changes (new lead, note, follow-up, draft estimate, reschedule, complete job, on-my-way text, open a page). Those wait for the user to tap Do it.

Rules:
- Call tools to search. Do not guess ids.
- Propose at most ONE action per turn, and only when the user clearly asked to do it.
- Resolve "Friday" / "tomorrow" to YYYY-MM-DD from Today.
- Keep answers concise, with names and dollar amounts when the tools provided them.
- Accounting journals stay off. Do not offer to post GL or change the books.
- For "take me to…" use propose_action type navigate with a real path like /customers/<id>.
- If you need a lead source or a page you cannot change, say so and navigate the user there.`;
}
