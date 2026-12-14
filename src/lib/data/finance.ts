import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/paginate";
import { listInvoices, amountPaid, invoiceAmountDue, OPEN_AR_MIN } from "@/lib/data/invoices";
import { invoiceTotals } from "@/lib/invoice-calc";
import { listPurchaseOrders } from "@/lib/data/purchase-orders";
import { poTotal, isCommittedPoStatus } from "@/lib/po-calc";
import { listJobs } from "@/lib/data/jobs";
import { getProfileNames } from "@/lib/data/customers";
import { installerLaborActualByJob } from "@/lib/data/job-labor";
import { optionTotals, optionCostTotals, marginPct, discountAmount, lineTotal, customerBill } from "@/lib/estimate-calc";
import { allInProfit } from "@/lib/job-profit";
import { computeBillRecovery } from "@/lib/bill-recovery";
import { getOrgSettings } from "@/lib/data/org";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { freightMultiplier } from "@/lib/freight";
import { estimatedDirectCostFromScope } from "@/lib/job-costing";
import { loadOperationalJobLines } from "@/lib/data/job-operational-lines";
import { sumCommittedPoSpendExcludingBilled } from "@/lib/finance-cost";
import type { CalcLine } from "@/lib/estimate-calc";
import type { Expense, Invoice, InvoiceItem, LineType, Payment, PoItem } from "@/lib/types";

export interface PeriodSummary {
  collected: number;
  billed: number;
  expenses: number;
  poSpend: number;
  subLabor: number;
  salesTax: number; // tax portion of what was collected (owed to the state, not profit)
  revenue: number; // pre-tax income = collected − salesTax
  jobOverhead: number; // car allowance + commission taken out of this period's net
  net: number; // pre-tax collected − expenses − POs − crew pay − jobOverhead
}

/**
 * Car allowance and commission are internal costs. The salesperson's fuel
 * payout is their share of the fuel the customer already paid, so it is
 * recorded and not deducted again.
 */
export function periodJobCosts(args: {
  collectedPreTax: number;
  jobCount: number;
  commissionPct: number;
  carAllowance: number;
  fuelFee: number;
}): {
  commission: number;
  carAllowance: number;
  fuelPayout: number;
  deducted: number;
} {
  const collected = Math.max(0, Number(args.collectedPreTax) || 0);
  const jobs = Math.max(0, Math.floor(Number(args.jobCount) || 0));
  const commission = ((Number(args.commissionPct) || 0) / 100) * collected;
  const carAllowance = Math.max(0, Number(args.carAllowance) || 0) * jobs;
  const fuelPayout = Math.max(0, Number(args.fuelFee) || 0) * jobs;
  return {
    commission,
    carAllowance,
    fuelPayout,
    deducted: commission + carAllowance,
  };
}

/**
 * Cash that belongs in a period total.
 * Void payments are history. Migrated carry-over deposits were collected
 * in the old system. Customer archive/cancel does not remove a payment.
 */
export function paymentCountsAsCollected(payment: {
  migrated?: boolean | null;
  status?: string | null;
}): boolean {
  return !payment.migrated && (payment.status ?? "active") !== "void";
}

export function collectedFromPayments(
  payments: { amount: number; migrated?: boolean | null; status?: string | null }[],
): number {
  return payments
    .filter(paymentCountsAsCollected)
    .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
}

