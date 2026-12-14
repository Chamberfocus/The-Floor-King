import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  StickyNote,
  Phone,
  MessageSquare,
  Mail,
  MapPin,
  CalendarClock,
  AlertTriangle,
  ArrowLeftRight,
  Info,
  Wrench,
  Check,
  Boxes,
  Receipt,
  Sparkles,
  ClipboardList,
  ChevronDown,
  Package,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { createEstimate } from "@/app/(app)/estimates/actions";
import { acceptLead, declineLead } from "@/app/(app)/customers/actions";
import { isSalesBookRole, seesEveryLead } from "@/lib/lead-acceptance";
import { StageBadge } from "@/components/stage-badge";
import {
  getCustomer,
  listActivities,
  getProfileNames,
  getPortalUser,
} from "@/lib/data/customers";
import { listEstimateScheduleFacts, listEstimatesForCustomer } from "@/lib/data/estimates";
import { listEstimateClientSignals } from "@/lib/data/estimate-delivery";
import { estimateViewLabel } from "@/lib/estimate-client-response";
import { customerSeesCustomerMoney } from "@/lib/customer-record-access";
import { listJobsForCustomer, listSchedulingJobsForCustomer, getJobSatisfaction } from "@/lib/data/jobs";
import { listOrdersForCustomer } from "@/lib/data/orders";
import { placeInStockOrdersOnCustomerInvoices } from "@/lib/data/order-invoice";
import { isCashCarryJob } from "@/lib/customer-list";
import { canStageCustomerOrder } from "@/lib/order-warehouse-gates";
import {
  createJobFromEstimate,
  submitJobToWarehouse,
} from "@/app/(app)/jobs/actions";
import { listInvoicesForCustomer, amountPaid, invoiceAmountDue, amountCredited } from "@/lib/data/invoices";
import { getCustomerCreditSummary, memoAvailable } from "@/lib/data/credits";
import { getCustomerDepositSummary } from "@/lib/data/customer-deposits";
import { recordRefund, voidCreditMemo, voidRefund } from "@/app/(app)/credits/actions";
import { PaymentIdempotencyField } from "@/app/(app)/invoices/payment-idempotency-field";
import { listCustomerMessages } from "@/lib/data/messages";
import { listCustomerDocuments } from "@/lib/data/documents";
import { DOCUMENTS_STORAGE_JWT_ROLES } from "@/lib/job-warehouse";
import { listCustomerCheckouts } from "@/lib/data/samples";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { getOrgSettings } from "@/lib/data/org";
import { ProcessCardButton } from "./process-card-button";
import { SamplesCard } from "./samples-card";
import { PropertyCard } from "./property-card";
import { CustomerOrdersCard } from "./customer-orders-card";
import { PaperworkIntake } from "./paperwork-intake";
import { listActiveSuppliers } from "@/lib/data/suppliers";
import { poTotal } from "@/lib/po-calc";
import { createBlankPO } from "@/app/(app)/purchase-orders/actions";
import { CashCarryCard } from "./cash-carry-card";
import { ServiceAddressesCard } from "./service-addresses-card";
import { listServiceAddresses } from "@/lib/data/service-addresses";
import { listCustomerAreas } from "@/lib/data/customer-areas";
import { CustomerAreasCard } from "./areas-card";
import { canTakeoffDrawing } from "@/lib/drawing-takeoff";
import {
  listPurchaseOrdersForCustomer,
  listAttributedPoItemsForCustomer,
  getCustomerStockPulls,
} from "@/lib/data/purchase-orders";
import { getSchedulingSettings } from "@/lib/data/scheduling";
import { InstallSchedule } from "./install-schedule";
import { buildInstallScheduleProps } from "@/lib/data/install-schedule";
import { resolveCustomerInstallScheduleTarget } from "@/lib/install-schedule-target";
import { CustomerDocuments } from "./customer-documents";
import {
  listWorkflowStages,
  listHandoffMembers,
} from "@/lib/data/workflow";
import { listQualifyingQuestions } from "@/lib/data/qualifying";
import { createInvoice } from "@/app/(app)/invoices/actions";
import { OperationIdempotencyField } from "@/app/(app)/invoices/payment-idempotency-field";
import { defaultInvoiceJobId } from "@/lib/invoice-job-link";
import { customerBill, lineTotal } from "@/lib/estimate-calc";
import { buildJobScope } from "@/lib/job-scope";
import {
  EstimateRow,
  WorkOrderRow,
  InvoiceRow,
  type EstimateRowData,
  type WorkOrderRowData,
  type InvoiceRowData,
} from "./customer-record-rows";
import { invoiceTotals } from "@/lib/invoice-calc";
import {
  type ActivityType,
  type EstimateLineItem,
  LEAD_SOURCE_LABELS,
  SALES_ROLES,
  INSTALL_ROLES,
  DUTY_ROLES,
  DUTY_LABELS,
  inferStageDuty,
  formatServiceAddress,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatWallTime,
  parseArrivalWindows,
} from "@/lib/format";
import { AddActivityForm } from "./add-activity-form";
import { CustomerInfoCard } from "./customer-info-card";
import { CustomerChat } from "./customer-chat";
import { OnTheWayButton } from "./on-the-way-button";
import { JobRollUp } from "./job-roll-up";
import { MarkContacted } from "./mark-contacted";
import { buildChecklistSlots } from "@/components/checklist-slots";
import { CONTACT_ACTIVITY_TYPES, getCustomerChecklists } from "@/lib/data/job-checklists";
import { getCustomerEstimateAppointment } from "@/lib/data/scheduling";
import { SubmitButton } from "@/components/ui/submit-button";
import { setEstimateStatus } from "@/app/(app)/estimates/actions";
import { CancelCustomer } from "./cancel-customer";
import { listCancelReasons } from "@/lib/data/cancel-reasons";
import { AiFollowup } from "./ai-followup";
import { CustomerNextActionCard } from "./customer-next-action";
import { listOpenOfficeTasksForCustomer } from "@/lib/data/ops-glue";
import {
  CustomerTabs,
  TabGrid,
  TabColumn,
  TabSection,
  TabCollapse,
} from "./customer-tabs";
import { CustomerSettingsMenu } from "./customer-settings-menu";
import { VisibleCustomerDelete } from "./visible-customer-delete";
import { listLeadSources } from "@/lib/data/lead-sources";
import { NewEstimate } from "@/components/new-estimate";
import { QualifyDialog } from "./qualify-dialog";
import { QuickActions } from "./quick-actions";
import { ScheduleVisitDialog } from "./schedule-visit-dialog";
import { CustomerSwitcher } from "./customer-switcher";
import { DocumentShortcuts, type DocJob } from "./document-shortcuts";
import { getCustomerJobCosting, type CustomerCosting } from "@/lib/data/job-costing";
import { getJobProfitability } from "@/lib/data/finance";
import { JobCostingTab, type JobProfitLite } from "./job-costing-tab";
import { HistoryTab } from "./history-tab";
import { getCustomerHistory, type CustomerHistory } from "@/lib/data/customer-history";
import { getUserPreferences } from "@/lib/data/preferences";
import { pickCloseoutJob,
  spinePosition,
} from "@/lib/job-flow";
import { STEP_OVERRIDE_ROLES } from "@/lib/job-checklist";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { RecordActionCenter } from "@/components/record-action-center";
import { MaterialNoticeCard } from "@/components/material-notice-card";
import { materialSignalsForCustomer } from "@/lib/data/material-notices";
import { canDecideMaterialNotice } from "@/lib/material-notice";
import { loadCustomerRecordFacts } from "@/lib/data/record-facts";
import { serviceReportedAge, serviceStatusLabel } from "@/lib/service-callback";
import {
  buildCustomerActionCenter,
  depositOnFileFromSummary,
} from "@/lib/record-action-center";
import { assessMaterialsReadyForSchedule } from "@/lib/materials-ready";
import { employeeScheduleError } from "@/lib/scheduling-conflicts";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const customer = await getCustomer(id);
  return { title: customer?.full_name ?? "Customer" };
}

