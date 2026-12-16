import type { Metadata } from "next";
import { canCloseOutJob, canEditJob } from "@/lib/job-access";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Phone,
  Mail,
  MapPin,
  Calendar,
  CalendarClock,
  User,
  Trash2,
  Send,
  Megaphone,
  Ruler,
  FileText,
  Warehouse,
  Star,
  Pencil,
  Scale,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { JobStatusBadge } from "@/components/job-status-badge";
import { jobOperationsStatusLabel } from "@/lib/job-operations-status";
import { isMaterialLine } from "@/lib/job-scope";
import { serviceQueueKindLabel, serviceQueueStatusLabel } from "@/lib/work-queues";
import { FlowPositionBadge } from "@/components/flow-position-badge";
import { JobStage } from "./job-stage";
import { CopyJob } from "./copy-job";
import { JobSite } from "./job-site";
import { EditScope } from "./edit-scope";
import { jobHeading, jobIdentityLine } from "@/lib/job-label";
import { listWorkflowStages } from "@/lib/data/workflow";
import {
  getJob,
  listAssignableUsers,
  listWarehouseUsers,
  listJobFiles,
  getJobApplications,
} from "@/lib/data/jobs";
import { getProfileNames } from "@/lib/data/customers";
import { getJobCostAnalysis } from "@/lib/data/finance";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { getJobOpenBalance } from "@/lib/data/invoices";
import { listJobLabor } from "@/lib/data/job-labor";
import { getJobMaterials } from "@/lib/data/job-materials";
import { getOrderByJobId } from "@/lib/data/orders";
import {
  canStageCustomerOrder,
  customerOrderStagingBlockMessage,
} from "@/lib/order-warehouse-gates";
import { getMeasurementDocuments, getJobPhotos } from "@/lib/data/documents";
import { getJobSatisfaction } from "@/lib/data/jobs";
import { loadSignoffPriceAlert } from "@/lib/data/signoff-sheet";
import { paymentChoiceLabel, signoffPriceAlertCopy } from "@/lib/signoff-sheet";
import { setJobShowPrices, setJobCollectsBalance } from "./wo-actions";
import { JobMeasurementUpload } from "./measurement-upload";
import { DrawingTakeoff } from "@/app/(app)/customers/[id]/drawing-review";
import { canTakeoffDrawing } from "@/lib/drawing-takeoff";
import { requireProfile } from "@/lib/auth";
import { MaterialNoticeCard } from "@/components/material-notice-card";
import { materialSignalsForCustomer } from "@/lib/data/material-notices";
import { canDecideMaterialNotice } from "@/lib/material-notice";
import { SHOP_TALK_ROLES } from "@/lib/shop-talk";
import { lineTotal } from "@/lib/estimate-calc";
import { formatDate, formatMoney, to12 } from "@/lib/format";
import { JobForm } from "../job-form";
import {
  deleteJob,
  emailJobSchedule,
  postJobToBoard,
  unpostJobFromBoard,
  assignInstaller,
  setJobAddress,
  assignWarehousePerson,
  submitJobToWarehouse,
  confirmRequestedInstall,
} from "../actions";
import { setJobClaim } from "../claim-actions";
import { assignRollToJob } from "@/app/(app)/inventory/actions";
import { listJobExtras, listStageableRolls, listTicketRolls } from "@/lib/data/job-ticket";
import { canBookInstall } from "@/lib/install-hold";
import { JobExtraForm } from "./job-extra-form";
import { getJobCrew } from "@/lib/data/install-crews";
import { listServiceAddresses } from "@/lib/data/service-addresses";
import { formatServiceAddress } from "@/lib/types";
import { deleteJobFile } from "../file-actions";
import { JobLaborCard } from "./job-labor-card";
import { JobMaterialsCard } from "./job-materials-card";
import { getOrgSettings } from "@/lib/data/org";
import { PrintButton } from "@/components/print-button";
import { AutoPrint } from "@/components/auto-print";
import { InstallationWorkOrderDoc } from "./installation-wo";
import { buildInstallScheduleProps } from "@/lib/data/install-schedule";
import { InstallSchedule } from "@/app/(app)/customers/[id]/install-schedule";
import { ScheduleInstallButton } from "./schedule-install-button";
import { PostToBoardButton } from "./post-to-board-button";
import { EditWantedDatesButton } from "./edit-wanted-dates-button";
import { buildJobScope, lineSpec, PAD_ROLL_SQYD } from "@/lib/job-scope";
import { getJobProgress } from "@/lib/job-progress";
import { JobStepPopup } from "@/components/job-step-popup";
import { createClient } from "@/lib/supabase/server";
import { JobTabs, JobTabPanel, type JobTab } from "./job-tabs";
import { JobChecklist } from "@/components/job-checklist";
import { buildChecklistSlots } from "@/components/checklist-slots";
import { STEP_OVERRIDE_ROLES } from "@/lib/job-checklist";
import { MarkContacted } from "@/app/(app)/customers/[id]/mark-contacted";
import { flooringJobSnapshot, shopTodayYmd } from "@/lib/job-snapshot";
import { employeeScheduleError } from "@/lib/scheduling-conflicts";
import { customerSeesCustomerMoney } from "@/lib/customer-record-access";
import { JobAttentionStrip } from "./job-attention-strip";
import { JobOpsFacts } from "./job-ops-facts";
import { InstallCloseoutFacts } from "./install-closeout-facts";
import { JobInstallActions } from "./job-install-actions";
import { customerSignOffRecorded } from "@/lib/install-closeout";
import { getJobOperationalStateForJob } from "@/lib/data/job-ops-state";
import { createServiceCallback } from "@/app/(app)/ops/actions";
import { listOpenServiceCallbacksForJob } from "@/lib/data/ops-glue";
import { listJobPurchasingFacts } from "@/lib/data/ops-queues";
import { getCustomerDepositSummary } from "@/lib/data/customer-deposits";
import { getJobChecklist } from "@/lib/data/job-checklists";
import { JobNotesCard } from "./job-notes-card";
import { listJobNotes } from "./note-actions";
import { JobDocuments } from "./job-documents";
import { listJobDocuments } from "@/lib/data/job-documents";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const job = await getJob(id);
  return { title: job?.title ?? "Job" };
}

function ready<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

async function countOtherLiveJobs(customerId: string | null, jobId: string) {
  if (!customerId) return 0;
  const db = await createClient();
  const { count } = await db
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId)
    .neq("status", "cancelled")
    .neq("id", jobId);
  return count ?? 0;
}

async function loadJobEstimateHeader(estimateId: string | null) {
  if (!estimateId) return null;
  const db = await createClient();
  const { data: est } = await db
    .from("estimates")
    .select("id, status")
    .eq("id", estimateId)
    .maybeSingle();
  if (!est) return null;
  const { data: opts } = await db
    .from("estimate_options")
    .select("id")
    .eq("estimate_id", est.id);
  return {
    id: est.id as string,
    status: est.status as string,
    optionIds: (opts ?? []).map((o) => o.id as string),
  };
}