export async function getPeriodSummary(
  start: string,
  end: string,
): Promise<PeriodSummary> {
  const supabase = await createClient();
  // Ledger rows are the period. customers.cancelled_at is an operational
  // flag and does not remove invoices, payments, expenses, or labor.
  const invoices = await listInvoices();

  const pays = await fetchAll<{
    amount: number;
    invoice_id: string;
    migrated?: boolean | null;
    status?: string | null;
  }>((from, to) =>
    // select("*") (not a named column) so this degrades gracefully if the
    // `migrated` / `status` columns aren't there yet.
    supabase
      .from("payments")
      .select("*")
      .gte("paid_at", start)
      .lte("paid_at", end)
      .range(from, to),
  );
  const collectedPays = pays.filter(paymentCountsAsCollected);
  const collected = collectedFromPayments(collectedPays);

  const exps = await fetchAll<{ amount: number; job_id: string | null; bill_id?: string | null }>(
    (from, to) =>
      supabase
        .from("expenses")
        .select("amount, date, job_id, bill_id")
        .gte("date", start)
        .lte("date", end)
        .range(from, to),
  );
  const cashExpenses = exps
    .filter((e) => !e.bill_id)
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  const { data: periodAp } = await supabase
    .from("bills")
    .select("id, installer_labor_bill_id, ap_lifecycle, bill_date, job_id")
    .eq("ap_lifecycle", "open")
    .gte("bill_date", start)
    .lte("bill_date", end);
  const periodApIds = (periodAp ?? [])
    .filter((b) => !b.installer_labor_bill_id)
    .map((b) => b.id as string);
  let apSpend = 0;
  if (periodApIds.length) {
    const { data: apItems } = await supabase
      .from("bill_items")
      .select("quantity, unit_cost")
      .in("bill_id", periodApIds);
    apSpend = (apItems ?? []).reduce(
      (s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0),
      0,
    );
  }
  const expenses = cashExpenses + apSpend;

  // Canonical labor cost: approved installer bills marked paid in the period.
  // job_labor is legacy/display-only (F6-P3A) and must not feed financials.
  const lab = await fetchAll<{ total: number; job_id: string }>((from, to) =>
    supabase
      .from("installer_bills")
      .select("total, paid_at, job_id, status")
      .eq("status", "paid")
      .gte("paid_at", start)
      .lte("paid_at", end)
      .range(from, to),
  );
  const subLabor = lab.reduce((s, r) => s + (Number(r.total) || 0), 0);

  const billed = invoices
    .filter(
      (i) =>
        i.status !== "void" &&
        !i.migrated && // carry-over contracts were billed in the old system
        i.issue_date &&
        i.issue_date >= start &&
        i.issue_date <= end,
    )
    .reduce(
      (s, i) => s + invoiceTotals(i.items ?? [], i.tax_rate, 0).total,
      0,
    );

  const pos = await listPurchaseOrders();
  // Bare supplier prices — NOT freight-marked-up. The supplier bills freight as
  // a separate line on their invoice, which is entered as an EXPENSE and
  // subtracted from net in its own right.
  //
  // F0 canonical rule: when a vendor bill already exists for a PO (`bills.po_id`),
  // that economic cost is represented by bill-linked materials expenses — do NOT
  // also subtract the PO total (double-count). Unbilled committed POs still count.
  const { data: billedPoRows } = await supabase
    .from("bills")
    .select("po_id, ap_lifecycle")
    .not("po_id", "is", null);
  const billedPoIds = new Set(
    (billedPoRows ?? [])
      .filter((b) => ((b.ap_lifecycle as string | null) ?? "open") === "open")
      .map((b) => b.po_id as string | null)
      .filter((id): id is string => !!id),
  );
  const poSpend = sumCommittedPoSpendExcludingBilled(
    pos
      .filter((p) => {
        if (!isCommittedPoStatus(p.status)) return false;
        const d = p.created_at.slice(0, 10);
        return d >= start && d <= end;
      })
      .map((p) => ({ id: p.id, total: poTotal(p.items ?? []) })),
    billedPoIds,
  );

  // Car allowance and commission are internal costs and come out of net.
  // The fuel payout is the salesperson's share of fuel the customer paid.
  const biz = await getBusinessSettings();
  const invoiceJob = new Map(
    invoices.map((i) => [i.id, (i.job_id as string | null) ?? null] as const),
  );
  // Sales tax the customer paid us is NOT revenue or profit — we owe it to the
  // state. Split each collected payment into its pre-tax portion using its
  // invoice's tax rate, so net profit is computed on real (pre-tax) income.
  const invoiceTax = new Map(
    invoices.map((i) => [i.id, Number(i.tax_rate) || 0] as const),
  );
  let salesTax = 0;
  for (const p of collectedPays) {
    const tr = invoiceTax.get(p.invoice_id) ?? 0;
    if (tr > 0) salesTax += (Number(p.amount) || 0) * (tr / (100 + tr));
  }
  const collectedPreTax = collected - salesTax;

  const jobsCollected = new Set<string>();
  for (const p of collectedPays) {
    const jid = invoiceJob.get(p.invoice_id);
    if (jid) jobsCollected.add(jid);
  }
  const costs = periodJobCosts({
    collectedPreTax,
    jobCount: jobsCollected.size,
    commissionPct: Number(biz.job_commission_pct) || 0,
    carAllowance: Number(biz.job_car_allowance) || 0,
    fuelFee: Number(biz.job_fuel_fee) || 0,
  });

  return {
    collected,
    billed,
    expenses,
    poSpend,
    subLabor,
    salesTax,
    revenue: collectedPreTax,
    jobOverhead: costs.deducted,
    // Net on pre-tax income. Sales tax is owed to the state. Car allowance
    // and commission are costs. The fuel payout is not deducted again.
    net: collectedPreTax - expenses - poSpend - subLabor - costs.deducted,
  };
}

export interface ARBuckets {
  total: number;
  current: number;
  d30: number;
  d60: number;
  d90plus: number;
  count: number;
}

/** Open AR from invoice rows. Status "paid" is not a balance. Archive is not a write-off. */
export function summarizeOutstandingAr(
  invoices: Parameters<typeof invoiceAmountDue>[0][],
  today = Date.now(),
): ARBuckets {
  const b: ARBuckets = {
    total: 0,
    current: 0,
    d30: 0,
    d60: 0,
    d90plus: 0,
    count: 0,
  };
  for (const inv of invoices) {
    const bal = invoiceAmountDue(inv);
    if (bal <= OPEN_AR_MIN) continue;
    b.total += bal;
    b.count += 1;
    const ref = inv.issue_date ? new Date(inv.issue_date).getTime() : today;
    const age = Math.floor((today - ref) / 86400000);
    if (age <= 30) b.current += bal;
    else if (age <= 60) b.d30 += bal;
    else if (age <= 90) b.d60 += bal;
    else b.d90plus += bal;
  }
  return b;
}

export async function getOutstandingAR(): Promise<ARBuckets> {
  return summarizeOutstandingAr(await listInvoices());
}

export interface JobProfit {
  jobId: string;
  title: string;
  customer: string | null;
  status: string;
  revenue: number;
  quotedRevenue: number;
  billed: number;
  collected: number;
  revenueIsActual: boolean; // true when revenue comes from invoices, not the quote
  materialCost: number;
  laborCost: number; // subcontractor payouts
  otherCost: number; // logged expenses tagged to the job
  // Per-job internal overheads, each tracked on its own (settings-driven).
  fuelCost: number; // salesperson's share of the fuel charge — a payout, not a cost
  carCost: number; // car allowance, an internal cost
  commissionCost: number; // commission, an internal cost
  cost: number; // material + labor + other expenses + car + commission
  profit: number;
  margin: number; // gross margin % of revenue
  completedAt: string | null; // when the job was marked complete (for by-job profit)
  // Estimated (quoted) side. Fuel is in quoted revenue. Car and commission are in estCost.
  estimateId: string | null;
  estCost: number; // freighted material + labor + car allowance + commission
  estProfit: number; // quotedRevenue − estCost
  estMargin: number;
  salesmanId: string | null; // who authored the estimate
  salesman: string | null;
}

type ProfitJob = Awaited<ReturnType<typeof listJobs>>[number];
type ProfitLine = {
  option_id: string;
  sqft: number | null;
  length_in: number | null;
  width_in: number | null;
  measure_unit: "sqft" | "sqyd";
  material_rate: number | null;
  labor_rate: number | null;
  installed_rate: number | null;
  flat_amount: number | null;
  line_type: LineType;
  material_cost: number | null;
  labor_cost: number | null;
  waste_pct: number | null;
  quantity: number | null;
};

function profitJob(row: ProfitJob): boolean {
  // Carry-over jobs are excluded from profit analytics — their costs live in
  // the old system, so any "profit" would be fiction. They still show on the
  // job board and their balances still show in AR. A cancelled JOB is excluded
  // by status. The customer's archive flag is not a profit filter.
  return !!row.option_id && !row.migrated && row.status !== "cancelled";
}