const ACTIVITY_ICON: Record<ActivityType, LucideIcon> = {
  note: StickyNote,
  call: Phone,
  text: MessageSquare,
  email: Mail,
  stage_change: ArrowLeftRight,
  system: Info,
};

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    new?: string;
    schedule?: string;
    schedule_error?: string;
    schedule_notice?: string;
    credit_error?: string;
    credit_ok?: string;
    invoice_error?: string;
    stage_error?: string;
    customer_error?: string;
    estimate_error?: string;
    lead_error?: string;
    notify?: string;
    notify_detail?: string;
  }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const justAdded = sp.new === "1";
  const scheduleError = sp.schedule_error?.trim() || null;
  const scheduleNotice = sp.schedule_notice?.trim() || null;
  const creditError = sp.credit_error?.trim() || null;
  const creditOk = sp.credit_ok?.trim() || null;
  const invoiceError = sp.invoice_error?.trim() || null;
  const stageError = sp.stage_error?.trim() || null;
  const customerError = sp.customer_error?.trim() || null;
  const estimateError = sp.estimate_error?.trim() || null;
  const leadError = sp.lead_error?.trim() || null;
  const notify = sp.notify?.trim() || null;
  const notifyDetail = sp.notify_detail?.trim() || null;
  // The checklist links straight AT the scheduler ("?schedule=estimate"), so
  // step two opens the booking dialog instead of dropping you on the page that
  // happens to contain it.
  const openScheduler =
    sp.schedule === "estimate" || sp.schedule === "install" ? sp.schedule : null;
  const [profile, prefs, customer] = await Promise.all([
    requireProfile(),
    getUserPreferences(),
    getCustomer(id),
  ]);
  if (!customer) notFound();
  const canDelete = profile.role === "admin";
  const seesMoney = customerSeesCustomerMoney(profile.role);
  const canCustomerFiles = (
    DOCUMENTS_STORAGE_JWT_ROLES as readonly string[]
  ).includes(profile.role);
  const canWriteOrders = profile.role === "admin" || profile.role === "office";
  // In-stock orders on this customer become a draft invoice before the invoice
  // list is read. Everything else loads at the same time.
  const invoiceGate = canWriteOrders
    ? createClient().then((db) =>
        placeInStockOrdersOnCustomerInvoices(db, profile.id, id).catch(() => undefined),
      )
    : Promise.resolve();
  const emptyCosting: CustomerCosting = {
    rows: [],
    summary: {
      costedJobs: 0,
      totalJobs: 0,
      totalEstimated: 0,
      totalActual: 0,
      totalVariance: 0,
      avgVariancePct: null,
    },
  };
  const noCredit: Awaited<ReturnType<typeof getCustomerCreditSummary>> = {
    available: 0,
    memos: [],
  };
  const noDeposit: Awaited<ReturnType<typeof getCustomerDepositSummary>> = {
    available: 0,
    applied: 0,
    voided: 0,
    deposits: [],
  };
  const emptyHistory: CustomerHistory = {
    events: [],
    properties: [],
    totals: {
      quoted: 0,
      won: 0,
      billed: 0,
      paid: 0,
      outstanding: 0,
      winRate: null,
      firstSeen: null,
      lastSeen: null,
    },
  };
  const [
    leadSources,
    activities,
    estimates,
    jobs,
    invoices,
    pickupOrders,
    portalUser,
    messages,
    documents,
    customerAreas,
    sampleCheckouts,
    bizSettings,
    stockPulls,
    serviceAddresses,
    attributedPoLines,
    orgSettings,
    customerPOs,
    paperworkSuppliers,
    stages,
    openTasks,
    handoffMembers,
    costing,
    history,
    checklistRows,
    cancelReasons,
    qualifyingQuestions,
  ] = await Promise.all([
    listLeadSources({ activeOnly: true }),
    listActivities(id),
    seesMoney ? listEstimatesForCustomer(id) : listEstimateScheduleFacts(id),
    seesMoney ? listJobsForCustomer(id) : listSchedulingJobsForCustomer(id),
    invoiceGate.then(() => (seesMoney ? listInvoicesForCustomer(id) : [])),
    listOrdersForCustomer(id).catch(() => []),
    getPortalUser(id),
    listCustomerMessages(id),
    canCustomerFiles ? listCustomerDocuments(id) : [],
    listCustomerAreas(id),
    listCustomerCheckouts(id),
    getBusinessSettings(),
    getCustomerStockPulls(id),
    listServiceAddresses(id),
    listAttributedPoItemsForCustomer(id),
    getOrgSettings(),
    seesMoney ? listPurchaseOrdersForCustomer(id) : [],
    canWriteOrders ? listActiveSuppliers() : [],
    listWorkflowStages(),
    listOpenOfficeTasksForCustomer(id).catch(() => []),
    listHandoffMembers(),
    seesMoney ? getCustomerJobCosting(id) : emptyCosting,
    seesMoney ? getCustomerHistory(id) : emptyHistory,
    getCustomerChecklists(id),
    listCancelReasons({ activeOnly: true }),
    listQualifyingQuestions({ activeOnly: true }),
  ]);
  const materialSignals = await materialSignalsForCustomer(id);
  // Whether the lead source (+ its required sub-detail) is recorded — gates
  // estimate creation with an inline prompt rather than a redirect.
  const _src = leadSources.find((s) => s.id === customer.source_id);
  const sourceOk =
    !!customer.source_id &&
    (!_src?.detail_required ||
      (_src.detail_mode === "referrer"
        ? !!(customer.source_detail_text || customer.referred_by_customer_id)
        : !!(customer.source_detail_id || customer.source_detail_text)));
  const installJobs = jobs.filter((j) => !isCashCarryJob(j));
  const cashCarryJobs = jobs.filter((j) => isCashCarryJob(j));
  const cashCarryJobIds = new Set(cashCarryJobs.map((j) => j.id));
  const jobChecklists = checklistRows.filter(
    (j) => !j.jobId || !cashCarryJobIds.has(j.jobId),
  );
  // Canonical install target — strip, quick-action, and hidden job_id must agree.
  // Pass installJobs (not jobs) so a pickup/cash-carry row cannot steal the strip.
  const installJob = resolveCustomerInstallScheduleTarget(installJobs);
  const schedulableJob = installJob;
  const guidedActiveJob =
    installJobs.find((j) => j.status !== "completed" && j.status !== "cancelled") ??
    installJobs[0] ??
    null;
  const jobOptionIds = [...new Set(jobs.map((j) => j.option_id).filter(Boolean) as string[])];
  const [
    estimateSignals,
    names,
    estimateAppointment,
    schedulingSettings,
    creditSummary,
    depositSummary,
    recordFacts,
    profitRows,
    guidedSatisfaction,
    installScheduleProps,
    jobLineResult,
  ] = await Promise.all([
    listEstimateClientSignals(estimates.map((e) => e.id)),
    getProfileNames([
      ...activities.map((a) => a.user_id ?? ""),
      ...jobs.map((j) => j.assigned_to ?? ""),
      customer.assigned_to ?? "",
      customer.created_by ?? "",
      customer.workflow_owner_id ?? "",
      installJob?.assigned_to ?? "",
      schedulableJob?.assigned_to ?? "",
    ]),
    getCustomerEstimateAppointment(id),
    getSchedulingSettings(),
    seesMoney ? getCustomerCreditSummary(id).catch(() => noCredit) : noCredit,
    seesMoney ? getCustomerDepositSummary(id).catch(() => noDeposit) : null,
    loadCustomerRecordFacts(id, jobs.map((job) => job.id)).catch(() => ({
      materialJobs: new Set<string>(),
      callbacks: [] as {
        id: string;
        job_id: string | null;
        status: string;
        follow_up_at: string | null;
        reported_at: string | null;
      }[],
    })),
    profile.role === "admin" && costing.rows.length
      ? getJobProfitability({ customerId: id })
      : Promise.resolve([]),
    guidedActiveJob && canCustomerFiles
      ? getJobSatisfaction(guidedActiveJob.id)
      : Promise.resolve(null),
    schedulableJob ? buildInstallScheduleProps(schedulableJob.id, id) : Promise.resolve(null),
    seesMoney && jobOptionIds.length
      ? createClient().then((supabase) =>
          supabase
            .from("estimate_line_items")
            .select("*")
            .in("option_id", jobOptionIds)
            .order("position", { ascending: true }),
        )
      : Promise.resolve({ data: null }),
  ]);
  const arrivalWindows = parseArrivalWindows(schedulingSettings.arrival_windows);
  const currentStage =
    stages.find((s) => s.id === customer.workflow_stage_id) ?? null;
  // Owner-only real profit breakdown (revenue − material/labor/other + the
  // internal fuel/car/commission), keyed by job for the "cost vs profit" popup.
  // Uses the ONE source of truth (getJobProfitability) so it matches the
  // dashboard/scorecard exactly. Never computed for non-owners. Scoped to this
  // customer so opening the file does not load every job in the company.
  const jobProfit: Record<string, JobProfitLite> = {};
  if (profile.role === "admin" && costing.rows.length) {
    const ids = new Set(costing.rows.map((r) => r.jobId));
    for (const jp of profitRows) {
      if (!ids.has(jp.jobId)) continue;
      jobProfit[jp.jobId] = {
        revenue: jp.revenue,
        revenueIsActual: jp.revenueIsActual,
        billed: jp.billed,
        quotedRevenue: jp.quotedRevenue,
        materialCost: jp.materialCost,
        laborCost: jp.laborCost,
        otherCost: jp.otherCost,
        fuelCost: jp.fuelCost,
        carCost: jp.carCost,
        commissionCost: jp.commissionCost,
        cost: jp.cost,
        profit: jp.profit,
        margin: jp.margin,
      };
    }
  }

  // Money status for the command center (void invoices excluded; credits reduce due).
  const money = invoices.reduce(
    (acc, inv) => {
      if (inv.status === "void") return acc;
      const paid = amountPaid(inv);
      const t = invoiceTotals(inv.items ?? [], inv.tax_rate, paid);
      acc.invoiced += t.total;
      acc.paid += paid;
      acc.credited += amountCredited(inv);
      acc.balance += invoiceAmountDue(inv);
      return acc;
    },
    { invoiced: 0, paid: 0, credited: 0, balance: 0 },
  );
  const jobTitle = new Map(jobs.map((job) => [job.id, job.title]));
  const customerAction = buildCustomerActionCenter({
    now: new Date(),
    role: profile.role,
    customerId: id,
    archivedAt: customer.cancelled_at,
    stageName: currentStage?.name ?? null,
    stageAction: currentStage?.auto_action ?? null,
    nextAction: currentStage?.next_action ?? null,
    nextActionDue: customer.next_action_due,
    depositOnFile: seesMoney && depositSummary ? depositOnFileFromSummary(depositSummary) : null,
    estimates: estimates.map((estimate) => ({
      id: estimate.id,
      status: estimate.status,
      sentAt: estimate.sent_at,
      approvedAt: estimate.approved_at,
      approvalStale: estimate.approval_stale,
      discussionRequestedAt:
        estimateSignals.byId.get(estimate.id)?.discussion_requested_at ??
        estimate.discussion_requested_at ??
        null,
    })),
    jobs: jobs.map((job) => ({
      id: job.id,
      title: job.title,
      status: job.status,
      scheduledDate: job.scheduled_date,
      warehouseReadyAt: job.warehouse_ready_at,
      hasMaterialNeed: recordFacts.materialJobs.has(job.id),
      createdAt: job.created_at,
    })),
    openInvoices: seesMoney
      ? invoices
      .filter((inv) => inv.status !== "void" && inv.status !== "paid" && invoiceAmountDue(inv) > 0.5)
      .map((inv) => ({
        id: inv.id,
        number: inv.number,
        dueAt: inv.due_date,
        label: jobTitle.get(inv.job_id ?? "") ?? null,
      }))
      : [],
    callbacks: recordFacts.callbacks.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      jobTitle: row.job_id ? jobTitle.get(row.job_id) ?? null : null,
    })),
    tasks: openTasks.map((task) => ({
      title: task.title,
      dueAt: task.due_at,
      status: task.status,
      sourceKey: task.source_key,
    })),
    contacted: activities.some((activity) =>
      (CONTACT_ACTIVITY_TYPES as readonly string[]).includes(activity.type),
    ),
    visitBooked: !!estimateAppointment,
  });
  // "Stage 6 of 12" — where they are on the linear spine, so the badge means
  // something without knowing the stage list by heart.
  const spinePos = spinePosition(currentStage, stages);
  const ownerName = customer.workflow_owner_id
    ? (names[customer.workflow_owner_id] ?? null)
    : null;
  // For the at-a-glance details block.
  const salespersonName = customer.assigned_to
    ? (names[customer.assigned_to] ?? null)
    : null;
  const sourceLabel =
    leadSources.find((s) => s.id === customer.source_id)?.label ??
    (customer.source ? LEAD_SOURCE_LABELS[customer.source] : null);

  // When the stage auto-action is "schedule install", pop install suggestions
  // for the customer's latest job right here on the file.
  // Only salespeople are offered when picking the rep for an estimate — crew,
  // warehouse, schedulers etc. do other duties and shouldn't clutter the list.
  const repOptions = handoffMembers
    .filter((m) => (SALES_ROLES as string[]).includes(m.role))
    .map((m) => ({ id: m.id, name: m.name }));
  // Quick-actions role scoping: reassign-owner is limited to the duty inferred
  // from the current stage (estimate stages → sales, install → crew, …), and
  // the install picker only offers installers.
  const ownerDuty =
    inferStageDuty(currentStage) ?? currentStage?.owner_duty ?? null;
  const ownerRoles = ownerDuty ? DUTY_ROLES[ownerDuty] : null;
  const reassignOptions = (
    ownerRoles
      ? handoffMembers.filter(
          (m) =>
            (ownerRoles as string[]).includes(m.role) ||
            m.id === customer.workflow_owner_id,
        )
      : handoffMembers
  ).map((m) => ({ id: m.id, name: m.name, title: m.title }));
  const installOptions = handoffMembers
    .filter((m) => (INSTALL_ROLES as string[]).includes(m.role))
    .map((m) => ({ id: m.id, name: m.name }));
  const quickJob = schedulableJob
    ? {
        id: schedulableJob.id,
        date: schedulableJob.scheduled_date ?? null,
        endDate: schedulableJob.scheduled_end ?? null,
        window: schedulableJob.arrival_window ?? null,
        installerId: schedulableJob.assigned_to ?? null,
        installerName: schedulableJob.assigned_to
          ? (names[schedulableJob.assigned_to] ?? null)
          : null,
      }
    : null;
  // Which job the close-out action opens — the SAME rule the customer list
  // uses, so the two surfaces never point at different jobs.
  const closeoutTarget = pickCloseoutJob(
    installJobs.map((j) => ({
      id: j.id,
      status: j.status ?? null,
      scheduled_date: j.scheduled_date ?? null,
      closed_out_at: j.closed_out_at ?? null,
    })),
  );
  const canCloseOut = ["admin", "office", "sales_manager"].includes(
    profile.role,
  );
  /**
   * Each job's OWN stage name. The account badge is the pre-job position and is
   * simply wrong once there are two jobs — a finished kitchen and an unmeasured
   * basement are not at the same stage. Falls back to the account's stage for a
   * job that hasn't got one of its own yet.
   */
  const jobStageNames: Record<string, string> = {};
  for (const j of jobs) {
    const sid = j.workflow_stage_id ?? customer.workflow_stage_id ?? null;
    const nm = sid ? stages.find((st) => st.id === sid)?.name : null;
    if (nm) jobStageNames[j.id] = nm;
  }
  /** Step one is an ACCOUNT fact — has anyone actually spoken to these people —
   *  so it reads the same on every job's list. Once it's true the one-click
   *  "Mark contacted" comes off; the Activity tab is the way to add more. */
  const contactLogged = jobChecklists.some((j) =>
    j.steps.some((s) => s.key === "contact" && s.state === "done"),
  );

  /**
   * The one-click steps, on the list you're already reading.
   *
   * Send the quote, mark it approved, hand it to the warehouse, say the install
   * is done — each of those used to mean opening the estimate, the work order or
   * the warehouse board, pressing one button, and finding your own way back.
   * Same shared builder the work order uses, so a step can't offer one action
   * here and a different one there.
   */
  /**
   * Only when this account has ONE piece of work.
   *
   * The roll-up draws a checklist per job, but actionSlots is one set shared by
   * all of them — so on an account with two jobs a "Send it" button built from
   * "the account's newest estimate" would sit on the wrong job's row and act on
   * the wrong record. Rare, silent, and the worst kind of wrong.
   *
   * With one job there's no ambiguity, which covers almost every account. With
   * more, the buttons are left off and the steps keep their links — the work
   * order carries the exact per-job buttons anyway, because it knows which job
   * it is.
   */
  const singleWork = jobChecklists.length === 1;
  const liveJob = jobs.find((j) => j.status !== "cancelled") ?? null;
  const liveOrder = liveJob
    ? pickupOrders.find((o) => o.job_id === liveJob.id) ?? null
    : null;
  const maySendToWarehouse =
    !liveOrder ||
    canStageCustomerOrder({
      status: liveOrder.status,
      stockStatus: liveOrder.stock_status,
    });
  const liveEstimate =
    estimates.find((e) => e.status === "sent") ??
    estimates.find((e) => e.status === "draft") ??
    estimates.find((e) => e.status === "approved") ??
    null;
  const approvedEstimate = estimates.find((e) => e.status === "approved") ?? null;
  const checklistSlots: Record<string, React.ReactNode> = {
    ...(singleWork
      ? buildChecklistSlots({
          estimate: liveEstimate
            ? {
                id: liveEstimate.id,
                status: liveEstimate.status,
                optionIds: (liveEstimate.options ?? []).map((o) => o.id),
              }
            : null,
          job: liveJob
            ? {
                id: liveJob.id,
                status: liveJob.status ?? null,
                warehouseSubmittedAt: liveJob.warehouse_submitted_at ?? null,
              }
            : null,
          backTo: `/customers/${id}`,
          maySendToWarehouse,
        })
      : {}),
    ...(contactLogged ? {} : { contact: <MarkContacted customerId={id} /> }),
  };


  // Identity-band bits: address for the maps chip, owner initials, sub line.
  const addressText = [
    customer.street,
    [customer.city, customer.state].filter(Boolean).join(", "),
    customer.zip,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  const mapsUrl = addressText
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText)}`
    : null;
  const ownerInitials = ownerName
    ? ownerName
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : null;
  const subBits = [
    customer.city && customer.state
      ? `${customer.city}, ${customer.state}`
      : customer.city || customer.state || null,
    leadSources.find((s) => s.id === customer.source_id)?.label ??
      (customer.source ? LEAD_SOURCE_LABELS[customer.source] : null),
    `Added ${formatDate(customer.created_at)}`,
  ].filter(Boolean) as string[];
  // "Stuck" = past this stage's time limit (the next-action-due date).
  const overdue =
    !!customer.next_action_due &&
    new Date(customer.next_action_due).getTime() < Date.now();

  // --- In-context record rows: click any estimate / work order / invoice to
  //     expand it in place (never leave the customer). Data is already loaded. ---
  // Pull each work order's line items straight from its option (robust even if
  // the estimate isn't in this customer's list), so the inline installation
  // scope is never wrongly empty.
  const optionLines = new Map<string, EstimateLineItem[]>();
  for (const l of (jobLineResult.data ?? []) as EstimateLineItem[]) {
    const arr = optionLines.get(l.option_id) ?? [];
    arr.push(l);
    optionLines.set(l.option_id, arr);
  }

  /**
   * Which property each estimate is for.
   *
   * Shown as soon as the account has ANY named property, not only when it has
   * two. With one property and several estimates, "Unit 813" against one row
   * and "Account address" against the others is exactly the distinction you
   * need; a homeowner with no properties still sees nothing.
   */
  const addrLabel = new Map(
    serviceAddresses.map((a) => [
      a.id,
      a.label || formatServiceAddress(a) || "Property",
    ]),
  );
  const showSites = serviceAddresses.length > 0;
  const estimateRows: EstimateRowData[] = estimates.map((e) => {
    const opts = e.options ?? [];
    const opt =
      (e.accepted_option_id && opts.find((o) => o.id === e.accepted_option_id)) || opts[0];
    const lines = opt?.line_items ?? [];
    const signal = estimateSignals.byId.get(e.id);
    const discussionAt =
      signal?.discussion_requested_at ?? e.discussion_requested_at ?? null;
    const bill =
      seesMoney && opt
        ? customerBill(lines, {
            taxRatePct: e.tax_rate,
            discountKind: e.discount_kind,
            discountValue: e.discount_value,
            fuelCharge: bizSettings.job_fuel_charge,
          })
        : null;
    return {
      id: e.id,
      title: e.title || "Estimate",
      status: e.status,
      total: bill ? bill.total : null,
      optionName: opts.length > 1 ? (opt?.name ?? null) : null,
      openedLabel:
        e.sent_at && estimateSignals.viewsAvailable
          ? estimateViewLabel(signal?.view_count ?? 0)
          : null,
      wantsDiscussion: !!discussionAt && e.status !== "approved" && e.status !== "declined",
      discussionNote: signal?.discussion_note ?? e.discussion_note ?? null,
      siteLabel: showSites
        ? (addrLabel.get(
            (e as { service_address_id?: string | null }).service_address_id ?? "",
          ) ?? "Account address")
        : null,
      lines: [
        ...lines.map((l) => ({
          id: l.id,
          label:
            [
              l.room,
              l.description,
              (l.color ?? "").trim() ? `Color ${(l.color ?? "").trim()}` : null,
            ]
              .filter(Boolean)
              .join(" — ") || "Line item",
          amount: seesMoney ? lineTotal(l) : null,
        })),
        ...(bill && bill.fuel > 0
          ? [{ id: `${e.id}-fuel`, label: "Fuel charge", amount: bill.fuel }]
          : []),
      ],
    };
  });

  const workOrderRows: WorkOrderRowData[] = jobs.map((j) => ({
    id: j.id,
    title: j.title || "Job",
    status: j.status,
    scheduledDate: j.scheduled_date ?? null,
    crewName: j.assigned_to ? (names[j.assigned_to] ?? null) : null,
    showPrices: seesMoney && "show_prices" in j && !!j.show_prices,
    showInstallerBill: profile.role === "admin" || profile.role === "office",
    scope: buildJobScope(
      j.option_id ? (optionLines.get(j.option_id) ?? []) : [],
      j.notes ?? null,
    ),
  }));

  // One-click document shortcuts: each job resolves its four printable docs from
  // the REAL records — its work order & staging sheet (the job), its source
  // estimate (job.estimate_id, else the customer's latest), and the invoice tied
  // to it. No job yet → estimate/invoice fall back to the customer's latest.
  const docJobs: DocJob[] = jobs.map((j) => ({
    id: j.id,
    label: j.title || `Job · ${formatDate(j.scheduled_date ?? j.created_at)}`,
    estimateId: (j.estimate_id as string | null) ?? estimates[0]?.id ?? null,
    invoiceId: invoices.find((inv) => inv.job_id === j.id)?.id ?? null,
  }));
  const fallbackEstimateId = estimates[0]?.id ?? null;
  const fallbackInvoiceId = invoices[0]?.id ?? null;

  /**
   * Which job each record belongs to.
   *
   * The file listed estimates, jobs, invoices and POs as four flat piles for the
   * whole account, so a customer with three units gave you three of each with
   * nothing saying which went with which — you cross-referenced by hand. A job
   * is its own piece of work: its quote, its work order, its invoice, its
   * material. This groups them that way.
   *
   * Invoices and POs already carry a job_id. Estimates don't — the link runs the
   * other way, jobs.estimate_id — so it's inverted here.
   */
  const jobOfEstimate = new Map<string, string>();
  for (const j of jobs) if (j.estimate_id) jobOfEstimate.set(j.estimate_id, j.id);

  const invoiceRows: InvoiceRowData[] = invoices.map((inv) => {
    const t = invoiceTotals(inv.items ?? [], inv.tax_rate, amountPaid(inv));
    return {
      id: inv.id,
      number: inv.number || "Invoice",
      status: inv.status,
      balance: invoiceAmountDue(inv),
      total: t.total,
      paid: amountPaid(inv),
      lines: (inv.items ?? []).map((it) => ({
        id: it.id,
        label: it.description || "Item",
        amount: (Number(it.quantity) || 0) * (Number(it.rate) || 0),
      })),
    };
  });

  return (
    <div className="mx-auto max-w-5xl">
      {/* The checklist is the single source of "where this job
          is" on the dashboard — the job-status next-step popup lived here too and
          could show a second, conflicting progression, so it's removed. It still
          appears on the job & installer pages, which have no spine. */}
      <Link
        href="/customers"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to customers
      </Link>

      {scheduleNotice ? (
        <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
          {scheduleNotice}
        </div>
      ) : null}
      {scheduleError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {employeeScheduleError(scheduleError)}
        </div>
      ) : null}
      {invoiceError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {invoiceError}
        </div>
      ) : null}
      {creditError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {creditError}
        </div>
      ) : null}
      {stageError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {stageError}
        </div>
      ) : null}
      {customerError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {customerError}
        </div>
      ) : null}
      {estimateError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {estimateError}
        </div>
      ) : null}
      {leadError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {leadError}
        </div>
      ) : null}
      {customer.lead_acceptance === "pending" &&
      isSalesBookRole(profile.role) &&
      customer.assigned_to === profile.id ? (
        <div className="mb-4 space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="font-medium">
            This lead is yours. Accept it before you write the estimate.
          </p>
          <form action={acceptLead} className="space-y-2">
            <input type="hidden" name="customer_id" value={customer.id} />
            <textarea
              name="note"
              rows={2}
              placeholder="Add a note if you need one"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <button
              type="submit"
              className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
            >
              Accept lead
            </button>
          </form>
          <form action={declineLead} className="space-y-2 border-t border-amber-300/80 pt-3 dark:border-amber-900">
            <textarea
              name="note"
              rows={2}
              required
              placeholder="Why you can't take this lead"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <input type="hidden" name="customer_id" value={customer.id} />
            <button
              type="submit"
              className="rounded-md border border-destructive/40 px-3 py-2 text-sm font-semibold text-destructive"
            >
              Send it back
            </button>
          </form>
        </div>
      ) : null}
      {customer.lead_acceptance === "pending" &&
      seesEveryLead(profile.role) &&
      customer.assigned_to !== profile.id ? (
        <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
          Waiting on {salespersonName ?? "the salesperson"} to accept this lead.
        </div>
      ) : null}
      {customer.lead_acceptance === "declined" && seesEveryLead(profile.role) ? (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          This lead was sent back
          {customer.lead_acceptance_note ? `: ${customer.lead_acceptance_note}` : "."} Assign it
          to another salesperson.
        </div>
      ) : null}
      {notify === "success" ? (
        <div
          role="status"
          className="mb-4 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300"
        >
          Email sent to the customer.
        </div>
      ) : null}
      {notify === "failed" || notify === "not_attempted" ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        >
          {notify === "failed" ? "Email failed" : "Email was not sent"}
          {notifyDetail ? `: ${notifyDetail}` : "."}
        </div>
      ) : null}
      {creditOk ? (
        <div
          role="status"
          className="mb-4 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300"
        >
          {creditOk}
        </div>
      ) : null}

      {/* Identity band — the person first, then how to reach them and the
          actions that handle the file. What to do follows, once you know who. */}
      <section
        id="overview"
        className="relative mb-3 scroll-mt-24 overflow-visible rounded-lg border bg-card px-3 py-3 shadow-sm sm:px-4"
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-1 bg-primary"
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
                {customer.full_name}
              </h1>
              {/* The stage, stated loudly, on every tab. It used to be kept
                  deliberately quiet so it wouldn't compete with the guided
                  hero — but that hero is gone, and "what stage is this client
                  in" is the first thing you want to know on opening the file. */}
              {currentStage ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground shadow-sm">
                  {currentStage.name}
                  {spinePos.index >= 0 && spinePos.total ? (
                    <span className="font-medium opacity-75">
                      {spinePos.index + 1}/{spinePos.total}
                    </span>
                  ) : null}
                </span>
              ) : (
                <StageBadge stage={customer.stage} />
              )}
              {overdue ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <AlertTriangle className="size-3.5" aria-hidden />
                  Follow-up due
                  <span className="sr-only">Follow-up is overdue.</span>
                </span>
              ) : null}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
              {subBits.map((t, i) => (
                <span key={t} className="inline-flex items-center gap-2">
                  {i > 0 ? (
                    <span className="size-1 rounded-full bg-muted-foreground/40" />
                  ) : null}
                  {t}
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="text-right leading-tight">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Owner
              </div>
              <div className="text-sm font-semibold">
                {ownerName ?? "Unassigned"}
              </div>
            </div>
            <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
              {ownerInitials ?? "—"}
            </div>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-2">
            {customer.phone ? (
              <a
                href={`tel:${customer.phone}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border bg-background px-3 text-sm font-medium transition-colors hover:border-primary hover:text-primary"
              >
                <Phone className="size-4 text-muted-foreground" />
                {customer.phone}
              </a>
            ) : (
              <a
                href="#contact"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed bg-background px-3 text-sm font-medium text-amber-900 transition-colors hover:border-primary hover:text-primary dark:text-amber-100"
              >
                <Phone className="size-4 text-muted-foreground" />
                Add a phone
              </a>
            )}
            {customer.email ? (
              <a
                href={`mailto:${customer.email}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border bg-background px-3 text-sm font-medium transition-colors hover:border-primary hover:text-primary"
              >
                <Mail className="size-4 text-muted-foreground" />
                <span className="max-w-[16rem] truncate">{customer.email}</span>
              </a>
            ) : (
              <a
                href="#contact"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed bg-background px-3 text-sm font-medium text-amber-900 transition-colors hover:border-primary hover:text-primary dark:text-amber-100"
              >
                <Mail className="size-4 text-muted-foreground" />
                Add an email
              </a>
            )}
            {addressText && mapsUrl ? (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border bg-background px-3 text-sm font-medium transition-colors hover:border-primary hover:text-primary"
              >
                <MapPin className="size-4 shrink-0 text-muted-foreground" />
                <span className="max-w-full break-words">{addressText}</span>
              </a>
            ) : (
              <a
                href="#contact"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed bg-background px-3 text-sm font-medium text-amber-900 transition-colors hover:border-primary hover:text-primary dark:text-amber-100"
              >
                <MapPin className="size-4 text-muted-foreground" />
                Add an address
              </a>
            )}
            <a
              href="#contact"
              className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-primary hover:underline"
            >
              Edit contact
            </a>
          </div>
        {(() => {
          const openInstall = installJobs.filter(
            (j) => j.status !== "completed" && j.status !== "cancelled",
          ).length;
          const cc =
            cashCarryJobs.length +
            pickupOrders.filter(
              (o) =>
                o.status !== "cancelled" &&
                o.status !== "declined" &&
                !(o.job_id && cashCarryJobIds.has(o.job_id)),
            ).length +
            invoices.filter(
              (inv) =>
                !!inv.counter_sale &&
                inv.status !== "void" &&
                !(inv.job_id && cashCarryJobIds.has(inv.job_id)),
            ).length;
          const bits = [
            installJobs.length
              ? `${installJobs.length} job${installJobs.length === 1 ? "" : "s"}`
              : null,
            openInstall ? `${openInstall} open` : null,
            cc ? `${cc} cash & carry` : null,
          ].filter(Boolean);
          if (!bits.length) return null;
          return (
            <div className="mt-2 text-sm text-muted-foreground">
              {bits.join(" · ")}
            </div>
          );
        })()}

        <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-sm">
          <div>
            <dt className="inline text-muted-foreground">Estimate visit </dt>
            <dd className="m-0 inline font-semibold">
              {estimateAppointment
                ? `${formatDate(estimateAppointment.startsAt)} · ${formatWallTime(estimateAppointment.startsAt)}`
                : "Not booked"}
            </dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Install </dt>
            <dd className="m-0 inline font-semibold">
              {quickJob?.date
                ? `${formatDate(quickJob.date)}${
                    quickJob.endDate && quickJob.endDate !== quickJob.date
                      ? ` – ${formatDate(quickJob.endDate)}`
                      : ""
                  }${quickJob.installerName ? ` · ${quickJob.installerName}` : ""}`
                : "Not booked"}
            </dd>
          </div>
          {seesMoney ? (
            <div>
              <dt className="inline text-muted-foreground">Amount due </dt>
              <dd className="m-0 inline">
                <a
                  href="#invoices"
                  className={cn(
                    "font-semibold tabular-nums hover:underline",
                    money.balance > 0.005 && "text-destructive",
                  )}
                >
                  {formatMoney(money.balance)}
                </a>
              </dd>
            </div>
          ) : null}
        </dl>

        <details className="group mt-3 rounded-lg border bg-background">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Handle this customer
            <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-4 border-t px-3 py-3">
            {!customer.cancelled_at ? (
              <div className="flex flex-col gap-2 [&_a]:min-h-11 [&_a]:w-full [&_a]:justify-start [&_button]:min-h-11 [&_button]:w-full [&_button]:justify-start">
                {(SALES_ROLES as string[]).includes(profile.role) ? (
                  <ProcessCardButton
                    url={orgSettings.card_processing_url}
                    customerId={customer.id}
                    clientName={customer.full_name}
                    balance={money.balance}
                    isAdmin={profile.role === "admin"}
                  />
                ) : null}
                <NewEstimate
                  customerId={customer.id}
                  sourceOk={sourceOk}
                  sources={leadSources}
                  variant="outline"
                />
                <Link
                  href={`/jobs/new?customer=${customer.id}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                >
                  <Wrench className="size-3.5" /> New job
                </Link>
                {seesMoney && approvedEstimate ? (
                  <Link
                    href={`/estimates/${approvedEstimate.id}/invoice`}
                    data-tour="create-invoice"
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                  >
                    <Receipt className="size-3.5" /> Invoice from estimate
                  </Link>
                ) : null}
                {seesMoney && !approvedEstimate ? (
                  <form action={createInvoice} data-tour="create-invoice" className="flex flex-col gap-2">
                    <OperationIdempotencyField />
                    <input type="hidden" name="customer_id" value={customer.id} />
                    {(() => {
                      const activeIds = jobs
                        .filter((j) => j.status !== "cancelled")
                        .map((j) => j.id);
                      const linked = defaultInvoiceJobId(activeIds);
                      if (linked) {
                        return <input type="hidden" name="job_id" value={linked} />;
                      }
                      if (activeIds.length > 1) {
                        return (
                          <select
                            name="job_id"
                            required
                            className="h-11 rounded-md border border-input bg-transparent px-2 text-sm"
                            defaultValue=""
                          >
                            <option value="" disabled>
                              Link the invoice to which job?
                            </option>
                            {jobs
                              .filter((j) => j.status !== "cancelled")
                              .map((j) => (
                                <option key={j.id} value={j.id}>
                                  {j.title || j.id.slice(0, 8)}
                                </option>
                              ))}
                          </select>
                        );
                      }
                      return null;
                    })()}
                    <SubmitButton
                      size="sm"
                      variant="outline"
                      pendingText="Creating…"
                      confirm="Invoice created"
                      className="min-h-11 w-full justify-start"
                    >
                      <Receipt className="size-3.5" /> New invoice
                    </SubmitButton>
                  </form>
                ) : null}
                {canWriteOrders ? (
                  <form action={createBlankPO}>
                    <input type="hidden" name="customer_id" value={customer.id} />
                    <SubmitButton
                      size="sm"
                      variant="outline"
                      pendingText="Starting…"
                      confirm={null}
                      className="min-h-11 w-full justify-start"
                    >
                      <Boxes className="size-3.5" /> New PO
                    </SubmitButton>
                  </form>
                ) : null}
                <OnTheWayButton
                  customerId={customer.id}
                  customerName={customer.full_name}
                  customerEmail={customer.email}
                  customerPhone={customer.phone}
                />
                <QuickActions
                  customerId={customer.id}
                  customerName={customer.full_name}
                  customerEmail={customer.email}
                  customerPhone={customer.phone}
                  stages={stages.map((s) => ({ id: s.id, name: s.name, outcome: s.outcome ?? null }))}
                  currentStageId={currentStage?.id ?? null}
                  currentStageName={currentStage?.name ?? null}
                  currentOwnerId={customer.workflow_owner_id ?? null}
                  currentOwnerName={ownerName}
                  assignedRepId={customer.assigned_to ?? null}
                  ownerDutyLabel={ownerDuty ? DUTY_LABELS[ownerDuty] : null}
                  reassignOptions={reassignOptions}
                  repOptions={repOptions}
                  installOptions={installOptions}
                  estimate={
                    estimateAppointment
                      ? {
                          startsAt: estimateAppointment.startsAt,
                          rep: estimateAppointment.salespersonName ?? null,
                        }
                      : null
                  }
                  job={quickJob}
                  closeout={closeoutTarget}
                  canCloseOut={canCloseOut}
                  arrivalWindows={arrivalWindows}
                  actions={prefs.quickActions}
                  installScheduler={
                    installScheduleProps ? <InstallSchedule {...installScheduleProps} /> : null
                  }
                  openOnLoad={openScheduler === "install" ? "install" : null}
                  compact
                  plainLabels
                  showValues={false}
                  showSwitcher={false}
                />
                <Link
                  href="#messages"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                >
                  <MessageSquare className="size-3.5" /> Message
                </Link>
                <Link
                  href="#activity"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                >
                  <StickyNote className="size-3.5" /> Log a note
                </Link>
                <Link
                  href="#contact"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                >
                  <Package className="size-3.5" /> Check out samples
                </Link>
                {canWriteOrders ? (
                  <Link
                    href="#materials"
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                  >
                    <ClipboardList className="size-3.5" /> Enter paperwork
                  </Link>
                ) : null}
              </div>
            ) : null}
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                More actions
              </p>
              <div className="flex flex-col gap-2 [&_a]:min-h-11 [&_a]:w-full [&_a]:justify-start [&_button]:min-h-11 [&_button]:w-full [&_button]:justify-start">
                <CustomerSettingsMenu
                  customer={customer}
                  canDelete={canDelete}
                  portalUser={portalUser}
                  defaultEmail={customer.email ?? ""}
                  sources={leadSources}
                />
                <QualifyDialog
                  customerId={customer.id}
                  questions={qualifyingQuestions}
                  qualified={!!customer.qualified}
                  autoOpen={justAdded}
                />
                {!customer.cancelled_at ? (
                  <CustomerSwitcher currentId={customer.id} className="sm:w-full" />
                ) : null}
                {seesMoney &&
                (profile.role === "admin" ||
                  profile.role === "office" ||
                  profile.role === "sales_manager") ? (
                  <Link
                    href={`/reports/statements#${customer.id}`}
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
                  >
                    <Receipt className="size-3.5" /> Statement
                  </Link>
                ) : null}
                <CancelCustomer
                  customerId={customer.id}
                  name={customer.full_name}
                  cancelled={!!customer.cancelled_at}
                  reasons={cancelReasons}
                  hasOpenPO={customerPOs.some((po) => po.status === "ordered")}
                />
                {canDelete ? (
                  <VisibleCustomerDelete
                    customerId={customer.id}
                    customerName={customer.full_name}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </details>
      </section>

      {customer.cancelled_at ? (
        <div className="mb-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
          <p className="font-medium text-destructive">
            Cancelled{" "}
            <span className="font-normal text-muted-foreground">
              · {formatDate(customer.cancelled_at)}
              {customer.cancel_reason ? ` · ${customer.cancel_reason}` : ""}
            </span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            This customer is out of the active pipeline. Open Handle this customer,
            then More actions, and reopen them to pick back up where they left off.
          </p>
        </div>
      ) : null}

      <ScheduleVisitDialog
        open={openScheduler === "estimate"}
        customerId={customer.id}
        customerName={customer.full_name}
        customerEmail={customer.email}
        reps={repOptions}
        defaultRep={customer.assigned_to}
      />
      <RecordActionCenter model={customerAction} />
      {jobs
        .filter((job) => {
          const signal = materialSignals.get(job.id);
          return (
            job.status !== "cancelled" &&
            (!!job.warehouse_ready_at || !!signal?.notice || !!signal?.issue)
          );
        })
        .map((job) => {
          const signal = materialSignals.get(job.id);
          const jobOwnerId =
            "workflow_owner_id" in job && typeof job.workflow_owner_id === "string"
              ? job.workflow_owner_id
              : null;
          return (
            <div key={job.id} className="mb-3">
              <MaterialNoticeCard
                jobId={job.id}
                jobTitle={job.title}
                ready={!!job.warehouse_ready_at}
                decision={signal?.notice ?? null}
                issue={signal?.issue ?? null}
                issueDetail={signal?.issueDetail ?? null}
                canDecide={canDecideMaterialNotice(profile, {
                  salespersonId: customer.assigned_to,
                  accountOwnerId: customer.workflow_owner_id,
                  jobOwnerId,
                })}
              />
            </div>
          );
        })}
      {recordFacts.callbacks.length ? (
        <section className="mb-3 rounded-lg border bg-card p-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Service calls
          </h2>
          <ul className="mt-2 space-y-2 text-sm">
            {recordFacts.callbacks.map((row) => (
              <li key={row.id}>
                <Link href={`/service/${row.id}`} className="font-medium text-primary hover:underline">
                  {serviceStatusLabel(row.status)}
                  {row.job_id ? ` · ${jobTitle.get(row.job_id) || "Job"}` : ""}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {serviceReportedAge(row.reported_at) ?? "Reported date not recorded"}
                  {row.follow_up_at ? ` · ${formatDate(row.follow_up_at)}` : ""}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Hybrid tabs: Overview shows the whole file; each tab zooms into one part.
          Saved tab orders are treated as exhaustive (see resolvePreferences), so
          tabs added AFTER someone customised theirs would silently never appear.
          Costing and History are both newer than that setting — patch them in. */}
      <CustomerTabs
        tabs={["costing", "history"].reduce(
          (acc, k) => (acc.includes(k as never) ? acc : [...acc, k as never]),
          prefs.tabs,
        ).filter((tab) =>
          seesMoney || (tab !== "invoices" && tab !== "costing" && tab !== "history"),
        )}
        defaultTab={prefs.defaultTab}
        counts={{
          estimates: estimates.length,
          jobs: installJobs.length,
          invoices: invoices.length,
          materials: customerPOs.length + stockPulls.length,
          files: documents.length,
          messages: messages.length,
        }}
      >
        {/* Overview — the checklist, the documents, and the money rail. */}
        {!customer.cancelled_at ? (
          <TabSection tab="overview">
            <div className="mb-3 grid gap-3 lg:grid-cols-3">
              <div className="space-y-3 lg:col-span-2">
                {/* The checklist: the whole path, clickable at any point, with
                    the stage said out loud at the top. */}
                <div>
                  <JobRollUp
                    customerId={id}
                    jobs={jobChecklists}
                    materialByJob={Object.fromEntries(
                      jobs
                        .filter((job) => recordFacts.materialJobs.has(job.id))
                        .map((job) => [
                          job.id,
                          assessMaterialsReadyForSchedule({
                            warehouseReadyAt: job.warehouse_ready_at,
                            hasMaterialNeed: true,
                          }).ready
                            ? "ready"
                            : "waiting",
                        ]),
                    )}
                    stageName={currentStage?.name ?? null}
                    stagePosition={spinePos.index >= 0 ? spinePos.index + 1 : null}
                    stageTotal={spinePos.total || null}
                    ownerName={ownerName}
                    actionSlots={checklistSlots}
                    canOverride={STEP_OVERRIDE_ROLES.includes(profile.role)}
                    jobStageNames={jobStageNames}
                  />
                </div>
                {/* The old GuidedFlow panel lived here: one step at a time,
                    755 lines of bespoke UI, and no way to see where the job had
                    got to. The checklist above replaces it — every step, every
                    link, and the stage stated plainly. The tools it used to
                    host inline are all one click away: Stage / Assignee /
                    Estimate / Install sit in Quick actions, approving lives on
                    the estimate, collecting on the invoice. */}

                {/* One click to open/print the four key documents for this
                    customer's job (pick the job if there's more than one). */}
                <DocumentShortcuts
                  jobs={docJobs}
                  fallbackEstimateId={fallbackEstimateId}
                  fallbackInvoiceId={fallbackInvoiceId}
                />
              </div>

              {/* Right: details + money + due rail. (Record counts live on the
                  tabs, so the old "Records" snapshot panel was removed.) */}
              <aside className="space-y-3">
                {customer.next_action_due ? (
                <CustomerNextActionCard
                  customerId={customer.id}
                  nextActionDue={customer.next_action_due}
                  stuck={overdue}
                  tasks={openTasks}
                  canSnooze={(SALES_ROLES as string[]).includes(profile.role)}
                />
                ) : null}
                {/* Full customer details, at a glance — no Contact-tab hunting. */}
                <div className="rounded-lg border bg-card p-3 shadow-none">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Customer details
                  </p>
                  <div className="space-y-3 text-sm">
                    <div className="space-y-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-muted-foreground">Heard via</span>
                        <span className="text-right font-medium">{sourceLabel ?? "—"}</span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-muted-foreground">Added</span>
                        <span className="font-medium">{formatDate(customer.created_at)}</span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-muted-foreground">Salesperson</span>
                        <span className="text-right font-medium">
                          {salespersonName ?? "Unassigned"}
                        </span>
                      </div>
                    </div>
                    {serviceAddresses.length ? (
                      <div className="border-t pt-2.5">
                        <div className="text-xs text-muted-foreground">
                          Job site{serviceAddresses.length > 1 ? "s" : ""}
                        </div>
                        {serviceAddresses.map((a) => (
                          <div key={a.id} className="font-medium">
                            {a.label ? `${a.label}: ` : ""}
                            {formatServiceAddress(a)}
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {customer.notes ? (
                      <div className="border-t pt-2.5">
                        <div className="text-xs text-muted-foreground">Notes</div>
                        <div className="line-clamp-3 whitespace-pre-wrap">{customer.notes}</div>
                        <a href="#contact" className="text-xs font-medium text-primary hover:underline">Edit contact</a>
                      </div>
                    ) : null}
                  </div>
                </div>

                {seesMoney && depositSummary ? <div className="rounded-lg border bg-card p-3 shadow-none">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Money
                  </p>
                  {money.invoiced > 0 ||
                  money.balance > 0 ||
                  creditSummary.available > 0 ||
                  depositSummary.available > 0 ? (
                    <div className="space-y-2.5 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Invoiced</span>
                        <span className="font-semibold tabular-nums">
                          {formatMoney(money.invoiced)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Paid</span>
                        <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatMoney(money.paid)}
                        </span>
                      </div>
                      {money.credited > 0.005 ? (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Credits applied</span>
                          <span className="font-semibold tabular-nums">
                            {formatMoney(money.credited)}
                          </span>
                        </div>
                      ) : null}
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{
                            width: `${
                              money.invoiced > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      ((money.paid + money.credited) / money.invoiced) * 100,
                                    ),
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between border-t pt-2">
                        <span className="text-muted-foreground">Amount due</span>
                        <span
                          className={cn(
                            "font-bold tabular-nums",
                            money.balance > 0.005 && "text-destructive",
                          )}
                        >
                          {formatMoney(money.balance)}
                        </span>
                      </div>
                      <a href="#invoices" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
                        View invoices
                      </a>
                      {depositSummary.available > 0.005 ? (
                        <div className="flex items-center justify-between border-t pt-2.5">
                          <span className="text-muted-foreground">
                            Available deposit
                          </span>
                          <span className="font-semibold tabular-nums">
                            {formatMoney(depositSummary.available)}
                          </span>
                        </div>
                      ) : null}
                      {depositSummary.applied > 0.005 ? (
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">
                            Applied deposit
                          </span>
                          <span className="font-semibold tabular-nums">
                            {formatMoney(depositSummary.applied)}
                          </span>
                        </div>
                      ) : null}
                      {creditSummary.available > 0.005 ? (
                        <div className="flex items-center justify-between border-t pt-2.5">
                          <span className="text-muted-foreground">
                            Customer credit (refundable)
                          </span>
                          <span className="font-bold tabular-nums text-amber-700 dark:text-amber-400">
                            {formatMoney(creditSummary.available)}
                          </span>
                        </div>
                      ) : null}
                      {canDelete && creditSummary.memos.some((m) => m.status === "issued") ? (
                        <details className="space-y-3 border-t pt-3">
                          <summary className="cursor-pointer text-xs font-medium">Credits and refunds</summary>
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Credits &amp; refunds
                          </p>
                          {creditSummary.memos
                            .filter((m) => m.status === "issued")
                            .map((m) => {
                              const avail = memoAvailable(m);
                              return (
                                <div key={m.id} className="rounded-md border p-2 text-xs">
                                  <div className="flex justify-between gap-2 font-medium">
                                    <span>Credit {formatMoney(m.amount)}</span>
                                    <span className="text-muted-foreground">
                                      Available {formatMoney(avail)}
                                    </span>
                                  </div>
                                  {m.reason ? (
                                    <p className="mt-1 text-muted-foreground">{m.reason}</p>
                                  ) : null}
                                  {avail > 0.005 ? (
                                    <form
                                      action={recordRefund}
                                      className="mt-2 flex flex-wrap items-end gap-2"
                                    >
                                      <input type="hidden" name="credit_memo_id" value={m.id} />
                                      <input type="hidden" name="customer_id" value={id} />
                                      <PaymentIdempotencyField />
                                      <div>
                                        <label className="text-muted-foreground">Refund</label>
                                        <input
                                          name="amount"
                                          type="number"
                                          step="0.01"
                                          min="0.01"
                                          max={avail.toFixed(2)}
                                          defaultValue={avail.toFixed(2)}
                                          className="ml-1 h-8 w-24 rounded-md border px-2"
                                          required
                                        />
                                      </div>
                                      <input type="hidden" name="method" value="check" />
                                      <Button type="submit" size="sm" variant="outline">
                                        Record refund
                                      </Button>
                                    </form>
                                  ) : null}
                                  {Math.abs(avail - m.amount) < 0.005 ? (
                                    <form action={voidCreditMemo} className="mt-2">
                                      <input type="hidden" name="credit_memo_id" value={m.id} />
                                      <input type="hidden" name="customer_id" value={id} />
                                      <input
                                        type="hidden"
                                        name="void_reason"
                                        value="Voided by staff"
                                      />
                                      <Button type="submit" size="sm" variant="ghost">
                                        Void unused credit
                                      </Button>
                                    </form>
                                  ) : null}
                                  {(m.refunds ?? [])
                                    .filter((r) => (r.status ?? "active") !== "void")
                                    .map((r) => (
                                      <form
                                        key={r.id}
                                        action={voidRefund}
                                        className="mt-1 flex items-center justify-between gap-2"
                                      >
                                        <span>
                                          Refund {formatMoney(r.amount)}
                                          {r.refunded_at ? ` · ${r.refunded_at}` : ""}
                                        </span>
                                        <input type="hidden" name="refund_id" value={r.id} />
                                        <input type="hidden" name="customer_id" value={id} />
                                        <input
                                          type="hidden"
                                          name="void_reason"
                                          value="Voided by staff"
                                        />
                                        <Button type="submit" size="sm" variant="ghost">
                                          Void refund
                                        </Button>
                                      </form>
                                    ))}
                                </div>
                              );
                            })}
                        </details>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No invoices yet.
                    </p>
                  )}
                </div> : null}

                {estimateAppointment ? (
                  <p className="rounded-lg border bg-card px-3 py-2 text-sm">
                    <span className="text-muted-foreground">Estimate visit </span>
                    <span className="font-medium">
                      {formatDate(estimateAppointment.startsAt)} · {formatWallTime(estimateAppointment.startsAt)}
                    </span>
                  </p>
                ) : null}

              </aside>
            </div>
          </TabSection>
        ) : null}

        <TabGrid>
        {/* Left: contact & property (its own tab — Overview stays a summary) */}
        <TabColumn show={["contact"]} className="space-y-6">
          <TabSection tab="contact" overview={false}>
            {customer.qualified ? (
              <Card>
                <CardContent className="flex items-center justify-between gap-3 py-4">
                  <div>
                    <div className="text-sm font-medium">Qualification</div>
                    <div className="text-xs text-muted-foreground">
                      Qualified — view the answers on file
                    </div>
                  </div>
                  <Link
                    href={`/customers/${customer.id}/qualify`}
                    className={buttonVariants({ size: "sm", variant: "outline" })}
                  >
                    View
                  </Link>
                </CardContent>
              </Card>
            ) : null}
          </TabSection>

          <TabSection tab="contact" overview={false}>
            <CustomerInfoCard customer={customer} sources={leadSources} />
          </TabSection>

          <TabSection tab="contact" overview={false}>
            <PropertyCard
              customer={customer}
              hasMaps={!!process.env.GOOGLE_MAPS_API_KEY}
              hasPropertyApi={!!process.env.RENTCAST_API_KEY}
            />
          </TabSection>

          <TabSection tab="contact" overview={false}>
            <ServiceAddressesCard
              customerId={customer.id}
              addresses={serviceAddresses}
            />
          </TabSection>
        </TabColumn>

        {/* Right: the records — one focused section per tab */}
        <TabColumn
          show={["estimates", "jobs", "costing", "invoices", "materials", "files", "messages", "activity"]}
          className="space-y-6 lg:col-span-2"
        >
          {seesMoney ? (
          <>
          {/* Job Costing — read-only estimated vs actual, per job (off Overview) */}
          <TabSection tab="costing" overview={false}>
            <JobCostingTab data={costing} profit={jobProfit} />
          </TabSection>

          {/* History — every estimate, job, invoice and payment in time order,
              grouped by property. The view a commercial account needs. */}
          <TabSection tab="history" overview={false}>
            <HistoryTab history={history} />
          </TabSection>
          </>
          ) : null}

          {/* Chat + AI follow-up draft — Messages tab */}
          <TabCollapse
            tab="messages"
            title={`Messages${messages.length ? ` (${messages.length})` : ""}`}
          >
            <CustomerChat
              customerId={customer.id}
              customerName={customer.full_name}
              customerEmail={customer.email}
              customerPhone={customer.phone}
              messages={messages}
              canMarkOfficeOnly={["admin", "office", "sales_manager", "salesman", "scheduler"].includes(profile.role)}
            />
          </TabCollapse>
          {!customer.cancelled_at ? (
            <TabCollapse tab="messages" title="AI follow-up draft">
              <AiFollowup customerId={customer.id} />
            </TabCollapse>
          ) : null}

          {/* Estimates */}
          <TabSection tab="estimates" overview={false}>
          <Card id="estimates" className="scroll-mt-24">
            {/* No create buttons here — they moved to the header bar, which is
                visible from every tab. Two identical pairs on one screen is
                what "confusing" looks like. */}
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">Estimates</CardTitle>
            </CardHeader>
            <CardContent>
              {estimateRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No estimates yet — open Handle this customer and choose New estimate.
                </p>
              ) : (
                <div className="space-y-2">
                  {estimateRows.map((e) => (
                    <EstimateRow
                      key={e.id}
                      e={e}
                      customerId={customer.id}
                      customerName={customer.full_name}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          </TabSection>

          {/* Samples — a sales tool, lives under Contact (off Overview) */}
          <TabSection tab="contact" overview={false}>
            <SamplesCard
              customerId={customer.id}
              checkouts={sampleCheckouts}
              loanDays={bizSettings.sample_loan_days}
              defaultDeposit={bizSettings.sample_default_deposit}
              maxOut={bizSettings.sample_max_out}
            />
          </TabSection>

          {/* Work orders (jobs) */}
          <TabSection tab="jobs" overview={false}>
          <Card id="jobs" className="scroll-mt-24">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">Jobs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {workOrderRows.filter((j) => !cashCarryJobIds.has(j.id)).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No install jobs yet — open Handle this customer and choose New job,
                  or create one from an approved estimate.
                </p>
              ) : (
                <div className="space-y-4">
                  {/* Each job with ITS OWN quote, invoices and material — not
                      four separate piles for the whole account that you have to
                      cross-reference to work out which belongs to which. */}
                  {workOrderRows
                    .filter((j) => !cashCarryJobIds.has(j.id))
                    .map((j) => {
                    const src = jobs.find((x) => x.id === j.id);
                    const mine = {
                      estimates: estimateRows.filter(
                        (e) => jobOfEstimate.get(e.id) === j.id,
                      ),
                      invoices: invoiceRows.filter((row) => {
                        const inv = invoices.find((i) => i.id === row.id);
                        return inv?.job_id === j.id;
                      }),
                      pos: customerPOs.filter((po) => po.job_id === j.id),
                    };
                    const site =
                      [src?.site_street, src?.site_city].filter(Boolean).join(", ") ||
                      null;
                    return (
                      <div key={j.id} className="rounded-xl border p-3">
                        <div className="mb-2">
                          <div className="text-sm font-semibold">{j.title}</div>
                          {site ? (
                            <div className="text-xs font-medium text-violet-700 dark:text-violet-300">
                              {site}
                            </div>
                          ) : null}
                        </div>
                        <div className="space-y-2">
                          <WorkOrderRow j={j} />
                          {mine.estimates.map((e) => (
                            <EstimateRow
                              key={e.id}
                              e={e}
                              customerId={customer.id}
                              customerName={customer.full_name}
                            />
                          ))}
                          {mine.invoices.map((inv) => (
                            <InvoiceRow key={inv.id} inv={inv} />
                          ))}
                          {mine.pos.length ? (
                            <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                              <span className="font-medium">
                                {mine.pos.length} purchase order
                                {mine.pos.length === 1 ? "" : "s"}
                              </span>
                              {mine.pos.map((po) => (
                                <Link
                                  key={po.id}
                                  href={`/purchase-orders/${po.id}`}
                                  className="ml-2 text-primary hover:underline"
                                >
                                  {po.po_number ? `PO #${po.po_number}` : "PO"}
                                </Link>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}

                  {/* Quotes with no work order behind them yet — real work, but
                      not yet a job, so they can't sit under one. */}
                  {estimateRows.filter((e) => !jobOfEstimate.has(e.id)).length ? (
                    <div className="rounded-xl border border-dashed p-3">
                      <div className="mb-2 text-sm font-semibold text-muted-foreground">
                        Quoted — no job yet
                      </div>
                      <div className="space-y-2">
                        {estimateRows
                          .filter((e) => !jobOfEstimate.has(e.id))
                          .map((e) => (
                            <EstimateRow
                              key={e.id}
                              e={e}
                              customerId={customer.id}
                              customerName={customer.full_name}
                            />
                          ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
              {/* Measurements belong with the work — moved here so it stops
                  leaking onto every tab. */}
              <CustomerAreasCard
                customerId={customer.id}
                areas={customerAreas}
                canTakeoff={canTakeoffDrawing(profile.role)}
              />
            </CardContent>
          </Card>
          <div className="mt-4">
            <CashCarryCard
              jobs={cashCarryJobs.map((j) => ({
                id: j.id,
                title: j.title || "Cash & carry",
                status: j.status,
                warehouseStatus: j.warehouse_status,
              }))}
              invoices={invoices
                .filter(
                  (inv) =>
                    !!inv.counter_sale &&
                    inv.status !== "void" &&
                    !(inv.job_id && cashCarryJobIds.has(inv.job_id)),
                )
                .map((inv) => {
                  const t = invoiceTotals(inv.items ?? [], inv.tax_rate, amountPaid(inv));
                  return {
                    id: inv.id,
                    number: inv.number || "Counter sale",
                    status: inv.status,
                    total: t.total,
                    paid: inv.status === "paid",
                  };
                })}
              orders={pickupOrders
                .filter(
                  (o) =>
                    o.status !== "cancelled" &&
                    o.status !== "declined" &&
                    !(o.job_id && cashCarryJobIds.has(o.job_id)),
                )
                .map((o) => {
                  const inv = o.invoice_id
                    ? invoices.find((row) => row.id === o.invoice_id)
                    : undefined;
                  return {
                    id: o.id,
                    status: o.status,
                    createdAt: o.created_at,
                    jobId: o.job_id,
                    customerId: customer.id,
                    invoiceId: seesMoney ? o.invoice_id : null,
                    invoiceNumber: seesMoney ? inv?.number || null : null,
                  };
                })}
            />
          </div>
          </TabSection>

          {/* Materials & Orders — POs + stock for this customer */}
          <TabSection tab="materials" overview={false}>
            {canWriteOrders && !customer.cancelled_at ? (
              <PaperworkIntake
                customerId={customer.id}
                customerName={customer.full_name}
                suppliers={paperworkSuppliers.map((s) => ({ id: s.id, name: s.name }))}
                jobs={jobs
                  .filter((j) => j.status !== "cancelled")
                  .map((j) => ({ id: j.id, title: j.title || "Job" }))}
                purchaseOrders={customerPOs
                  .filter((po) => po.status !== "void" && po.status !== "cancelled")
                  .map((po) => ({
                    id: po.id,
                    label: `${po.supplier || "Purchase order"}${po.po_number ? ` #${po.po_number}` : ""}`,
                    supplierId: po.supplier_id,
                    total: poTotal(po.items ?? []),
                  }))}
              />
            ) : null}
            <CustomerOrdersCard
              customerId={customer.id}
              pos={customerPOs}
              stockPulls={stockPulls}
              attributed={attributedPoLines}
              canCreate={profile.role === "admin" || profile.role === "office"}
              showCreate={false}
            />
          </TabSection>

          {/* Invoices — money roles only. Not mounted for a scheduler. */}
          {seesMoney ? (
          <TabSection tab="invoices" overview={false}>
          <Card id="invoices" className="scroll-mt-24">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div className="flex items-center gap-3">
                <CardTitle className="text-base">Invoices</CardTitle>
                {profile.role === "admin" || profile.role === "office" || profile.role === "sales_manager" ? (
                  <Link href={`/reports/statements#${customer.id}`} className="text-sm font-medium text-primary hover:underline">
                    Statement
                  </Link>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              {invoiceRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No invoices yet. Open Handle this customer and choose New invoice.
                </p>
              ) : (
                <div className="space-y-2">
                  {invoiceRows.map((inv) => (
                    <InvoiceRow key={inv.id} inv={inv} customerId={customer.id} />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          </TabSection>
          ) : null}

          {/* Photos & files — sales/office JWT storage roles only. Warehouse
              uses job-page measurement upload (service_role after auth). */}
          {canCustomerFiles ? (
          <TabCollapse
            tab="files"
            title={`Photos & files${documents.length ? ` (${documents.length})` : ""}`}
            defaultOpen={documents.length > 0}
          >
            <CustomerDocuments customerId={customer.id} documents={documents} />
          </TabCollapse>
          ) : null}

          {/* Activity */}
          <TabCollapse tab="activity" title="Activity history">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Activity</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <AddActivityForm customerId={customer.id} />

              {activities.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No activity yet. Log your first call or note above.
                </p>
              ) : (
                <ol className="space-y-4 border-t pt-4">
                  {activities.map((a) => {
                    const Icon = ACTIVITY_ICON[a.type];
                    const who = a.user_id ? names[a.user_id] : null;
                    return (
                      <li key={a.id} className="flex gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="whitespace-pre-wrap text-sm">{a.body}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {who ? `${who} · ` : ""}
                            {formatDateTime(a.created_at)}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </CardContent>
          </Card>
          </TabCollapse>
        </TabColumn>
        </TabGrid>
      </CustomerTabs>
    </div>
  );
}