export default async function JobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    created?: string;
    print?: string;
    preview?: string;
    schedule_error?: string;
    schedule_notice?: string;
    purchasing_message?: string;
    job_error?: string;
    tab?: string;
  }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const justCreated = sp.created === "1";
  const scheduleError = sp.schedule_error?.trim() || null;
  const scheduleNotice = sp.schedule_notice?.trim() || null;
  const jobError = sp.job_error?.trim() || null;
  const purchasingMessage = sp.purchasing_message?.trim() || null;
  // Reached with ?print (from the customer file's one-click Work Order shortcut)
  // → open the print dialog on the existing work-order doc, unchanged.
  const autoPrint = sp.print === "1" || sp.print === "work_order";
  // Reached with ?preview=1 → show just the work-order document on screen (a
  // readable white sheet), with the job-management chrome hidden.
  const preview = sp.preview === "1";
  const profile = await requireProfile();
  const isStaff = profile.role === "admin" || profile.role === "office";
  const canManageMaterials = isStaff || profile.role === "sales_manager";
  // Same lists the Edit and Close-out pages guard with. Hiding the buttons
  // left a sales manager or the scheduler with no way in from the job.
  const showEditJob = canEditJob(profile.role);
  const showCloseOut = canCloseOutJob(profile.role);

  const job = await getJob(id);
  if (!job) notFound();
  const isDirectAssignee = job.assigned_to === profile.id;
  const canAssignWarehouse = profile.role === "admin" || profile.role === "office";
  const canSchedule = isStaff || profile.role === "scheduler";
  // Prices are for staff only — installers never see estimate/job financials
  // (the COD balance to collect is handled separately).
  const showPrices = isStaff && !!job.show_prices;
  const canDirectFieldActions = isStaff || isDirectAssignee;
  // Crew membership is the only role fact that is not already on the job.
  // Staff, the assigned installer, and sales start their reads with the rest.
  const knownInstaller = isStaff || isDirectAssignee;
  const knownSignoff =
    knownInstaller ||
    profile.role === "salesman" ||
    profile.role === "sales_manager";
  const productIds = (job.line_items ?? [])
    .map((line) => line.product_id)
    .filter((productId): productId is string => !!productId);

  const [
    linkedOrder,
    org,
    flowStages,
    siblingCount,
    users,
    names,
    files,
    jobCrewForViewer,
    applicants,
    costAnalysis,
    jobLabor,
    jobMaterials,
    measureDocs,
    serviceAddresses,
    ticketRolls,
    jobExtras,
    stageableRolls,
    warehouseUsers,
    bizSettings,
    jobNotes,
    checklist,
    jobEstimate,
    opsPack,
    openCallbacks,
    jobPos,
    depositSummary,
    staffCollectible,
    installProps,
    earlyPhotos,
    earlySatisfaction,
    earlySignoff,
    earlyDocs,
  ] = await Promise.all([
    getOrderByJobId(job.id),
    getOrgSettings(),
    listWorkflowStages(),
    countOtherLiveJobs(job.customer_id, job.id),
    isStaff ? listAssignableUsers() : ready([] as Awaited<ReturnType<typeof listAssignableUsers>>),
    job.assigned_to ? getProfileNames([job.assigned_to]) : ready({} as Record<string, string>),
    listJobFiles(id),
    getJobCrew(job.id),
    isStaff ? getJobApplications(id) : ready([] as Awaited<ReturnType<typeof getJobApplications>>),
    profile.role === "admin" ? getJobCostAnalysis(id) : ready(null),
    isStaff ? listJobLabor(id) : ready([] as Awaited<ReturnType<typeof listJobLabor>>),
    canManageMaterials ? getJobMaterials(id) : ready(null),
    job.customer_id
      ? getMeasurementDocuments(job.customer_id, id)
      : ready([] as Awaited<ReturnType<typeof getMeasurementDocuments>>),
    isStaff
      ? listServiceAddresses(job.customer_id)
      : ready([] as Awaited<ReturnType<typeof listServiceAddresses>>),
    listTicketRolls(id),
    listJobExtras(id),
    canAssignWarehouse
      ? listStageableRolls(productIds)
      : ready([] as Awaited<ReturnType<typeof listStageableRolls>>),
    canAssignWarehouse
      ? listWarehouseUsers()
      : ready([] as Awaited<ReturnType<typeof listWarehouseUsers>>),
    getBusinessSettings(),
    // The running note log — separate from jobs.notes, which is the structured
    // scope the questionnaire writes.
    listJobNotes(id),
    /**
     * The checklist for THIS job, plus the one-click actions for whichever step
     * is next. Approve / create the work order / send to the warehouse are the
     * three things a link can't do, and they belong where the work is.
     */
    getJobChecklist(job.id),
    loadJobEstimateHeader(job.estimate_id),
    getJobOperationalStateForJob({
      id: job.id,
      status: job.status ?? "unscheduled",
      scheduled_date: job.scheduled_date,
      warehouse_ready_at: job.warehouse_ready_at,
      estimate_id: job.estimate_id,
    }).catch(() => ({
      state: null as Awaited<
        ReturnType<typeof getJobOperationalStateForJob>
      >["state"] | null,
      activeHoldId: null as string | null,
    })),
    listOpenServiceCallbacksForJob(job.id).catch(() => []),
    listJobPurchasingFacts(job.id).catch(() => []),
    isStaff && job.customer_id
      ? getCustomerDepositSummary(job.customer_id).catch(() => null)
      : ready(null),
    isStaff ? getJobOpenBalance(id).catch(() => null) : ready(null),
    canDirectFieldActions && job.customer_id
      ? buildInstallScheduleProps(job.id, job.customer_id)
      : ready(null),
    knownInstaller ? getJobPhotos(id) : ready([] as Awaited<ReturnType<typeof getJobPhotos>>),
    knownSignoff ? getJobSatisfaction(id) : ready(null),
    knownSignoff ? loadSignoffPriceAlert(id) : ready(null),
    knownInstaller
      ? listJobDocuments(job, { includeFinancials: isStaff })
      : ready(null),
  ]);

  const orderMaySendToWarehouse =
    !linkedOrder ||
    canStageCustomerOrder({
      status: linkedOrder.status,
      stockStatus: linkedOrder.stock_status,
    });
  const progress = getJobProgress(job);
  // Same flow position the customer dashboard shows — from the ONE shared source.
  /**
   * THIS job's stage. It used to read the account's, so every job on a
   * multi-job account showed the same position — the badge on an unmeasured
   * basement said "Install In Progress" because the kitchen was. Falls back to
   * the account only while a job has no stage of its own (pre-0150 rows, and
   * jobs on accounts that were never staged).
   */
  const jobStageId =
    (job.workflow_stage_id as string | null) ??
    job.customer?.workflow_stage_id ??
    null;
  const flowStage = (jobStageId ? flowStages.find((s) => s.id === jobStageId) : null) ?? null;
  const assignedName = job.assigned_to ? names[job.assigned_to] : null;
  const photos = files.filter((f) => f.kind === "photo");
  const signatures = files.filter((f) => f.kind === "signature");
  const isCrewLinked =
    !!jobCrewForViewer?.profile_id && jobCrewForViewer.profile_id === profile.id;
  const isAssignedToMe = isDirectAssignee || isCrewLinked;
  // Scheduling & crew assignment now live on the customer file (their home);
  // the job page shows the booked schedule read-only and links back there.
  const installWindowLabel = job.arrival_window
    ? job.arrival_window
        .split("-")
        .map((t) => to12(t))
        .join("–")
    : null;
  /** The named unit, when the job points at one — "Unit 813" identifies work on
   *  a building where every job shares a street. */
  const siteLabel =
    serviceAddresses.find((a) => a.id === job.service_address_id)?.label ?? null;
  const canSignExtra =
    profile.role === "admin" ||
    profile.role === "office" ||
    profile.role === "sales_manager" ||
    profile.role === "salesman" ||
    (profile.role === "crew" && isAssignedToMe);
  // Optional: the assigned installer can collect the balance on site. Per-job
  // override (null = inherit the global setting). The collection action itself
  // lives on the crew's My Work page — here we only show the balance read-only.
  const collectsBalance =
    job.installer_collects_balance ?? bizSettings.installer_collects_balance;
  const jobCrew = isStaff ? jobCrewForViewer : null;
  // Room-grouped scope — the same source the printed installation work order uses.
  const scope = buildJobScope(job.line_items, job.notes);

  const renderLine = (l: (typeof job.line_items)[number]) => {
    const spec = lineSpec(l);
    const tags = [l.manufacturer, l.style, l.color, l.item_no ? `#${l.item_no}` : null]
      .filter(Boolean)
      .join(" · ");
    return (
      <div key={l.id} className="flex items-start justify-between gap-4 py-2">
        <div>
          <div className="font-medium">
            {l.description || "Line item"}
            {tags ? (
              <span className="ml-1 text-xs font-normal text-muted-foreground">{tags}</span>
            ) : null}
            {l.from_stock ? (
              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                From stock
              </span>
            ) : null}
          </div>
          {(l.note ?? "").trim() ? (
            <div className="mt-0.5 text-sm text-muted-foreground">{l.note}</div>
          ) : null}
          {spec.qty || spec.cut || spec.rolls || spec.cartons ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {spec.qty ? <span className="font-medium text-foreground">{spec.qty}</span> : null}
              {spec.cut ? (
                <span className="rounded bg-blue-100 px-2 py-0.5 font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">
                  ✂ Cut {spec.cut}
                </span>
              ) : null}
              {/* Exclusive carpet-tile job scope order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
              {/* Underlayment job scope order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll. */}
              {spec.rolls ? (
                <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                  {spec.rolls} roll{spec.rolls > 1 ? "s" : ""} @ {PAD_ROLL_SQYD} sq yd
                </span>
              ) : null}
              {/* Exclusive carpet-tile job scope carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
              {/* Hard-surface job scope carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
              {/* Exclusive carpet-tile job scope order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
              {/* Hard-surface job scope order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
              {/* Exclusive carpet-tile job scope pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
              {/* Hard-surface job scope pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
              {spec.cartons ? (
                <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                  📦 {spec.cartons} carton{spec.cartons === 1 ? "" : "s"}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        {showPrices ? (
          <div className="shrink-0 text-muted-foreground">{formatMoney(lineTotal(l))}</div>
        ) : null}
      </div>
    );
  };
  const canInstallerTools = isStaff || isAssignedToMe;
  const canSeeSignoff =
    canInstallerTools ||
    profile.role === "salesman" ||
    profile.role === "sales_manager";
  const [jobPhotos, satisfaction, signoffAlert, balanceInfo, jobDocsFull] =
    await Promise.all([
      !knownInstaller && canInstallerTools ? getJobPhotos(id) : ready(earlyPhotos),
      !knownSignoff && canSeeSignoff ? getJobSatisfaction(id) : ready(earlySatisfaction),
      !knownSignoff && canSeeSignoff ? loadSignoffPriceAlert(id) : ready(earlySignoff),
      collectsBalance && canInstallerTools
        ? isStaff
          ? ready(staffCollectible)
          : getJobOpenBalance(id)
        : ready(null),
      !knownInstaller && canInstallerTools
        ? listJobDocuments(job, { includeFinancials: isStaff })
        : ready(earlyDocs),
    ]);
  const signoffAlertCopy = signoffAlert ? signoffPriceAlertCopy(signoffAlert, formatMoney) : null;
  // Balance for the printed installation work order (shown when the installer
  // collects on site).
  const woCollectBalance =
    collectsBalance && canInstallerTools ? (balanceInfo?.balance ?? null) : null;

  const siteParts = [
    job.site_street,
    [job.site_city, job.site_state].filter(Boolean).join(", "),
    job.site_zip,
  ].filter(Boolean);

  // The job's whole document history for the Documents tab (+ estimate date /
  // estimator / job total for the at-a-glance band). Financial documents
  // (estimates, invoices, POs, job total, balance detail) are staff-only —
  // installers get the non-financial docs (work order, staging, completion,
  // measurements). The COD balance still surfaces when they collect.
  const docGroups = jobDocsFull
    ? isStaff
      ? jobDocsFull.groups
      : jobDocsFull.groups
          .filter((g) => !["estimates", "invoices", "pos"].includes(g.key))
          .map((g) =>
            g.key === "completion"
              ? {
                  ...g,
                  items: g.items.filter(
                    (d) => d.key !== "balance" || collectsBalance,
                  ),
                }
              : g,
          )
    : [];

  // Which compartments this viewer gets. Documents is the default (first) tab.
  const tabsToShow: JobTab[] = [
    ...(jobDocsFull ? (["documents"] as JobTab[]) : []),
    "work_order",
    ...(canSeeSignoff ? (["completion"] as JobTab[]) : []),
    ...(canManageMaterials ? (["warehouse"] as JobTab[]) : []),
    ...(isStaff ? (["money", "manage"] as JobTab[]) : []),
  ];

  // Smart install scheduler for this job — opened from the "Schedule install"
  // icon in the header (staff or the assigned installer). installProps loaded
  // with the rest of the job.
  const stageName = flowStage?.name ?? null;

  /**
   * The one-click steps, built by the SHARED helper the customer file uses, so
   * the same step never offers a different action depending on which screen you
   * opened it from.
   */
  const checklistSlots: Record<string, React.ReactNode> = {
    ...buildChecklistSlots({
      estimate: jobEstimate,
      job: {
        id: job.id,
        status: job.status ?? null,
        warehouseSubmittedAt: job.warehouse_submitted_at ?? null,
      },
      backTo: `/jobs/${job.id}`,
      maySendToWarehouse: orderMaySendToWarehouse,
    }),
  };
  // Step one, tickable here too — the work order shows the same list, and
  // sending someone to the customer file to prove they made a call is the
  // detour this replaces.
  const contactStep = checklist?.steps.find((s) => s.key === "contact");
  if (job.customer_id && contactStep && contactStep.state !== "done") {
    checklistSlots.contact = <MarkContacted customerId={job.customer_id} />;
  }

  const { state: opsState, activeHoldId } = opsPack;
  const staffBalance = staffCollectible?.balance ?? 0;
  const canManageHold =
    profile.role === "admin" ||
    profile.role === "office" ||
    profile.role === "sales_manager" ||
    profile.role === "scheduler";
  const jobSnapshot = flooringJobSnapshot({
    status: job.status ?? "unscheduled",
    scheduledDate: job.scheduled_date,
    todayYmd: shopTodayYmd(),
    hasMaterialNeed: (job.line_items ?? []).some((line) => isMaterialLine(line)),
    warehouseReadyAt: job.warehouse_ready_at,
    purchaseOrders: jobPos,
    hasOpenServiceCallback: openCallbacks.length > 0,
    openBalance: customerSeesCustomerMoney(profile.role)
      ? (staffCollectible?.balance ?? null)
      : null,
    onHold: opsState?.blockerCode === "manual_hold",
  });

  return (
    <>
      {autoPrint ? <AutoPrint /> : null}
      <InstallationWorkOrderDoc
        org={org}
        job={job}
        assignedName={assignedName}
        collectOnSite={woCollectBalance}
        expectedDays={installProps?.installEst?.days ?? null}
        showPrices={showPrices}
        crewNotes={jobNotes.filter((n) => n.on_work_order)}
        preview={preview}
        rolls={ticketRolls}
      />
      {!preview ? (
        <JobStepPopup
          jobs={[{ ...progress, title: job.title, justCreated }]}
        />
      ) : null}
      <div data-tour="work-order" className={cn("mx-auto max-w-4xl print:hidden", preview && "hidden")}>
      <Link
        href="/jobs"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to jobs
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
      {jobError ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {jobError}
        </div>
      ) : null}
      {purchasingMessage ? (
        <div
          role="status"
          className="mb-4 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm"
        >
          {purchasingMessage}
        </div>
      ) : null}

      <JobAttentionStrip
        snapshot={jobSnapshot}
        jobId={job.id}
        activeHoldId={activeHoldId}
        canManageHold={canManageHold && isStaff}
      />

      {canInstallerTools ? (
        <InstallCloseoutFacts
          status={job.status}
          completedAt={job.completed_at ?? null}
          signOffRecorded={customerSignOffRecorded({
            signature: satisfaction?.signature,
            signedName: satisfaction?.signed_name,
            fileSignatureCount: signatures.length,
          })}
          photoCount={photos.length}
          openCallbacks={openCallbacks.length}
          openBalance={
            isStaff
              ? staffBalance
              : collectsBalance
                ? (woCollectBalance ?? 0)
                : null
          }
          crewName={assignedName}
        />
      ) : null}

      {job.customer_id ? (
        <MaterialNoticeSlot
          jobId={job.id}
          jobTitle={job.title}
          customerId={job.customer_id}
          ready={!!job.warehouse_ready_at}
          salespersonId={job.customer?.assigned_to ?? null}
          accountOwnerId={job.customer?.workflow_owner_id ?? null}
          jobOwnerId={job.workflow_owner_id ?? null}
          viewerId={profile.id}
          viewerRole={profile.role}
        />
      ) : null}

      {isStaff ? (
        <JobOpsFacts
          hasMaterialNeed={(job.line_items ?? []).some((line) => isMaterialLine(line))}
          warehouseReadyAt={job.warehouse_ready_at ?? null}
          stagingLocation={job.staging_location ?? null}
          openBalance={staffBalance}
          availableDeposit={depositSummary?.available ?? 0}
          estimateId={job.estimate_id ?? null}
          pos={jobPos}
        />
      ) : null}

      {isStaff && job.customer_id ? (
        <div className="mb-4 rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Service / callback
            <Link href="/service" className="font-medium normal-case text-primary hover:underline">
              Inbox
            </Link>
          </div>
          {openCallbacks.length ? (
            <ul className="mb-2 space-y-1 text-sm">
              {openCallbacks.map((c) => (
                <li key={c.id}>
                  <Link href={`/service/${c.id}`} className="font-medium text-primary hover:underline">
                    {serviceQueueKindLabel(c.category)} · {serviceQueueStatusLabel(c.status)}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-2 text-sm text-muted-foreground">
              No open service callbacks.
            </p>
          )}
          <form action={createServiceCallback} className="flex flex-wrap gap-2">
            <input type="hidden" name="customer_id" value={job.customer_id} />
            <input type="hidden" name="job_id" value={job.id} />
            <input type="hidden" name="category" value="installation" />
            <input
              name="description"
              required
              placeholder="Describe the issue…"
              className="h-8 min-w-[12rem] flex-1 rounded-md border px-2 text-sm"
            />
            <Button type="submit" size="sm" variant="outline">
              Log callback
            </Button>
          </form>
        </div>
      ) : null}

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
              {jobHeading({ ...job, site_label: siteLabel }, job.customer?.full_name)}
            </h1>
            <JobStatusBadge
              status={job.status}
              label={
                job.delivery_type === "cash_carry"
                  ? undefined
                  : jobOperationsStatusLabel(job.status)
              }
            />
            <FlowPositionBadge stage={flowStage} stages={flowStages} />
            {/* Same scope, next unit — the shape of every property-manager
                account. Copies the quote and raises the work order in one go. */}
            {isStaff ? (
              <CopyJob
                jobId={job.id}
                jobTitle={job.title}
                addresses={serviceAddresses.map((a) => ({
                  id: a.id,
                  label: a.label || formatServiceAddress(a) || "Job site",
                }))}
                hasEstimate={!!job.estimate_id}
              />
            ) : null}
            {canSchedule ? (
              <JobStage
                jobId={job.id}
                jobTitle={job.title}
                stages={flowStages.map((st) => ({ id: st.id, name: st.name }))}
                currentStageId={jobStageId}
                siblingCount={siblingCount}
              />
            ) : null}
          </div>
          {/* WHICH of this customer's addresses. The name is the heading above;
              this is the part that tells their Unit 813 from their Unit 814. */}
          {jobIdentityLine({ ...job, site_label: siteLabel }, job.customer?.full_name) ? (
            <p className="text-sm font-medium text-violet-700 dark:text-violet-300">
              {jobIdentityLine({ ...job, site_label: siteLabel }, job.customer?.full_name)}
            </p>
          ) : null}
          {/* The customer, reachable FROM the work order.
              This was a name and a link to their file — so calling the person
              whose floor you're standing on meant leaving the job, landing on
              their overview, and finding the details card. On a phone, that's
              three screens to dial a number that was already on the record. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-medium">{job.customer?.full_name}</span>
            {job.customer?.phone ? (
              <a
                href={`tel:${job.customer.phone}`}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <Phone className="size-3.5" /> {job.customer.phone}
              </a>
            ) : null}
            {job.customer?.email ? (
              <a
                href={`mailto:${job.customer.email}`}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              >
                <Mail className="size-3.5" /> {job.customer.email}
              </a>
            ) : null}
            {isStaff && job.customer ? (
              <Link
                href={`/customers/${job.customer_id}`}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Open their file →
              </Link>
            ) : null}
            {SHOP_TALK_ROLES.includes(profile.role) && job.customer_id ? (
              <Link
                href={`/shop-talk?customer=${job.customer_id}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Shop talk
              </Link>
            ) : null}
          </div>
        </div>
        {/* Quick actions — the assigned installer or staff. On phones the two
            on-site actions go big and full-width; Print tucks to the side. */}
        {profile.role === "salesman" ? (
          <Link
            href={`/jobs/${id}/true-up`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            My commission
          </Link>
        ) : null}
        {showEditJob || showCloseOut || isStaff || isAssignedToMe ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {showEditJob ? (
              <Link
                href={`/jobs/${id}/edit`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Pencil className="size-4" /> Edit
              </Link>
            ) : null}
            {showCloseOut ? (
              <Link
                href={`/jobs/${id}/closeout`}
                className={buttonVariants({
                  variant: job.closed_out_at ? "outline" : "default",
                  size: "sm",
                })}
              >
                <Scale className="size-4" />
                {job.closed_out_at ? "Costs" : "Close out"}
              </Link>
            ) : null}
            {isStaff ? (
              <Link
                href={`/jobs/${id}/true-up`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                True-up
              </Link>
            ) : null}
            {installProps ? (
              <div className="w-full sm:w-auto">
                <ScheduleInstallButton
                  scheduler={<InstallSchedule {...installProps} />}
                  scheduled={!!job.scheduled_date}
                />
              </div>
            ) : null}
            {canDirectFieldActions ? (
              <JobInstallActions
                jobId={job.id}
                status={job.status}
                title={job.title || "this job"}
              />
            ) : null}
            <div className="w-full sm:w-auto">
              <PrintButton label="Print work order" size="default" />
            </div>
          </div>
        ) : null}
      </div>

      {/* At-a-glance band — the job's "411" in five seconds. */}
      <div className="mb-6 rounded-xl border bg-card p-5">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Estimate
            </div>
            <div className="mt-0.5 text-lg font-semibold">
              {jobDocsFull?.estimateDate ? formatDate(jobDocsFull.estimateDate) : "—"}
            </div>
            <div className="text-sm text-muted-foreground">
              {jobDocsFull?.estimatorName ? `by ${jobDocsFull.estimatorName}` : "No estimate linked"}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Installation
            </div>
            <div className="mt-0.5 text-lg font-semibold">
              {job.scheduled_date
                ? `${job.install_hold === "requested" ? "Requested · " : ""}${formatDate(job.scheduled_date)}${job.scheduled_end && job.scheduled_end !== job.scheduled_date ? ` – ${formatDate(job.scheduled_end)}` : ""}`
                : "Not scheduled"}
            </div>
            {job.install_hold === "requested" && canBookInstall(profile.role) ? (
              <form action={confirmRequestedInstall} className="mt-2 flex flex-wrap items-end gap-2">
                <input type="hidden" name="job_id" value={job.id} />
                {!job.warehouse_ready_at ? (
                  <input
                    name="materials_override_reason"
                    placeholder="Confirm anyway — why?"
                    className="h-9 rounded-md border px-2 text-sm"
                  />
                ) : null}
                <button type="submit" className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">
                  {job.warehouse_ready_at ? "Confirm this date" : "Confirm anyway"}
                </button>
              </form>
            ) : null}
            <div className="text-sm text-muted-foreground">
              {installWindowLabel ? `arrives ${installWindowLabel} · ` : ""}
              {assignedName ? `by ${assignedName}` : "no installer"}
            </div>
            {job.is_claim ? (
              <p className="mt-1 text-sm font-medium">Claim. Left out of sales. The balance still shows.</p>
            ) : null}
            {profile.role === "admin" || profile.role === "office" || profile.role === "sales_manager" ? (
              <form action={setJobClaim} className="mt-2">
                <input type="hidden" name="job_id" value={job.id} />
                <input type="hidden" name="is_claim" value={job.is_claim ? "0" : "1"} />
                <button type="submit" className="text-sm font-medium text-primary hover:underline">
                  {job.is_claim ? "Put this job back in sales" : "Mark as a mill or installer claim"}
                </button>
              </form>
            ) : null}
            {/* Scheduling lives in one place — the "Schedule install" button in
                the header above (in-place, no jump off the job). */}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Customer &amp; site
            </div>
            <div className="mt-0.5 truncate text-lg font-semibold">
              {job.customer?.full_name ?? "—"}
            </div>
            <div className="flex items-start gap-1 text-sm text-muted-foreground">
              <MapPin className="mt-0.5 size-3.5 shrink-0" />
              <span>{siteParts.length ? siteParts.join(" · ") : "No site address"}</span>
            </div>
          </div>
          {isStaff ? (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Job total / balance
              </div>
              <div className="mt-0.5 text-lg font-semibold">
                {jobDocsFull?.jobTotal != null ? formatMoney(jobDocsFull.jobTotal) : "—"}
              </div>
              <div className="text-sm text-muted-foreground">
                {jobDocsFull?.hasInvoice ? (
                  staffCollectible?.invoiceId ? (
                    <Link href={`/invoices/${staffCollectible.invoiceId}`} className="hover:underline">
                      {(jobDocsFull.balance ?? 0) <= 0.005
                        ? "Paid in full"
                        : `${formatMoney(jobDocsFull.balance ?? 0)} remaining`}
                    </Link>
                  ) : (jobDocsFull.balance ?? 0) <= 0.005 ? (
                    "Paid in full"
                  ) : (
                    `${formatMoney(jobDocsFull.balance ?? 0)} remaining`
                  )
                ) : (
                  "No invoice yet"
                )}
              </div>
            </div>
          ) : collectsBalance && woCollectBalance && woCollectBalance > 0 ? (
            <div data-tour="collect-balance">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Collect on site
              </div>
              <div className="mt-0.5 text-lg font-semibold">{formatMoney(woCollectBalance)}</div>
              <div className="text-sm text-muted-foreground">balance due</div>
            </div>
          ) : null}
        </div>
      </div>

      {/* After the work order exists: choose how to get it installed. */}
      {canSchedule &&
      !job.scheduled_date &&
      job.status !== "completed" &&
      job.status !== "cancelled" ? (
        <Card className="mb-6 border-primary/40 bg-primary/[0.04]">
          <CardContent className="py-4">
            <div className="mb-3 flex items-center gap-2">
              <CalendarClock className="size-5 shrink-0 text-primary" />
              <div>
                <div className="font-semibold">Get it installed</div>
                <div className="text-xs text-muted-foreground">
                  Book a crew now, or post it to the job board for installers to claim.
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {installProps ? (
                <ScheduleInstallButton
                  scheduler={<InstallSchedule {...installProps} />}
                  scheduled={false}
                />
              ) : null}
              {job.open_for_claim ? (
                <form action={unpostJobFromBoard}>
                  <input type="hidden" name="id" value={job.id} />
                  <Button type="submit" variant="outline">
                    <Megaphone className="size-4" /> Remove from job board
                  </Button>
                </form>
              ) : (
                <PostToBoardButton
                  jobId={job.id}
                  defaultDays={installProps?.installEst?.days ?? null}
                  installers={users
                    .filter((u) => u.role === "crew")
                    .map((u) => ({ id: u.id, name: u.name }))}
                />
              )}
              <Link href="/board" className="text-sm text-primary hover:underline">
                View board →
              </Link>
            </div>
            {job.open_for_claim ? (
              <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                ✓ On the job board — installers can claim it.
                {job.board_wanted_start || job.board_expected_days ? (
                  <span className="font-normal text-muted-foreground">
                    {" · "}
                    {job.board_wanted_start
                      ? `wanted ${formatDate(job.board_wanted_start)}${job.board_wanted_end ? `–${formatDate(job.board_wanted_end)}` : ""}`
                      : ""}
                    {job.board_expected_days
                      ? `${job.board_wanted_start ? " · " : ""}~${job.board_expected_days} day${job.board_expected_days === 1 ? "" : "s"}`
                      : ""}
                  </span>
                ) : null}
              </p>
            ) : null}
            {job.open_for_claim || job.assigned_to ? (
              <div className="mt-2">
                <EditWantedDatesButton
                  jobId={job.id}
                  wantedStart={job.board_wanted_start}
                  wantedEnd={job.board_wanted_end}
                  expectedDays={job.board_expected_days}
                  assigned={!!job.assigned_to}
                />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Where THIS job is — every step, what's done, and the tool for the one
          that's next. It used to live on the customer file, which had to pick a
          single job to be about; on an account with two open jobs it tracked
          the wrong one. It belongs on the work order. */}
      {checklist ? (
        <div className="mb-6">
          <JobChecklist
            steps={checklist.steps}
            stageName={stageName}
            ownerName={null}
            actionSlots={checklistSlots}
            override={
              job.customer_id && STEP_OVERRIDE_ROLES.includes(profile.role)
                ? { customerId: job.customer_id, jobId: job.id }
                : undefined
            }
          />
        </div>
      ) : null}

      <JobTabs
        show={tabsToShow}
        initial={
          sp.tab && tabsToShow.includes(sp.tab as JobTab)
            ? (sp.tab as JobTab)
            : undefined
        }
      >

      {jobDocsFull ? (
        <JobTabPanel tab="documents">
          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-base">Documents</CardTitle>
            </CardHeader>
            <CardContent>
              <JobDocuments groups={docGroups} />
            </CardContent>
          </Card>
        </JobTabPanel>
      ) : null}

      <JobTabPanel tab="warehouse">
      {isStaff && job.scheduled_date ? (
        <form action={emailJobSchedule} className="mb-6">
          <input type="hidden" name="id" value={job.id} />
          <ConfirmButton
            variant="outline"
            size="sm"
            title="Email the schedule to the customer?"
            description="Sends the customer an email with their scheduled install date."
            confirmLabel="Send email"
          >
            <Send className="size-3.5" /> Email schedule to customer
          </ConfirmButton>
        </form>
      ) : null}

      </JobTabPanel>

      <JobTabPanel tab="work_order">
        {/* Edit what the crew is actually doing. Changes the work order only —
            the signed estimate is untouched. */}
        {isStaff ? (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-base">Scope</CardTitle>
            </CardHeader>
            <CardContent>
              <EditScope
                jobId={job.id}
                lines={job.line_items.map((l) => ({
                  id: l.id,
                  description: l.description ?? null,
                  room: l.room ?? null,
                  sqft: l.sqft ?? null,
                  quantity: l.quantity ?? null,
                  unit: l.unit ?? null,
                  note: (l as { note?: string | null }).note ?? null,
                  // Exclusive carpet-tile work-order editor carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                  // Hard-surface work-order editor carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
                  // Exclusive carpet-tile work-order editor order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                  // Hard-surface work-order editor order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
                  category: l.category ?? null,
                  sqft_per_box: l.sqft_per_box ?? null,
                  roll_width_ft: l.roll_width_ft ?? null,
                  order_as_roll: l.order_as_roll ?? null,
                  length_in: l.length_in ?? null,
                  width_in: l.width_in ?? null,
                  measurements: l.measurements ?? null,
                  waste_pct: l.waste_pct ?? null,
                  line_type: l.line_type ?? null,
                }))}
              />
            </CardContent>
          </Card>
        ) : null}
      </JobTabPanel>

      <JobTabPanel tab="work_order">
      {/* Work order scope */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-base">Work order — scope</CardTitle>
        </CardHeader>
        <CardContent>
          {!scope.rooms.length &&
          !scope.wholeJob.products.length &&
          !scope.wholeJob.labor.length ? (
            <p className="text-sm text-muted-foreground">
              No scope attached. Link this job to an approved estimate to pull in
              the rooms and materials.
            </p>
          ) : (
            <div className="space-y-5">
              {scope.conditions.length ? (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-950/30">
                  <div className="mb-1 text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    Conditions &amp; prep — all areas
                  </div>
                  <ul className="list-disc space-y-0.5 pl-5 text-amber-900 dark:text-amber-200">
                    {scope.conditions.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {scope.rooms.map((room) => (
                <div key={room.name} className="rounded-lg border p-3">
                  <div className="flex items-baseline justify-between gap-2 border-b pb-1">
                    <div className="font-semibold">{room.name}</div>
                    {room.sqft ? (
                      <div className="text-xs tabular-nums text-muted-foreground">
                        {Math.round(room.sqft)} sq ft
                      </div>
                    ) : null}
                  </div>
                  {room.prep.length ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {room.prep.map((p, i) => (
                        <span
                          key={i}
                          className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {room.products.length ? (
                    <div className="mt-2">
                      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Product going in
                      </div>
                      <div className="divide-y text-sm">{room.products.map(renderLine)}</div>
                    </div>
                  ) : null}
                  {room.labor.length ? (
                    <div className="mt-2">
                      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Prep &amp; labor
                      </div>
                      <div className="divide-y text-sm">{room.labor.map(renderLine)}</div>
                    </div>
                  ) : null}
                </div>
              ))}

              {scope.wholeJob.products.length || scope.wholeJob.labor.length ? (
                <div className="rounded-lg border p-3">
                  <div className="border-b pb-1 font-semibold">Whole job</div>
                  {scope.wholeJob.products.length ? (
                    <div className="mt-2">
                      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Materials
                      </div>
                      <div className="divide-y text-sm">
                        {scope.wholeJob.products.map(renderLine)}
                      </div>
                    </div>
                  ) : null}
                  {scope.wholeJob.labor.length ? (
                    <div className="mt-2">
                      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Labor &amp; prep
                      </div>
                      <div className="divide-y text-sm">
                        {scope.wholeJob.labor.map(renderLine)}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {scope.freeText ? (
                <div className="rounded-md bg-muted p-3 text-sm">
                  <div className="mb-1 font-medium">Special instructions</div>
                  <p className="whitespace-pre-wrap text-muted-foreground">{scope.freeText}</p>
                </div>
              ) : null}
            </div>
          )}

          {/* Staff work-order settings: prices + who collects the balance */}
          {isStaff ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3 text-sm">
              <form action={setJobShowPrices} className="flex items-center gap-2">
                <input type="hidden" name="job_id" value={job.id} />
                <input type="hidden" name="show" value={showPrices ? "0" : "1"} />
                <span className="text-muted-foreground">Prices on work order:</span>
                <button type="submit" className={`rounded-full px-2.5 py-1 text-xs font-medium ${showPrices ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                  {showPrices ? "Shown" : "Hidden"}
                </button>
              </form>
              <form action={setJobCollectsBalance} className="flex items-center gap-2">
                <input type="hidden" name="job_id" value={job.id} />
                <span className="text-muted-foreground">Installer collects balance:</span>
                <select
                  name="value"
                  defaultValue={job.installer_collects_balance == null ? "" : job.installer_collects_balance ? "yes" : "no"}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Default ({bizSettings.installer_collects_balance ? "yes" : "no"})</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
                <button type="submit" className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted">Set</button>
              </form>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="mb-6">
        <JobNotesCard
          jobId={id}
          notes={jobNotes}
          canEdit={isStaff}
          isCrew={profile.role === "crew"}
        />
      </div>

      </JobTabPanel>

      <JobTabPanel tab="completion">
      {/* Job completion — read-only. The crew captures the sign-off, photos and
          any on-site payment on their My Work page; this is the office's view. */}
      {canSeeSignoff ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Job completion</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5 text-sm">
            {/* Customer sign-off */}
            <div data-tour="satisfaction">
              <div className="mb-1.5 flex items-center gap-2 font-medium">
                Customer sign-off
                {satisfaction || signatures.length ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    Signed ✓
                  </span>
                ) : (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    Pending
                  </span>
                )}
              </div>
              {signoffAlertCopy ? (
                <div
                  role="alert"
                  className="mb-2 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100"
                >
                  <p className="font-semibold">{signoffAlertCopy.title}</p>
                  <p className="mt-1">{signoffAlertCopy.detail}</p>
                </div>
              ) : null}
              {satisfaction ? (
                <div className="space-y-1.5">
                  {satisfaction.payment_choice ? (
                    <p className="font-medium">{paymentChoiceLabel(satisfaction.payment_choice)}</p>
                  ) : null}
                  {satisfaction.rating ? (
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={cn(
                            "size-4",
                            n <= (satisfaction.rating ?? 0)
                              ? "fill-amber-400 text-amber-400"
                              : "text-muted",
                          )}
                        />
                      ))}
                    </div>
                  ) : null}
                  {satisfaction.comments ? (
                    <p className="text-muted-foreground">“{satisfaction.comments}”</p>
                  ) : null}
                  {satisfaction.signature ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={satisfaction.signature}
                      alt="Customer signature"
                      className="h-20 rounded border bg-white"
                    />
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {satisfaction.signed_name ? `${satisfaction.signed_name} · ` : ""}
                    {new Date(satisfaction.signed_at).toLocaleString()}
                  </p>
                </div>
              ) : signatures.length ? (
                <div className="space-y-2">
                  {signatures.map((s) => (
                    <div key={s.id} className="rounded-md border p-2">
                      {s.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.url} alt="Signature" className="h-20 bg-white" />
                      ) : null}
                      <div className="mt-1 text-xs text-muted-foreground">
                        {s.signer_name ? `Signed by ${s.signer_name} · ` : ""}
                        {formatDate(s.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  Not signed yet — the crew captures this on their{" "}
                  <span className="font-medium">My Work</span> page.
                </p>
              )}
            </div>

            {/* On-site balance (read-only) */}
            {balanceInfo ? (
              <div className="border-t pt-3">
                <div className="mb-1 font-medium">Balance</div>
                {!balanceInfo.hasInvoice ? (
                  <p className="text-muted-foreground">No invoice yet.</p>
                ) : balanceInfo.balance <= 0 ? (
                  <p className="text-emerald-700 dark:text-emerald-400">Paid in full.</p>
                ) : (
                  <p>
                    <span className="font-semibold">{formatMoney(balanceInfo.balance)}</span>{" "}
                    <span className="text-muted-foreground">
                      due — the installer can collect on site (My Work).
                    </span>
                  </p>
                )}
              </div>
            ) : null}

            {/* Completed photos (new completion uploads + legacy job files) */}
            <div className="border-t pt-3" data-tour="job-photos">
              <div className="mb-1.5 font-medium">
                Completed photos
                {jobPhotos.length + photos.length
                  ? ` (${jobPhotos.length + photos.length})`
                  : ""}
              </div>
              {jobPhotos.length + photos.length === 0 ? (
                <p className="text-muted-foreground">No completed photos yet.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {jobPhotos.map((p) =>
                    p.url ? (
                      <a
                        key={p.id}
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg border"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt={p.name} className="aspect-square w-full object-cover" />
                      </a>
                    ) : null,
                  )}
                  {photos.map((f) =>
                    f.url ? (
                      <div key={f.id} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={f.url}
                          alt={f.caption ?? "Job photo"}
                          className="aspect-square w-full rounded-lg border object-cover"
                        />
                        {isStaff ? (
                          <form action={deleteJobFile} className="absolute right-1 top-1">
                            <input type="hidden" name="id" value={f.id} />
                            <input type="hidden" name="job_id" value={job.id} />
                            <input type="hidden" name="path" value={f.path} />
                            <ConfirmButton
                              variant="destructive"
                              size="icon-xs"
                              aria-label="Delete photo"
                              title="Delete this photo?"
                              description="This permanently removes the photo from the job. This can't be undone."
                              confirmLabel="Delete photo"
                              destructive
                            >
                              <Trash2 className="size-3" />
                            </ConfirmButton>
                          </form>
                        ) : null}
                      </div>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}

      </JobTabPanel>

      <JobTabPanel tab="work_order">
      {/* Measurements & diagrams — big & clear for the installers */}
      {job.customer_id ? (
        <Card className="mb-6 border-primary/30">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle className="flex items-center gap-2 text-base">
              <Ruler className="size-4 text-primary" /> Measurements &amp; diagrams
            </CardTitle>
            <JobMeasurementUpload jobId={job.id} />
          </CardHeader>
          <CardContent>
            {job.customer_id && canTakeoffDrawing(profile.role) ? (
              <div className="mb-4 space-y-2">
                <DrawingTakeoff customerId={job.customer_id} />
                <Link
                  href={`/estimates/guided?customer=${job.customer_id}${job.service_address_id ? `&site=${job.service_address_id}` : ""}`}
                  className="text-sm font-medium text-primary underline underline-offset-2 hover:underline"
                >
                  Open the estimate. Saved rooms and notes are on it.
                </Link>
              </div>
            ) : null}
            {measureDocs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No measurement diagram yet. Snap a photo of the field measurements
                or attach the salesperson&apos;s drawing so the crew can see it.
              </p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {measureDocs.map((d) => {
                    const img = (d.mime ?? "").startsWith("image/");
                    return (
                      <a
                        key={d.id}
                        href={d.url ?? "#"}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg border transition-colors hover:border-primary"
                      >
                        {img && d.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={d.url}
                            alt={d.name}
                            className="max-h-[28rem] w-full bg-muted object-contain"
                          />
                        ) : (
                          <div className="flex items-center gap-2 p-6 text-sm">
                            <FileText className="size-6 text-muted-foreground" />
                            Open {d.name}
                          </div>
                        )}
                        <div className="border-t px-3 py-2 text-xs font-medium">
                          {d.name}
                        </div>
                      </a>
                    );
                  })}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Tap a diagram to open it full-size.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      </JobTabPanel>

      <JobTabPanel tab="warehouse">
      {/* Site address — for accounts with multiple properties */}
      {isStaff && serviceAddresses.length > 0 ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Site address</CardTitle>
          </CardHeader>
          <CardContent>
            <JobSite
              jobId={job.id}
              addresses={serviceAddresses.map((a) => ({
                id: a.id,
                label: a.label || formatServiceAddress(a) || "Job site",
              }))}
              currentId={job.service_address_id ?? null}
              currentSite={siteParts.length ? siteParts.join(" · ") : null}
              looseSite={
                job.site_street && !job.service_address_id
                  ? {
                      street: job.site_street,
                      city: job.site_city ?? "",
                      state: job.site_state ?? "",
                      zip: job.site_zip ?? "",
                    }
                  : null
              }
            />
          </CardContent>
        </Card>
      ) : null}

      {/* Cash-and-carry / pickup: send to the warehouse to cut & stage (no
          install date, so it doesn't auto-submit) */}
      {isStaff &&
      orderMaySendToWarehouse &&
      (job.delivery_type === "cash_carry" ||
        job.delivery_type === "installer_pickup") &&
      !job.warehouse_submitted_at ? (
        <Card className="mb-6 border-amber-300 dark:border-amber-900/60">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="text-sm">
              <div className="font-medium">Cash &amp; carry / pickup</div>
              <div className="text-muted-foreground">
                Send this to the warehouse to be cut &amp; staged for pickup.
              </div>
            </div>
            <form action={submitJobToWarehouse}>
              <input type="hidden" name="job_id" value={job.id} />
              <ConfirmButton
                size="sm"
                title="Send this job to the warehouse?"
                description="Pushes the job into the warehouse queue to be cut & staged for pickup."
                confirmLabel="Send to warehouse"
              >
                Send to warehouse
              </ConfirmButton>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {canSignExtra ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Extra work</CardTitle>
          </CardHeader>
          <CardContent>
            <JobExtraForm jobId={id} extras={jobExtras} />
          </CardContent>
        </Card>
      ) : null}

      {canAssignWarehouse && (ticketRolls.length > 0 || stageableRolls.length > 0) ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Rolls on this job</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {ticketRolls.length ? (
              <ul className="space-y-1">
                {ticketRolls.map((roll) => (
                  <li key={roll.id}>
                    {roll.productName}
                    {roll.rollNumber ? ` · roll ${roll.rollNumber}` : ""}
                    {roll.dyeLot ? ` · lot ${roll.dyeLot}` : " · no dye lot"}
                    {` · ${roll.qty} ${roll.unit}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No roll is staged for this job yet.</p>
            )}
            {stageableRolls.length ? (
              <form action={assignRollToJob} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="job_id" value={id} />
                <label className="text-xs text-muted-foreground">
                  Put a roll on the work order
                  <select name="roll_id" className="mt-1 block h-9 max-w-md rounded-md border bg-background px-2 text-sm">
                    {stageableRolls.map((roll) => (
                      <option key={roll.id} value={roll.id}>{roll.label}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="h-9 rounded-md border px-3 text-sm">Stage on this job</button>
              </form>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Warehouse — who preps/stages this job (office/admin) */}
      {canAssignWarehouse ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Warehouse prep</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {job.warehouse_ready_at
                ? `Staged & ready${job.staging_location ? ` at ${job.staging_location}` : ""}.`
                : job.warehouse_accepted_at
                  ? "Accepted — being staged."
                  : job.warehouse_submitted_at
                    ? "Submitted to the warehouse — awaiting acceptance."
                    : linkedOrder && !orderMaySendToWarehouse
                      ? customerOrderStagingBlockMessage({
                          status: linkedOrder.status,
                          stockStatus: linkedOrder.stock_status,
                        })
                      : "Not sent yet. Sends automatically once the install is scheduled, or start prep now."}
            </p>
            {!job.warehouse_submitted_at && orderMaySendToWarehouse ? (
              <form action={submitJobToWarehouse}>
                <input type="hidden" name="job_id" value={job.id} />
                <ConfirmButton
                  size="sm"
                  title="Send this job to the warehouse now?"
                  description="Starts warehouse prep — the job enters the queue to be cut & staged."
                  confirmLabel="Send to warehouse"
                >
                  <Warehouse className="size-4" /> Send to warehouse now
                </ConfirmButton>
              </form>
            ) : null}
            {warehouseUsers.length > 0 ? (
              <form action={assignWarehousePerson} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="job_id" value={job.id} />
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Assigned warehouse person
                  </label>
                  <select
                    name="warehouse_person_id"
                    defaultValue={job.warehouse_assigned_to ?? ""}
                    className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                  >
                    <option value="">— Anyone —</option>
                    {warehouseUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" size="sm" variant="outline">
                  {job.warehouse_assigned_to ? "Reassign" : "Assign"}
                </Button>
              </form>
            ) : (
              <p className="text-xs text-muted-foreground">
                No warehouse logins yet — add one under Settings → Team.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Materials & sourcing (stock vs special-order) — staff only */}
      {jobMaterials ? <JobMaterialsCard data={jobMaterials} /> : null}

      </JobTabPanel>

      <JobTabPanel tab="money">
      {/* Crew pay (real subcontractor labor cost) — staff only */}
      {isStaff ? <JobLaborCard jobId={id} rows={jobLabor} crew={jobCrew} /> : null}

      {/* Profitability — estimated vs actual (owner/admin only) */}
      {costAnalysis ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">
              Profitability — estimated vs actual
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!costAnalysis.hasEstimateCosts ? (
              <p className="text-sm text-muted-foreground">
                No costs were entered on the estimate, so there&apos;s nothing to
                compare yet. Add material/labor costs in the wizard to track
                margin here.
              </p>
            ) : null}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-0 text-sm">
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Metric</th>
                    <th className="px-3 py-2 text-right">Estimated</th>
                    <th className="px-3 py-2 text-right">Actual</th>
                    <th className="px-3 py-2 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  <tr>
                    <td className="px-3 py-2">Revenue</td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estRevenue)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualRevenue)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(
                        costAnalysis.actualRevenue - costAnalysis.estRevenue,
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2">Material cost</td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estMaterial)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualMaterial)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(
                        costAnalysis.actualMaterial - costAnalysis.estMaterial,
                      )}
                    </td>
                  </tr>
                  {/* Labor and other cost are SEPARATE rows. They used to be
                      one row that showed logged expenses against ESTIMATED
                      LABOR — comparing two unrelated things — while the real
                      actual labor was computed, returned, and never displayed.
                      The rows therefore didn't add up to the Total cost line
                      beneath them: a job with $4,200 of subcontractor payouts
                      and $300 of expenses showed "$300" against a total that
                      included all $4,500, and reported labor as $3,700 UNDER
                      estimate when it was $200 over. */}
                  <tr>
                    <td className="px-3 py-2">Labor cost</td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estLabor)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualLabor)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(
                        costAnalysis.actualLabor - costAnalysis.estLabor,
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2">
                      Other cost
                      <span className="ml-1 text-xs text-muted-foreground">
                        expenses logged to this job
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      —
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualExpense)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(costAnalysis.actualExpense)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2">
                      On the bill
                      <span className="ml-1 text-xs text-muted-foreground">
                        gas, car allowance, and commission — included in revenue
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estOverhead)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualOverhead)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(
                        costAnalysis.actualOverhead - costAnalysis.estOverhead,
                      )}
                    </td>
                  </tr>
                  <tr className="font-medium">
                    <td className="px-3 py-2">Total cost</td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estCost)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualCost)}
                    </td>
                    <td
                      className={
                        costAnalysis.costVariance > 0
                          ? "px-3 py-2 text-right text-destructive"
                          : "px-3 py-2 text-right text-emerald-600"
                      }
                    >
                      {costAnalysis.costVariance > 0 ? "+" : ""}
                      {formatMoney(costAnalysis.costVariance)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2">Profit</td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.estProfit)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatMoney(costAnalysis.actualProfit)}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatMoney(
                        costAnalysis.actualProfit - costAnalysis.estProfit,
                      )}
                    </td>
                  </tr>
                  <tr className="font-semibold">
                    <td className="px-3 py-2">Margin</td>
                    <td className="px-3 py-2 text-right">
                      {costAnalysis.estMargin.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right">
                      {costAnalysis.actualMargin.toFixed(1)}%
                    </td>
                    <td
                      className={
                        costAnalysis.marginDelta < 0
                          ? "px-3 py-2 text-right text-destructive"
                          : "px-3 py-2 text-right text-emerald-600"
                      }
                    >
                      {costAnalysis.marginDelta >= 0 ? "+" : ""}
                      {costAnalysis.marginDelta.toFixed(1)} pts
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {costAnalysis.draftPoMaterial > 0 ? (
              <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                <span className="font-semibold">
                  {formatMoney(costAnalysis.draftPoMaterial)} in material is
                  still on draft purchase orders
                </span>{" "}
                and isn&apos;t counted as cost yet — so this job&apos;s margin
                reads high. Mark those POs <strong>Ordered</strong> (on the
                Purchasing tab) to fold the real material cost into these
                numbers.
              </p>
            ) : null}
            <p className="mt-2 text-xs text-muted-foreground">
              Estimated revenue = the price the customer approved (after any
              discount). Actual revenue = what we&apos;ve actually invoiced on
              this job (falls back to the sold price until it&apos;s billed).
              Actual material = ordered/received purchase orders on this
              estimate; actual labor/other = expenses logged to this job.
            </p>
          </CardContent>
        </Card>
      ) : null}

      </JobTabPanel>

      <JobTabPanel tab="manage">
      {/* Staff editing */}
      {isStaff ? (
        <>
          <Card className="mb-6">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">Job board</CardTitle>
              {job.open_for_claim ? (
                <form action={unpostJobFromBoard}>
                  <input type="hidden" name="id" value={job.id} />
                  <Button type="submit" variant="outline" size="sm">
                    Remove from board
                  </Button>
                </form>
              ) : (
                <form action={postJobToBoard}>
                  <input type="hidden" name="id" value={job.id} />
                  <Button type="submit" size="sm">
                    <Megaphone className="size-3.5" /> Post to board
                  </Button>
                </form>
              )}
            </CardHeader>
            <CardContent>
              {applicants.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {job.open_for_claim
                    ? "On the job board — waiting for an installer to claim it."
                    : job.assigned_to
                      ? "Assigned. Post it only if you need to reopen it for claims."
                      : "Not on the board. Post it so installers can claim it — or assign someone directly."}
                </p>
              ) : (
                <ul className="divide-y text-sm">
                  {applicants.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <span className="font-medium">{a.installer_name}</span>
                      {job.assigned_to === a.installer_id ? (
                        <span className="text-xs font-medium text-green-600">
                          Approved ✓
                        </span>
                      ) : (
                        <form action={assignInstaller}>
                          <input type="hidden" name="job_id" value={job.id} />
                          <input
                            type="hidden"
                            name="installer_id"
                            value={a.installer_id}
                          />
                          <ConfirmButton
                            size="sm"
                            title={`Assign ${a.installer_name} to this job?`}
                            description="Approves their claim and makes them the assigned installer for this job."
                            confirmLabel="Assign installer"
                          >
                            Approve claim
                          </ConfirmButton>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Schedule &amp; details</CardTitle>
            </CardHeader>
            <CardContent>
              <JobForm job={job} />
            </CardContent>
          </Card>

          <div className="mt-4 flex items-center justify-between">
            {job.estimate_id ? (
              <Link
                href={`/estimates/${job.estimate_id}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                View source estimate
              </Link>
            ) : (
              <span />
            )}
            <form action={deleteJob}>
              <input type="hidden" name="id" value={job.id} />
              <input type="hidden" name="customer_id" value={job.customer_id} />
              <ConfirmButton
                variant="destructive"
                size="sm"
                title={`Delete "${job.title || "this job"}"?`}
                description="This removes a bare draft job only. Invoices, payments, labor, installer bills, and received material stay on the books."
                confirmLabel="Delete job"
                destructive
              >
                <Trash2 className="size-3.5" /> Delete job
              </ConfirmButton>
            </form>
          </div>
        </>
      ) : null}
      </JobTabPanel>

      </JobTabs>
    </div>
    </>
  );
}

async function MaterialNoticeSlot({
  jobId,
  jobTitle,
  customerId,
  ready,
  salespersonId,
  accountOwnerId,
  jobOwnerId,
  viewerId,
  viewerRole,
}: {
  jobId: string;
  jobTitle: string | null;
  customerId: string;
  ready: boolean;
  salespersonId: string | null;
  accountOwnerId: string | null;
  jobOwnerId: string | null;
  viewerId: string;
  viewerRole: string;
}) {
  const signals = await materialSignalsForCustomer(customerId);
  const signal = signals.get(jobId);
  if (!ready && !signal?.notice && !signal?.issue) return null;
  return (
    <div className="mb-4">
      <MaterialNoticeCard
        jobId={jobId}
        jobTitle={jobTitle}
        ready={ready}
        decision={signal?.notice ?? null}
        issue={signal?.issue ?? null}
        issueDetail={signal?.issueDetail ?? null}
        canDecide={canDecideMaterialNotice(
          { id: viewerId, role: viewerRole },
          { salespersonId, accountOwnerId, jobOwnerId },
        )}
      />
    </div>
  );
}