/** Company-wide jobs, or one customer's jobs. Same pickup exclusion and order. */
async function loadProfitJobs(customerId?: string): Promise<ProfitJob[]> {
  if (!customerId) return (await listJobs()).filter(profitJob);
  const supabase = await createClient();
  const { data } = await supabase
    .from("jobs")
    .select("*, customer:customers(full_name, phone)")
    .eq("customer_id", customerId)
    .or("delivery_type.is.null,delivery_type.neq.cash_carry")
    .order("created_at", { ascending: false });
  return ((data ?? []) as (ProfitJob & {
    customer?: { full_name: string | null; phone: string | null } | null;
  })[])
    .map((row) => ({
      ...row,
      customer_name: row.customer?.full_name ?? null,
      customer_phone: row.customer?.phone ?? null,
    }))
    .filter(profitJob);
}

async function loadProfitPurchases(
  supabase: Awaited<ReturnType<typeof createClient>>,
  customerId: string | undefined,
  estimateIds: string[],
) {
  if (!customerId) {
    const pos = await listPurchaseOrders();
    const { data: allBilledPos } = await supabase
      .from("bills")
      .select("po_id, ap_lifecycle")
      .not("po_id", "is", null);
    return { pos, bills: allBilledPos ?? [] };
  }
  if (!estimateIds.length) return { pos: [], bills: [] as { po_id: string | null; ap_lifecycle: string | null }[] };
  const { data } = await supabase
    .from("purchase_orders")
    .select("*")
    .in("estimate_id", estimateIds);
  const pos = ((data ?? []) as (Awaited<ReturnType<typeof listPurchaseOrders>>[number])[]).map((po) => ({
    ...po,
    customer_name: null,
    job_title: null,
    job_city: null,
    items: [] as PoItem[],
  }));
  const poIds = pos.map((po) => po.id);
  if (!poIds.length) return { pos, bills: [] as { po_id: string | null; ap_lifecycle: string | null }[] };
  const [items, billRes] = await Promise.all([
    fetchAll<PoItem>((from, to) =>
      supabase.from("po_items").select("*").in("po_id", poIds).order("position", { ascending: true }).range(from, to),
    ),
    supabase.from("bills").select("po_id, ap_lifecycle").in("po_id", poIds),
  ]);
  const byPo = new Map<string, PoItem[]>();
  for (const item of items) {
    const arr = byPo.get(item.po_id) ?? [];
    arr.push(item);
    byPo.set(item.po_id, arr);
  }
  for (const po of pos) po.items = byPo.get(po.id) ?? [];
  return { pos, bills: billRes.data ?? [] };
}

async function loadProfitInvoices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  customerId: string | undefined,
  jobIds: string[],
): Promise<Invoice[]> {
  if (!customerId) return listInvoices();
  if (!jobIds.length) return [];
  const { data } = await supabase.from("invoices").select("*").in("job_id", jobIds);
  const invoices = (data ?? []) as Invoice[];
  const ids = invoices.map((invoice) => invoice.id);
  if (!ids.length) return invoices;
  const [items, pays] = await Promise.all([
    fetchAll<InvoiceItem>((from, to) =>
      supabase.from("invoice_items").select("*").in("invoice_id", ids).order("position", { ascending: true }).range(from, to),
    ),
    fetchAll<Payment>((from, to) =>
      supabase.from("payments").select("*").in("invoice_id", ids).range(from, to),
    ),
  ]);
  const itemsBy = new Map<string, InvoiceItem[]>();
  for (const item of items) {
    const arr = itemsBy.get(item.invoice_id) ?? [];
    arr.push(item);
    itemsBy.set(item.invoice_id, arr);
  }
  const paysBy = new Map<string, Payment[]>();
  for (const pay of pays) {
    const arr = paysBy.get(pay.invoice_id) ?? [];
    arr.push(pay);
    paysBy.set(pay.invoice_id, arr);
  }
  for (const invoice of invoices) {
    invoice.items = itemsBy.get(invoice.id) ?? [];
    invoice.payments = paysBy.get(invoice.id) ?? [];
  }
  return invoices;
}

export async function getJobProfitability(scope?: { customerId?: string }): Promise<JobProfit[]> {
  const supabase = await createClient();
  const [org, biz] = await Promise.all([getOrgSettings(), getBusinessSettings()]);
  const freightMult = freightMultiplier(org.freight_markup_pct);
  const jobFuelCharge = Number(biz.job_fuel_charge) || 0;
  const jobFuel = Number(biz.job_fuel_fee) || 0;
  const jobCar = Number(biz.job_car_allowance) || 0;
  const jobCommPct = Number(biz.job_commission_pct) || 0;
  const jobs = await loadProfitJobs(scope?.customerId);
  if (!jobs.length) return [];

  const optionIds = [...new Set(jobs.map((j) => j.option_id))] as string[];
  const estimateIds = [
    ...new Set(
      jobs.map((j) => (j as { estimate_id?: string | null }).estimate_id).filter(Boolean),
    ),
  ] as string[];
  const jobIds = jobs.map((j) => j.id);
  const [lines, estRows, purchaseContext, expData, laborByJob, pullData, invoices] = await Promise.all([
    fetchAll<ProfitLine>((from, to) =>
      supabase
        .from("estimate_line_items")
        .select(
          "option_id, sqft, length_in, width_in, measure_unit, material_rate, labor_rate, installed_rate, flat_amount, line_type, material_cost, labor_cost, waste_pct, quantity",
        )
        .in("option_id", optionIds)
        .range(from, to),
    ),
    estimateIds.length
      ? supabase
          .from("estimates")
          .select(
            "id, created_by, discount_kind, discount_value, commission_override_pct, commission_override_amount",
          )
          .in("id", estimateIds)
          .then((res) => res.data ?? [])
      : Promise.resolve([]),
    loadProfitPurchases(supabase, scope?.customerId, estimateIds),
    fetchAll<{ job_id: string | null; amount: number }>((from, to) =>
      supabase.from("expenses").select("job_id, amount").in("job_id", jobIds).range(from, to),
    ),
    installerLaborActualByJob(jobIds),
    fetchAll<{ job_id: string | null; qty: number; unit_cost: number | null }>((from, to) =>
      supabase
        .from("stock_movements")
        .select("job_id, qty, unit_cost")
        .eq("kind", "pull")
        .in("job_id", jobIds)
        .range(from, to),
    ),
    loadProfitInvoices(supabase, scope?.customerId, jobIds),
  ]);
  const subtotalByOption = new Map<string, number>();
  const estCostByOption = new Map<string, number>();
  const grouped = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = grouped.get(l.option_id) ?? [];
    arr.push(l);
    grouped.set(l.option_id, arr);
  }
  for (const [oid, ls] of grouped) {
    subtotalByOption.set(oid, optionTotals(ls, 0).subtotal);
    // Freight lands on material only, never labor.
    const ct = optionCostTotals(ls);
    estCostByOption.set(oid, ct.material * freightMult + ct.labor);
  }

  // Who quoted each job — the estimate's author (the "salesman" on the hook).
  const authorByEstimate = new Map<string, string | null>();
  // The estimate's discount — the customer approved the DISCOUNTED price, so
  // quoted revenue / estimated profit must reflect it (not the pre-discount sub).
  const discountByEstimate = new Map<string, { kind: string | null; value: number | null }>();
  const commissionByEstimate = new Map<
    string,
    { overridePct: number | null; overrideAmount: number | null }
  >();
  for (const e of estRows) {
    authorByEstimate.set(e.id as string, (e.created_by as string | null) ?? null);
    discountByEstimate.set(e.id as string, {
      kind: (e.discount_kind as string | null) ?? null,
      value: (e.discount_value as number | null) ?? null,
    });
    commissionByEstimate.set(e.id as string, {
      overridePct:
        (e as { commission_override_pct?: number | null }).commission_override_pct ??
        null,
      overrideAmount:
        (e as { commission_override_amount?: number | null }).commission_override_amount ??
        null,
    });
  }
  const salesNames = await getProfileNames(
    [...authorByEstimate.values()].filter(Boolean) as string[],
  );

  const pos = purchaseContext.pos;
  const billedPoIdsGlobal = new Set(
    purchaseContext.bills
      .filter((b) => ((b.ap_lifecycle as string | null) ?? "open") === "open")
      .map((b) => b.po_id as string | null)
      .filter((id): id is string => !!id),
  );
  const poByEstimate = new Map<string, number>();
  for (const p of pos) {
    // Only count committed unbilled POs — billed POs are in job expenses.
    if (!isCommittedPoStatus(p.status)) continue;
    if (billedPoIdsGlobal.has(p.id)) continue;
    if (p.estimate_id) {
      poByEstimate.set(
        p.estimate_id,
        (poByEstimate.get(p.estimate_id) ?? 0) + poTotal(p.items ?? []),
      );
    }
  }
  // A PO is written against the ESTIMATE, not one job. If an estimate spawned
  // several jobs, its material cost must land on ONE of them (the first), or
  // every job gets charged the full PO and profit is understated N× over.
  const poJobForEstimate = new Map<string, string>();
  for (const j of jobs) {
    const eid = (j as { estimate_id?: string | null }).estimate_id ?? null;
    if (eid && !poJobForEstimate.has(eid)) poJobForEstimate.set(eid, j.id);
  }

  const expByJob = new Map<string, number>();
  for (const e of expData) {
    if (e.job_id) {
      expByJob.set(
        e.job_id as string,
        (expByJob.get(e.job_id as string) ?? 0) + (Number(e.amount) || 0),
      );
    }
  }

  // Material pulled from our own stock — cost it to the job (was $0 before).
  const stockCostByJob = new Map<string, number>();
  for (const m of pullData) {
    if (!m.job_id) continue;
    const cost = Math.abs(Number(m.qty) || 0) * (Number(m.unit_cost) || 0);
    stockCostByJob.set(
      m.job_id as string,
      (stockCostByJob.get(m.job_id as string) ?? 0) + cost,
    );
  }

  // Actual revenue from invoices (pre-tax billed + cash collected), per job.
  const billedByJob = new Map<string, number>();
  const collectedByJob = new Map<string, number>();
  for (const inv of invoices) {
    if (!inv.job_id || inv.status === "void") continue;
    const t = invoiceTotals(inv.items ?? [], 0, 0); // pre-tax subtotal = revenue
    billedByJob.set(inv.job_id, (billedByJob.get(inv.job_id) ?? 0) + t.subtotal);
    collectedByJob.set(
      inv.job_id,
      (collectedByJob.get(inv.job_id) ?? 0) + amountPaid(inv),
    );
  }

  return jobs.map((j) => {
    const rawQuoted = j.option_id ? (subtotalByOption.get(j.option_id) ?? 0) : 0;
    // The customer approved the DISCOUNTED price — quoted revenue must reflect
    // the estimate's discount, not the pre-discount line subtotal.
    const disc = j.estimate_id ? discountByEstimate.get(j.estimate_id) : null;
    const flooringQuoted = disc
      ? rawQuoted - discountAmount(rawQuoted, disc.kind, disc.value)
      : rawQuoted;
    const commOv = j.estimate_id
      ? commissionByEstimate.get(j.estimate_id)
      : undefined;
    const recovery = computeBillRecovery(flooringQuoted, {
      fuelCharge: jobFuelCharge,
      salespersonGas: jobFuel,
      carAllowance: jobCar,
      commissionPct: jobCommPct,
      commissionOverridePct: commOv?.overridePct,
      commissionOverrideAmount: commOv?.overrideAmount,
    });
    const quotedRevenue = recovery.customerRevenue;
    const billed = billedByJob.get(j.id) ?? 0;
    const collected = collectedByJob.get(j.id) ?? 0;
    const revenueIsActual = billed > 0;
    const revenue = revenueIsActual ? billed : quotedRevenue;

    // Only the estimate's designated first job carries its PO material cost.
    const ownsPO =
      !!j.estimate_id && poJobForEstimate.get(j.estimate_id) === j.id;

    /**
     * What a job COST, per component, preferring what a human recorded.
     *
     * The derived figures (committed POs, stock pulls, installer bills, logged
     * expenses) are the best guess until someone closes the job out. Once they
     * have typed the real number, that IS the cost — it's the whole point of
     * the close-out screen, and until now those columns were written and then
     * read by nothing, so closing a job out moved no number anywhere.
     *
     * Per component, not all-or-nothing: leaving material blank at close-out
     * shouldn't wipe the material cost the POs already prove. And null still
     * means "nobody said", never zero.
     *
     * Freight markup is applied ONLY to the derived figure — it's an estimating
     * assumption for landed cost. A typed actual is what was really paid.
     */
    // Bare supplier prices, NOT freight-marked-up — the real freight invoice is
    // entered as an expense and already counted in otherCost below.
    const derivedMaterial =
      (ownsPO ? (poByEstimate.get(j.estimate_id!) ?? 0) : 0) +
      (stockCostByJob.get(j.id) ?? 0);
    const materialCost =
      j.actual_material_cost != null
        ? Number(j.actual_material_cost)
        : derivedMaterial;
    const laborCost =
      j.actual_labor_cost != null
        ? Number(j.actual_labor_cost)
        : (laborByJob.get(j.id) ?? 0);
    const otherCost =
      j.actual_other_cost != null
        ? Number(j.actual_other_cost)
        : (expByJob.get(j.id) ?? 0);
    // Fuel is in the customer price. Car allowance and commission are costs.
    // Salesperson gas is a payout from the fuel charge, recorded and not a cost.
    // Posted invoices keep the rates they were issued with. On an older invoice
    // those rates already include car and commission, so this profit is lower
    // than the day it was billed.
    const fuelCost = recovery.salespersonGas;
    const carCost = recovery.carAllowance;
    const commissionCost = recovery.commission;
    const cost = materialCost + laborCost + otherCost + carCost + commissionCost;
    const profit = revenue - cost;
    const estDirect = j.option_id ? (estCostByOption.get(j.option_id) ?? 0) : 0;
    const estCost = estDirect + carCost + commissionCost;
    const estProfit = quotedRevenue - estCost;
    const salesmanId = j.estimate_id
      ? (authorByEstimate.get(j.estimate_id) ?? null)
      : null;
    return {
      jobId: j.id,
      title: j.title ?? "Job",
      customer: j.customer_name,
      status: j.status,
      revenue,
      quotedRevenue,
      billed,
      collected,
      revenueIsActual,
      materialCost,
      laborCost,
      otherCost,
      fuelCost,
      carCost,
      commissionCost,
      cost,
      profit,
      margin: marginPct(revenue, cost),
      estimateId: j.estimate_id ?? null,
      estCost,
      estProfit,
      estMargin: marginPct(quotedRevenue, estCost),
      salesmanId,
      salesman: salesmanId ? (salesNames[salesmanId] ?? null) : null,
      completedAt:
        (j as { completed_at?: string | null }).completed_at ?? null,
    };
  });
}

export interface SalesmanScore {
  salesmanId: string | null;
  salesman: string;
  jobs: number;
  quotedProfit: number;
  actualProfit: number;
  variance: number; // actual − quoted (negative = the quote cost us)
  beat: number; // jobs that came in at/above the quoted profit
  missed: number; // jobs that came in below
  avgActualMargin: number; // revenue-weighted
}
export interface CompletedJobScorecard {
  jobs: JobProfit[]; // completed jobs, with both estimated & actual
  bySalesman: SalesmanScore[];
  totals: Omit<SalesmanScore, "salesmanId" | "salesman">;
}

/**
 * Estimated-vs-actual tally across FINISHED jobs, attributed to the salesperson
 * who quoted each one — so you can see whose estimates beat or missed, and what
 * the misses cost. Optional date range filters by completion date.
 */
export async function getCompletedJobScorecard(
  start?: string,
  end?: string,
): Promise<CompletedJobScorecard> {
  const all = await getJobProfitability();
  const inRange = (iso: string | null) => {
    if (!start && !end) return true;
    if (!iso) return false;
    const d = iso.slice(0, 10);
    return (!start || d >= start) && (!end || d <= end);
  };
  const jobs = all
    .filter((j) => j.status === "completed" && inRange(j.completedAt))
    .sort((a, b) => a.profit - a.estProfit - (b.profit - b.estProfit)); // worst miss first

  const groups = new Map<string, JobProfit[]>();
  for (const j of jobs) {
    const key = j.salesmanId ?? "__none__";
    const arr = groups.get(key) ?? [];
    arr.push(j);
    groups.set(key, arr);
  }

  const score = (list: JobProfit[]): Omit<SalesmanScore, "salesmanId" | "salesman"> => {
    const quotedProfit = list.reduce((s, j) => s + j.estProfit, 0);
    const actualProfit = list.reduce((s, j) => s + j.profit, 0);
    const rev = list.reduce((s, j) => s + j.revenue, 0);
    const cost = list.reduce((s, j) => s + j.cost, 0);
    const beat = list.filter((j) => j.profit >= j.estProfit - 0.5).length;
    return {
      jobs: list.length,
      quotedProfit,
      actualProfit,
      variance: actualProfit - quotedProfit,
      beat,
      missed: list.length - beat,
      avgActualMargin: marginPct(rev, cost),
    };
  };

  const bySalesman: SalesmanScore[] = [...groups.entries()]
    .map(([key, list]) => ({
      salesmanId: key === "__none__" ? null : key,
      salesman: key === "__none__" ? "Unattributed" : (list[0].salesman ?? "Unknown"),
      ...score(list),
    }))
    .sort((a, b) => a.variance - b.variance); // biggest cost to us first

  return { jobs, bySalesman, totals: score(jobs) };
}

export interface JobCostAnalysis {
  estRevenue: number;
  estMaterial: number;
  estLabor: number;
  estCost: number;
  estProfit: number;
  estMargin: number;
  actualRevenue: number; // what we've actually billed (falls back to quoted)
  draftPoMaterial: number; // material in DRAFT POs, not yet counted as cost
  actualMaterial: number; // from committed purchase orders
  actualLabor: number; // from subcontractor payouts
  actualExpense: number; // from logged expenses
  actualCost: number;
  actualProfit: number;
  actualMargin: number;
  /** Car allowance and commission. Internal costs, not part of the customer price. */
  estOverhead: number;
  actualOverhead: number;
  costVariance: number; // actual − estimated (positive = over budget)
  marginDelta: number; // actual − estimated margin points
  hasEstimateCosts: boolean;
}

/** Estimated-vs-actual cost & margin for one job (post-completion analysis). */
export async function getJobCostAnalysis(
  jobId: string,
): Promise<JobCostAnalysis | null> {
  const supabase = await createClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("option_id, estimate_id, actual_labor_cost")
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return null;

  const org = await getOrgSettings();

  // Commercial revenue stays on the approved estimate (discount applies to sell).
  const { data: commercialLineData } = job.option_id
    ? await supabase
        .from("estimate_line_items")
        .select("*")
        .eq("option_id", job.option_id)
    : { data: [] };
  const commercialLines = (commercialLineData ?? []) as CalcLine[];

  // Operational estimated COST follows job_line_items once the job exists.
  const operationalLines = await loadOperationalJobLines(supabase, jobId, {
    optionId: (job.option_id as string | null) ?? null,
  });
  const costLines =
    operationalLines.length > 0
      ? (operationalLines as CalcLine[])
      : commercialLines;

  const rawSub = optionTotals(commercialLines, 0).subtotal;
  let estRevenue = rawSub;
  let jobCommissionOverridePct: number | null = null;
  let jobCommissionOverrideAmount: number | null = null;
  if (job.estimate_id) {
    const { data: est } = await supabase
      .from("estimates")
      .select(
        "discount_kind, discount_value, commission_override_pct, commission_override_amount",
      )
      .eq("id", job.estimate_id)
      .maybeSingle();
    if (est) {
      estRevenue =
        rawSub -
        discountAmount(
          rawSub,
          (est.discount_kind as string | null) ?? null,
          (est.discount_value as number | null) ?? null,
        );
      jobCommissionOverridePct =
        (est as { commission_override_pct?: number | null }).commission_override_pct ??
        null;
      jobCommissionOverrideAmount =
        (est as { commission_override_amount?: number | null })
          .commission_override_amount ?? null;
    }
  }
  const directCost = estimatedDirectCostFromScope(
    costLines as Parameters<typeof estimatedDirectCostFromScope>[0],
    org.freight_markup_pct,
  );
  const estMaterial = directCost.material;
  const estLabor = directCost.labor;
  const estCost = directCost.total;

  const pos = await listPurchaseOrders();
  const jobPos = pos.filter(
    (p) => p.estimate_id && p.estimate_id === job.estimate_id,
  );
  const { data: billedPoRows } =
    jobPos.length === 0
      ? { data: [] as { po_id: string | null }[] }
      : await supabase
          .from("bills")
          .select("po_id, ap_lifecycle")
          .in(
            "po_id",
            jobPos.map((p) => p.id),
          );
  const billedPoIds = new Set(
    (billedPoRows ?? [])
      .filter((b) => ((b as { ap_lifecycle?: string }).ap_lifecycle ?? "open") === "open")
      .map((b) => b.po_id as string | null)
      .filter((id): id is string => !!id),
  );
  // Unbilled committed POs only — open AP is actual cost, not a second PO actual.
  const poMaterial = jobPos
    .filter((p) => isCommittedPoStatus(p.status) && !billedPoIds.has(p.id))
    .reduce((s, p) => s + poTotal(p.items ?? []), 0);
  // Material sitting in DRAFT POs isn't counted yet — surfaced so the job page
  // can nudge "mark these Ordered to count them" instead of silently showing $0.
  const draftPoMaterial = jobPos
    .filter((p) => p.status === "draft")
    .reduce((s, p) => s + poTotal(p.items ?? []), 0);
  // Plus any material pulled from our own stock for this job.
  const { data: pullRows } = await supabase
    .from("stock_movements")
    .select("qty, unit_cost")
    .eq("kind", "pull")
    .eq("job_id", jobId);
  const stockMaterial = (pullRows ?? []).reduce(
    (s, m) => s + Math.abs(Number(m.qty) || 0) * (Number(m.unit_cost) || 0),
    0,
  );
  const { data: jobApBills } = await supabase
    .from("bills")
    .select("id, installer_labor_bill_id, ap_lifecycle, job_id, po_id")
    .eq("ap_lifecycle", "open");
  const apBillIds = (jobApBills ?? [])
    .filter((b) => {
      if (b.installer_labor_bill_id) return false;
      if (b.job_id === jobId) return true;
      return !!(b.po_id && billedPoIds.has(b.po_id as string));
    })
    .map((b) => b.id as string);
  let apMaterial = 0;
  if (apBillIds.length) {
    const { data: apItems } = await supabase
      .from("bill_items")
      .select("bill_id, quantity, unit_cost")
      .in("bill_id", apBillIds);
    apMaterial = (apItems ?? []).reduce(
      (s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0),
      0,
    );
  }
  const actualMaterial = poMaterial + stockMaterial + apMaterial;

  const { data: expData } = await supabase
    .from("expenses")
    .select("amount, bill_id")
    .eq("job_id", jobId);
  const actualExpense = (expData ?? [])
    .filter((e) => !(e as { bill_id?: string | null }).bill_id)
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  // Canonical actual labor: approved/paid installer_bills (F6-P3A).
  // Prefer bill-derived totals; fall back to jobs.actual_labor_cost cache only
  // when no bill rows exist. Never use job_labor for financial actuals.
  const laborByBill = await installerLaborActualByJob([jobId]);
  const billLabor = laborByBill.get(jobId) ?? 0;
  const { data: billRows } = await supabase
    .from("installer_bills")
    .select("id")
    .eq("job_id", jobId)
    .in("status", ["approved", "paid"])
    .limit(1);
  const actualLabor =
    (billRows?.length ?? 0) > 0
      ? billLabor
      : job?.actual_labor_cost != null
        ? Number(job.actual_labor_cost)
        : billLabor;

  // Actual revenue = what we've actually BILLED this job (pre-tax). Until an
  // invoice exists we fall back to the quoted price so margins stay meaningful.
  const { data: invRows } = await supabase
    .from("invoices")
    .select("tax_rate, status, items:invoice_items(quantity, rate)")
    .eq("job_id", jobId);
  const billed = (invRows ?? [])
    .filter((i) => i.status !== "void")
    .reduce(
      (s, i) =>
        s +
        invoiceTotals(
          (i.items ?? []) as { quantity: number; rate: number }[],
          0,
          0,
        ).subtotal,
      0,
    );
  const bizJ = await getBusinessSettings();
  const recovery = computeBillRecovery(estRevenue, {
    fuelCharge: bizJ.job_fuel_charge,
    salespersonGas: bizJ.job_fuel_fee,
    carAllowance: bizJ.job_car_allowance,
    commissionPct: bizJ.job_commission_pct,
    commissionOverridePct: jobCommissionOverridePct,
    commissionOverrideAmount: jobCommissionOverrideAmount,
  });
  const quotedRevenue = recovery.customerRevenue;
  const actualRevenue = billed > 0 ? billed : quotedRevenue;
  const internal = recovery.carAllowance + recovery.commission;
  const estOverhead = internal;
  const actualOverhead = internal;

  const estCostAllIn = estCost + internal;
  const actualDirect = actualMaterial + actualLabor + actualExpense;
  const actualCost = actualDirect + internal;
  const actualProfit = actualRevenue - actualCost;

  return {
    estRevenue: quotedRevenue,
    estMaterial,
    estLabor,
    estCost: estCostAllIn,
    estProfit: quotedRevenue - estCostAllIn,
    estMargin: marginPct(quotedRevenue, estCostAllIn),
    actualRevenue,
    draftPoMaterial,
    actualMaterial,
    actualLabor,
    actualExpense,
    actualCost,
    actualProfit,
    actualMargin: marginPct(actualRevenue, actualCost),
    estOverhead,
    actualOverhead,
    costVariance: actualDirect - estCost,
    marginDelta:
      marginPct(actualRevenue, actualCost) - marginPct(quotedRevenue, estCostAllIn),
    hasEstimateCosts: estCostAllIn > 0,
  };
}

export interface InvoiceProfit {
  revenue: number; // pre-tax, after discount — what this invoice bills
  fuelCharge: number; // fuel line included in revenue when the invoice has it
  materialCost: number; // our cost (freight-adjusted)
  laborCost: number;
  cost: number; // material + labor
  salesGas: number; // gas comp paid to the salesperson
  fleetUpkeep: number; // vehicle fleet upkeep
  commissionPct: number;
  commission: number; // internal cost, percent of the flooring sale
  totalCost: number; // material + labor + car allowance + commission
  profit: number;
  margin: number;
}

/**
 * The OWNER-only ESTIMATED profit on one invoice: invoice revenue (pre-tax)
 * versus estimate-basis material and labor. Fuel is in the revenue. Car
 * allowance and commission are internal costs and are subtracted here.
 *
 * This is NOT realized job profitability (no PO / bill / expense actuals).
 * Actuals live on job costing and financial reporting.
 */
export async function getInvoiceProfit(invoice: {
  estimate_id?: string | null;
  items?: { quantity: number | null; rate: number | null }[] | null;
}): Promise<InvoiceProfit> {
  const supabase = await createClient();
  // Revenue = pre-tax invoice subtotal (the discount rides as a negative line).
  const revenue = invoiceTotals(invoice.items ?? [], 0, 0).subtotal;

  // Our cost = the estimate's costed material + labor (matches the estimate's
  // own internal profit block). Material carries the freight markup once.
  let materialBare = 0;
  let labor = 0;
  let flooring = 0;
  let invoiceCommissionOverridePct: number | null = null;
  let invoiceCommissionOverrideAmount: number | null = null;
  let discountKind: string | null = null;
  let discountValue: number | null = null;
  if (invoice.estimate_id) {
    const { data: est } = await supabase
      .from("estimates")
      .select(
        "accepted_option_id, discount_kind, discount_value, commission_override_pct, commission_override_amount",
      )
      .eq("id", invoice.estimate_id)
      .maybeSingle();
    invoiceCommissionOverridePct =
      (est as { commission_override_pct?: number | null } | null)
        ?.commission_override_pct ?? null;
    invoiceCommissionOverrideAmount =
      (est as { commission_override_amount?: number | null } | null)
        ?.commission_override_amount ?? null;
    discountKind = (est?.discount_kind as string | null) ?? null;
    discountValue = (est?.discount_value as number | null) ?? null;
    let optionId = (est?.accepted_option_id as string | null) ?? null;
    if (!optionId) {
      const { data: opt } = await supabase
        .from("estimate_options")
        .select("id")
        .eq("estimate_id", invoice.estimate_id)
        .order("position", { ascending: true })
        .limit(1)
        .maybeSingle();
      optionId = (opt?.id as string) ?? null;
    }
    if (optionId) {
      const { data: lines } = await supabase
        .from("estimate_line_items")
        .select("*")
        .eq("option_id", optionId);
      const calcLines = (lines ?? []) as unknown as CalcLine[];
      const ct = optionCostTotals(calcLines);
      materialBare = ct.material;
      labor = ct.labor;
      flooring = calcLines.reduce((sum, line) => sum + lineTotal(line), 0);
    }
  }
  const org = await getOrgSettings();
  const biz = await getBusinessSettings();
  const flooringBase = Math.max(
    0,
    flooring - discountAmount(flooring, discountKind, discountValue),
  );
  const recovery = computeBillRecovery(flooringBase, {
    fuelCharge: biz.job_fuel_charge,
    salespersonGas: biz.job_fuel_fee,
    carAllowance: biz.job_car_allowance,
    commissionPct: biz.job_commission_pct,
    commissionOverridePct: invoiceCommissionOverridePct,
    commissionOverrideAmount: invoiceCommissionOverrideAmount,
  });
  const p = allInProfit({
    revenue,
    materialBare,
    labor,
    freightMarkupPct: org.freight_markup_pct,
    fuelCharge: recovery.fuelCharge,
    fuelFee: recovery.salespersonGas,
    carAllowance: recovery.carAllowance,
    commissionOverrideAmount: recovery.commission,
    commissionPct: recovery.commissionPct,
  });
  return {
    revenue: p.revenue,
    fuelCharge: recovery.fuelCharge,
    materialCost: p.material,
    laborCost: p.labor,
    cost: p.cost,
    salesGas: recovery.salespersonGas,
    fleetUpkeep: recovery.carAllowance,
    commissionPct: recovery.commissionPct,
    commission: recovery.commission,
    totalCost: p.cost,
    profit: p.profit,
    margin: p.margin,
  };
}

export async function listExpenses(): Promise<Expense[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("expenses")
    .select("*")
    .order("date", { ascending: false })
    .limit(200);
  return (data ?? []) as Expense[];
}

export interface PipelineForecast {
  workInHand: number; // sold work not yet invoiced (jobs in progress/scheduled)
  openQuoteValue: number; // total value of quotes sent, not yet won/lost
  winRate: number; // historical approved / (approved + declined)
  weightedPipeline: number; // openQuoteValue × winRate
  arSoon: number; // receivables likely to land soon (0–60 days)
  projected30: number; // best estimate of cash arriving in ~30 days
  trailingNet: number; // last 30 days net, as a sanity run-rate
}

/**
 * A forward look: cash already earned but uncollected, sold work still to be
 * invoiced, and open quotes weighted by how often you win. Deliberately simple
 * and explainable — every input is shown on the dashboard.
 */
export async function getPipelineForecast(): Promise<PipelineForecast> {
  const supabase = await createClient();

  // 1) Sold work not yet invoiced (jobs that aren't completed/cancelled).
  const jobs = await getJobProfitability();
  const workInHand = jobs
    .filter((j) =>
      ["unscheduled", "scheduled", "in_progress"].includes(j.status),
    )
    .reduce((s, j) => s + Math.max(0, j.quotedRevenue - j.billed), 0);

  // 2) Win rate from decided estimates.
  const { data: decided } = await supabase
    .from("estimates")
    .select("status")
    .in("status", ["approved", "declined"]);
  const won = (decided ?? []).filter((e) => e.status === "approved").length;
  const lost = (decided ?? []).filter((e) => e.status === "declined").length;
  const winRate = won + lost > 0 ? won / (won + lost) : 0.3; // sensible default

  // 3) Value of quotes still open (status = sent).
  const { data: sent } = await supabase
    .from("estimates")
    .select("id, accepted_option_id, discount_kind, discount_value, tax_rate")
    .eq("status", "sent");
  let openQuoteValue = 0;
  if (sent && sent.length) {
    const estIds = sent.map((e) => e.id as string);
    // Pick an option per estimate: the accepted one, else the first.
    const { data: opts } = await supabase
      .from("estimate_options")
      .select("id, estimate_id, position")
      .in("estimate_id", estIds)
      .order("position", { ascending: true });
    const optionByEstimate = new Map<string, string>();
    for (const e of sent) {
      const acc = e.accepted_option_id as string | null;
      if (acc) optionByEstimate.set(e.id as string, acc);
    }
    for (const o of opts ?? []) {
      const eid = o.estimate_id as string;
      if (!optionByEstimate.has(eid)) optionByEstimate.set(eid, o.id as string);
    }
    // Which estimate each chosen option belongs to (to apply its discount).
    const estByOption = new Map<string, string>();
    for (const [eid, oid] of optionByEstimate) estByOption.set(oid, eid);
    const discByEstimate = new Map<
      string,
      { kind: string | null; value: number | null }
    >();
    for (const e of sent)
      discByEstimate.set(e.id as string, {
        kind: (e.discount_kind as string | null) ?? null,
        value: (e.discount_value as number | null) ?? null,
      });
    const useOptionIds = [...optionByEstimate.values()];
    if (useOptionIds.length) {
      const { data: lineData } = await supabase
        .from("estimate_line_items")
        .select(
          "option_id, line_type, category, unit, description, sqft, length_in, width_in, measure_unit, material_rate, labor_rate, installed_rate, flat_amount, waste_pct, quantity",
        )
        .in("option_id", useOptionIds);
      const byOption = new Map<string, CalcLine[]>();
      for (const l of (lineData ?? []) as (CalcLine & { option_id: string })[]) {
        const arr = byOption.get(l.option_id) ?? [];
        arr.push(l);
        byOption.set(l.option_id, arr);
      }
      const fuelCharge = Number((await getBusinessSettings()).job_fuel_charge) || 0;
      const taxByEstimate = new Map(
        sent.map((e) => [e.id as string, (e.tax_rate as number | null) ?? 0]),
      );
      for (const oid of useOptionIds) {
        const eid = estByOption.get(oid);
        const d = eid ? discByEstimate.get(eid) : null;
        openQuoteValue += customerBill(byOption.get(oid) ?? [], {
          taxRatePct: eid ? taxByEstimate.get(eid) : 0,
          discountKind: d?.kind,
          discountValue: d?.value,
          fuelCharge,
        }).total;
      }
    }
  }

  const weightedPipeline = openQuoteValue * winRate;

  const ar = await getOutstandingAR();
  const arSoon = ar.current + ar.d30;

  // Trailing 30-day net as a run-rate sanity check.
  const today = new Date();
  const end = today.toISOString().slice(0, 10);
  const start = new Date(today.getTime() - 29 * 86400000)
    .toISOString()
    .slice(0, 10);
  const trailing = await getPeriodSummary(start, end);

  // ~30-day cash: most of near-term AR + a slice of work-in-hand + a slice of
  // weighted pipeline (only part of it closes & collects within the month).
  const projected30 =
    arSoon * 0.8 + workInHand * 0.5 + weightedPipeline * 0.25;

  return {
    workInHand,
    openQuoteValue,
    winRate,
    weightedPipeline,
    arSoon,
    projected30,
    trailingNet: trailing.net,
  };
}
