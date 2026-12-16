import type { Metadata } from "next";
import { jobHeading, jobIdentityLine } from "@/lib/job-label";
import { redirect } from "next/navigation";
import { MapPin, CalendarDays, HardHat, ChevronDown, Archive } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { BallWatch } from "@/components/ball-watch";
import { PageHeader } from "@/components/page-header";
import { IncomingDeliveries, type IncomingPo } from "./incoming-deliveries";
import { listIncomingPos } from "./receiving-actions";
import { WarehouseNotes } from "./warehouse-notes";
import { listWarehouseNotes } from "@/app/(app)/jobs/[id]/note-actions";
import { SegmentedField } from "@/components/ui/segmented-field";
import { requireProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";
import { listWarehouseBoard } from "@/lib/data/jobs";
import { WorkQueueBar, WorkQueuePager } from "@/components/work-queue-bar";
import { parseListPage, resultCountLabel } from "@/lib/work-queues";
import { QUEUE_LIST_UNAVAILABLE, queueFailureMessage } from "@/lib/ops-scale";
import { listWorkflowStages } from "@/lib/data/workflow";
import { FlowPositionBadge } from "@/components/flow-position-badge";
import { newRemnants, reorderAlertsFor } from "@/lib/data/stock-rolls";
import { getJobMaterials } from "@/lib/data/job-materials";
import { listWarehouseStockCheckOrders, getWarehouseCatalogFacts } from "@/lib/data/orders";
import { reportOrderStock } from "../orders/actions";
import { CutList } from "@/components/cut-list";
import { DateNeeded } from "@/components/date-needed";
import { cutsTotalSqYd } from "@/lib/order-cuts";
import { billedQtyToSqft, normalizeUnit, unitIsSqyd } from "@/lib/units";
import { hardSurfaceAreaCartonCount, lineSkipsAreaCartonMath, lineUsesAreaCartonMath } from "@/lib/estimate-calc";
import { PAD_ROLL_SQYD, padRollCount } from "@/lib/job-scope";
import { computeMaterialTakeoff } from "@/lib/flooring-knowledge";
import {
  JOB_DELIVERY_LABELS,
  WAREHOUSE_STATUS_LABELS,
  WAREHOUSE_STATUS_ORDER,
  ORDER_STOCK_LABELS,
  type JobDeliveryType,
} from "@/lib/types";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  WAREHOUSE_ACTION_IN_STOCK,
  WAREHOUSE_ACTION_OUT,
  WAREHOUSE_ACTION_PARTIAL,
  WAREHOUSE_ORDER_QUEUE_HINT,
  WAREHOUSE_STOCK_SECTION,
  orderDisplayNumber,
} from "@/lib/order-warehouse-gates";
import {
  setWarehouseStatus,
  setDeliveryType,
  reportMaterialIssue,
} from "../jobs/actions";
import { WarehouseJobActions } from "./warehouse-job-actions";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { getOrgSettings } from "@/lib/data/org";
import { StagingSheetDoc } from "./staging-sheet-doc";
import { WarehousePrintProvider, PrintStagingButton } from "./warehouse-print";

export const metadata: Metadata = { title: "Warehouse" };

const DELIVERY_BANNER: Record<JobDeliveryType, string> = {
  cash_carry: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  deliver: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  installer_pickup:
    "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  deliver_acclimate:
    "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200",
};

// Post-staging delivery steps (accept → staged is handled by the lifecycle
// component; these track getting it out the door).
const DELIVERY_STEPS = WAREHOUSE_STATUS_ORDER.filter(
  (s) => s !== "pending" && s !== "staged",
);

const fieldClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function WarehousePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; view?: string; page?: string; deliveries?: string; received?: string }>;
}) {
  const profile = await requireProfile();
  if (
    profile.role !== "warehouse" &&
    profile.role !== "admin" &&
    profile.role !== "office"
  ) {
    redirect("/");
  }

  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const section = sp.view === "staged" ? "staged" : "active";

  // Viewer is authorized above → read this page with the service role so the
  // warehouse sees prep detail (stock levels, pull-vs-order, POs), which the
  // warehouse role's own RLS can't reach. The board itself is one database page.
  const wh = createAdminClient();
  let listError: string | null = null;
  let board: Awaited<ReturnType<typeof listWarehouseBoard>> = {
    rows: [],
    total: 0,
    page: 1,
    pageSize: 40,
  };
  try {
    board = await listWarehouseBoard({
      db: wh,
      section,
      search: q,
      page: parseListPage(sp.page),
    });
  } catch (error) {
    listError = queueFailureMessage(error);
  }
  const jobsRaw = board.rows;
  const [
    flowStages,
    remnantsToShelve,
    sourcedArr,
    org,
    stockChecks,
    incomingResult,
    warehouseNotes,
  ] = await Promise.all([
    listWorkflowStages(),
    newRemnants(wh),
    Promise.all(jobsRaw.map((j) => getJobMaterials(j.id, wh))),
    getOrgSettings(),
    listWarehouseStockCheckOrders(wh),
    Promise.all([
      listIncomingPos(parseListPage(sp.deliveries), "ordered"),
      listIncomingPos(parseListPage(sp.received), "received"),
    ]).then(
      (pair) => ({ pair, error: null as string | null }),
      (error: unknown) => ({ pair: null, error: queueFailureMessage(error) }),
    ),
    listWarehouseNotes(),
  ]);
  // The real sourcing (pull-from-stock vs order, with cut sizes) per job.
  const sourced = new Map(jobsRaw.map((j, i) => [j.id, sourcedArr[i]]));
  const stagedSet = new Set(["staged", "out_for_delivery", "delivered", "picked_up"]);
  const jobs = jobsRaw;
  const cutOf = (m: { lengthIn: number | null; widthIn: number | null }) => {
    const ft = (t: number | null) => {
      const v = Number(t) || 0;
      if (v <= 0) return "";
      const f = Math.floor(v / 12);
      const inch = Math.round(v % 12);
      return inch ? `${f}' ${inch}"` : `${f}'`;
    };
    return m.lengthIn && m.widthIn ? `✂ ${ft(m.widthIn)} × ${ft(m.lengthIn)}` : "";
  };
  // What we actually have of each ordered product, so "in stock?" is answered
  // from the shelf count rather than from memory. Operational catalog facts only.
  const orderedProductIds = stockChecks.flatMap((o) =>
    (o.items ?? []).map((i) => i.product_id ?? ""),
  );
  const [orderStock, remnantAlerts] = await Promise.all([
    getWarehouseCatalogFacts(orderedProductIds, wh),
    reorderAlertsFor(orderedProductIds, wh),
  ]);

  // Purchase orders the warehouse should be expecting. Ordered and received
  // are separate pages so a long received history cannot hide open orders.
  const emptyIncoming = { rows: [] as IncomingPo[], total: 0, page: 1, pageSize: 40 };
  const incomingError = incomingResult.error;
  const [orderedIncoming, receivedIncoming] = incomingResult.pair ?? [
    emptyIncoming,
    emptyIncoming,
  ];
  const incoming: IncomingPo[] = [...orderedIncoming.rows, ...receivedIncoming.rows];

  // One print-ready staging sheet per job (hidden until its button is clicked).
  const sheets = jobs.map((j) => ({
    id: j.id,
    node: (
      <StagingSheetDoc
        org={org}
        job={j}
        lines={sourced.get(j.id)?.lines ?? []}
        shopNotes={warehouseNotes.filter((n) => n.job_id === j.id)}
      />
    ),
  }));

  // Staged jobs are done with prep → move them to the searchable archive; the
  // active queue only shows what still needs prepping / staging.
  const renderCard = (j: (typeof jobs)[number]) => {
    const site = [j.site_street, j.site_city, j.site_state]
      .filter(Boolean)
      .join(", ");
    const timeframe = j.scheduled_date
      ? j.scheduled_end && j.scheduled_end !== j.scheduled_date
        ? `${formatDate(j.scheduled_date)} – ${formatDate(j.scheduled_end)}`
        : formatDate(j.scheduled_date)
      : "Not scheduled";
    return (
      <Card key={j.id} data-tour="warehouse-queue">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-base">
                {jobHeading(j, j.customer_name)}
              </CardTitle>
              {/* Which of their addresses this pull is for — the part that tells
                  two jobs on one account apart on the staging bench. */}
              {jobIdentityLine(j, j.customer_name) ? (
                <div className="truncate text-sm font-medium text-violet-700 dark:text-violet-300">
                  {jobIdentityLine(j, j.customer_name)}
                </div>
              ) : null}
              <div className="mt-1">
                <FlowPositionBadge
                  stage={flowStages.find((s) => s.id === j.customer_stage_id) ?? null}
                  stages={flowStages}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              {stagedSet.has(j.warehouse_status) ? (
                <span className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">STAGED / READY</span>
              ) : j.warehouse_submitted_at ? (
                <span className="rounded-md bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">READY TO STAGE</span>
              ) : (
                <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">Not sent yet</span>
              )}
              {sourced.get(j.id)?.materialsArrived ? (
                <span className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                  Materials in ✓
                </span>
              ) : null}
              <span data-tour="staging-sheet">
                <PrintStagingButton id={j.id} />
              </span>
              <span
                className={cn(
                  "rounded-md px-2.5 py-1 text-sm font-semibold",
                  DELIVERY_BANNER[j.delivery_type],
                )}
              >
                {JOB_DELIVERY_LABELS[j.delivery_type]}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <CalendarDays className="size-4" />
              {timeframe}
            </span>
            <span className="flex items-center gap-1.5">
              <HardHat className="size-4" />
              {j.crew_name ?? "Installer not assigned"}
            </span>
            {site ? (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-4" />
                {site}
              </span>
            ) : null}
            {j.staging_location ? (
              <span className="flex items-center gap-1.5">
                <Archive className="size-4" />
                Staged at {j.staging_location}
              </span>
            ) : null}
          </div>
        </CardHeader>
        <details className="group border-t">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-6 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            Materials, prep &amp; delivery
          </summary>
          <CardContent className="space-y-4">
            {/* Materials — split by how we source them */}
            {(() => {
              const lines = sourced.get(j.id)?.lines ?? [];
              const pull = lines.filter((l) => l.resolvedSource === "stock");
              const order = lines.filter((l) => l.resolvedSource === "order");
              if (!lines.length) {
                return <p className="text-sm text-muted-foreground">No material list linked to this job.</p>;
              }
              const group = (title: string, cls: string, items: typeof lines) =>
                items.length ? (
                  <div>
                    <div className={cn("mb-1 text-xs font-bold uppercase tracking-wide", cls)}>{title}</div>
                    <ul className="text-sm">
                      {items.map((m) => {
                        const cartonLine = {
                          description: m.description || m.productName,
                          category: m.category,
                          unit: m.unit,
                          sqft_per_box: m.sqftPerBox,
                          roll_width_ft: m.rollWidthFt,
                          order_as_roll: m.orderAsRoll,
                          quantity: m.qty,
                        };
                        // Exclusive carpet-tile warehouse queue carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                        // Hard-surface warehouse queue carton count from sq ft ÷ coverage is the pull, not leftover taped sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
                        const cartons = hardSurfaceAreaCartonCount(cartonLine, m.qty);
                        const skipCarton = lineSkipsAreaCartonMath({
                          description: m.description || m.productName,
                          unit: m.unit,
                        });
                        const showCartonWarn = lineUsesAreaCartonMath(cartonLine);
                        const unitKey = normalizeUnit(m.unit);
                        // Exclusive carpet-tile warehouse queue pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                        // Hard-surface warehouse queue pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
                        const warehouseQueuePadTakeoff =
                          m.category === "underlayment" && m.unit !== "sheet"
                            ? computeMaterialTakeoff({
                                family: "other",
                                measuredSqft:
                                  billedQtyToSqft(m.qty, unitKey === "sqyd" ? "sqyd" : "sqft") ?? 0,
                                wasteAlreadyInQuantity: true,
                                sqftPerBox: Number(m.sqftPerBox) > 0 ? Number(m.sqftPerBox) : null,
                                billingUnit: unitKey === "sqyd" ? "sqyd" : "sqft",
                                takeoffLabel: "Carpet pad",
                              })
                            : null;
                        // Exclusive carpet-tile warehouse queue order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                        // Underlayment warehouse queue order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll.
                        const padRolls = padRollCount(m.category, m.qty, unitKey);
                        const cartonArea =
                          billedQtyToSqft(m.qty, unitKey === "sqyd" ? "sqyd" : "sqft") ?? m.qty;
                        const qtyMain = cartons
                          ? `${cartons} carton${cartons === 1 ? "" : "s"}`
                          : warehouseQueuePadTakeoff?.cartons
                            ? `${warehouseQueuePadTakeoff.cartons.cartonCount} carton${warehouseQueuePadTakeoff.cartons.cartonCount === 1 ? "" : "s"}`
                            : padRolls
                              ? `${padRolls} roll${padRolls === 1 ? "" : "s"}`
                              : m.qty > 0
                                ? `${Math.round(m.qty * 100) / 100} ${m.unit || ""}`.trim()
                                : "";
                        const qtySub = cartons
                          ? `${Math.round(cartonArea * 100) / 100} sq ft ÷ ${m.sqftPerBox}/box`
                          : warehouseQueuePadTakeoff?.cartons
                            ? `${Math.round(cartonArea * 100) / 100} sq ft ÷ ${m.sqftPerBox}/box`
                            : padRolls && unitKey === "sqyd"
                              ? `${Math.round(m.qty * 100) / 100} sq yd ÷ ${PAD_ROLL_SQYD}/roll`
                              : skipCarton
                                ? ""
                                : showCartonWarn
                                  ? "⚠ set sq ft/box"
                                  : "";
                        return (
                        <li key={m.lineId} className="flex flex-wrap items-baseline justify-between gap-x-2 py-0.5">
                          <span className="min-w-0">
                            {m.room ? `${m.room} — ` : ""}
                            {m.productName || m.description || "Material"}
                            {cutOf(m) ? <span className="ml-1 rounded bg-blue-100 px-1.5 text-xs font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">{cutOf(m)}</span> : null}
                            {m.resolvedSource === "order" && m.supplier ? <span className="ml-1 text-xs text-muted-foreground">· {m.supplier}</span> : null}
                            {m.status === "arrived" ? <span className="ml-1 rounded bg-emerald-100 px-1.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">✓ arrived</span> : null}
                          </span>
                          <span className="shrink-0 text-right font-medium tabular-nums">
                            {qtyMain}
                            {qtySub ? (
                              <span className="block text-xs font-normal text-muted-foreground">
                                {qtySub}
                              </span>
                            ) : null}
                          </span>
                        </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null;
              return (
                <div className="space-y-3">
                  {group("Pull from stock", "text-amber-600", pull)}
                  {group("Order in", "text-blue-600", order)}
                </div>
              );
            })()}

            {/* Staging / crew notes (e.g. carry-over "what to stage") */}
            {j.notes ? (
              <div className="rounded-md border border-amber-200 bg-amber-50/60 p-2 dark:border-amber-900/50 dark:bg-amber-950/20">
                <div className="mb-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  Staging notes
                </div>
                <p className="whitespace-pre-line text-sm text-muted-foreground">
                  {j.notes}
                </p>
              </div>
            ) : null}

            {/* Warehouse lifecycle: accept (with acknowledgment) → staged */}
            <div data-tour="stage-materials">
              {j.warehouse_assignee_name ? (
                <div className="mb-1.5 text-xs text-muted-foreground">
                  Warehouse: {j.warehouse_assignee_name}
                </div>
              ) : null}
              <WarehouseJobActions
                job={{
                  id: j.id,
                  warehouse_submitted_at: j.warehouse_submitted_at,
                  warehouse_accepted_at: j.warehouse_accepted_at,
                  warehouse_ready_at: j.warehouse_ready_at,
                  staging_location: j.staging_location,
                  warehouse_assignee_name: j.warehouse_assignee_name,
                }}
              />
            </div>

            {/* Delivery progress — only once it's staged & ready */}
            {j.warehouse_ready_at ? (
              <div>
                <div className="mb-2 text-sm font-medium">
                  Delivery: {WAREHOUSE_STATUS_LABELS[j.warehouse_status]}
                </div>
                <div className="flex flex-wrap gap-2">
                  {DELIVERY_STEPS.map((s) => {
                    const current = j.warehouse_status === s;
                    return (
                      <form key={s} action={setWarehouseStatus}>
                        <input type="hidden" name="id" value={j.id} />
                        <input
                          type="hidden"
                          name="warehouse_status"
                          value={s}
                        />
                        <ConfirmButton
                          size="lg"
                          variant={current ? "default" : "outline"}
                          disabled={current}
                          title={`Mark "${j.customer_name ?? "this job"}" as ${WAREHOUSE_STATUS_LABELS[s]}?`}
                          description={
                            s === "delivered"
                              ? "This emails the customer that their materials were delivered."
                              : `Sets this job's delivery status to "${WAREHOUSE_STATUS_LABELS[s]}".`
                          }
                          confirmLabel={WAREHOUSE_STATUS_LABELS[s]}
                        >
                          {WAREHOUSE_STATUS_LABELS[s]}
                        </ConfirmButton>
                      </form>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Delivery type override */}
            <form
              action={setDeliveryType}
              className="flex items-center gap-2 border-t pt-3"
            >
              <input type="hidden" name="id" value={j.id} />
              <span className="text-sm text-muted-foreground">
                Delivery:
              </span>
              <SegmentedField
                size="sm"
                name="delivery_type"
                defaultValue={j.delivery_type}
                options={(Object.keys(JOB_DELIVERY_LABELS) as JobDeliveryType[]).map(
                  (d) => ({ value: d, label: JOB_DELIVERY_LABELS[d] }),
                )}
              />
              <Button type="submit" variant="outline" size="sm">
                Update
              </Button>
            </form>

            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Report missing or damaged material
              </summary>
              <form
                action={reportMaterialIssue}
                className="mt-2 flex flex-wrap gap-2"
              >
                <input type="hidden" name="id" value={j.id} />
                <select name="kind" required className={fieldClass} defaultValue="missing">
                  <option value="missing">Missing</option>
                  <option value="damaged">Damaged</option>
                </select>
                <input
                  name="note"
                  required
                  placeholder="What is missing or damaged?"
                  className={cn(fieldClass, "min-w-48 flex-1")}
                />
                <Button type="submit" variant="destructive" size="sm">
                  Alert the team
                </Button>
              </form>
            </details>
          </CardContent>
        </details>
      </Card>
    );
  };

  const warehouseHref = (nextView: "active" | "staged", page = 1) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (nextView === "staged") params.set("view", "staged");
    if (page > 1) params.set("page", String(page));
    if (orderedIncoming.page > 1) params.set("deliveries", String(orderedIncoming.page));
    if (receivedIncoming.page > 1) params.set("received", String(receivedIncoming.page));
    const qs = params.toString();
    return qs ? `/warehouse?${qs}` : "/warehouse";
  };
  const incomingHref = (next: { deliveries?: number; received?: number }) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (section === "staged") params.set("view", "staged");
    if (board.page > 1) params.set("page", String(board.page));
    const deliveries = next.deliveries ?? orderedIncoming.page;
    const receivedPage = next.received ?? receivedIncoming.page;
    if (deliveries > 1) params.set("deliveries", String(deliveries));
    if (receivedPage > 1) params.set("received", String(receivedPage));
    const qs = params.toString();
    return qs ? `/warehouse?${qs}` : "/warehouse";
  };
  const pages = Math.max(1, Math.ceil(board.total / board.pageSize));

  return (
    <WarehousePrintProvider sheets={sheets}>
      <RealtimeRefresh table="jobs" />
      <RealtimeRefresh table="orders" />
      <PageHeader
        title="Warehouse"
        description="What's on order, what's landed, and what to prep for upcoming jobs."
      />
      <div className="print:hidden">
        <BallWatch />
      </div>
      <div className="mb-4 flex flex-wrap gap-4 text-sm print:hidden">
        <Link href="/warehouse/morning" className="font-medium text-primary hover:underline">
          Tomorrow&apos;s sheet
        </Link>
        <Link href="/warehouse/scan" className="font-medium text-primary hover:underline">
          Scan a roll
        </Link>
        <Link href="/warehouse/tags" className="font-medium text-primary hover:underline">
          Print roll tags
        </Link>
      </div>

      <WorkQueueBar
        action="/warehouse"
        query={q}
        placeholder="Search customer, address, or job"
        hidden={section === "staged" ? [{ name: "view", value: "staged" }] : []}
        chips={[
          { href: warehouseHref("active"), label: "Needs prep", active: section === "active" },
          { href: warehouseHref("staged"), label: "Staged", active: section === "staged" },
        ]}
        countLabel={
          listError
            ? listError
            : resultCountLabel(jobs.length, board.total, "job")
        }
      />

      {/* Customer-submitted orders — stock check before owner approval. */}
      {stockChecks.length > 0 ? (
        <div className="mb-6 space-y-2">
          <h2 className="text-sm font-semibold">
            {WAREHOUSE_STOCK_SECTION} ({stockChecks.length})
          </h2>
          {stockChecks.map((o) => (
            <Card key={o.id} className="border-blue-300 dark:border-blue-900/60">
              <CardContent className="space-y-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-sm font-medium">
                    {orderDisplayNumber(o.id)}
                    <span className="ml-2">
                      {o.customer_name || o.contact_name || "Order"}
                    </span>
                    {o.contact_phone ? (
                      <span className="ml-1 font-normal text-muted-foreground">
                        · {o.contact_phone}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                    {o.stock_status === "unknown"
                      ? WAREHOUSE_ORDER_QUEUE_HINT.stockCheckNeeded
                      : ORDER_STOCK_LABELS[o.stock_status]}
                  </span>
                </div>
                <DateNeeded date={o.date_needed} />
                <ul className="space-y-2">
                  {(o.items ?? []).map((it) => {
                    const s = it.product_id ? orderStock.get(it.product_id) : undefined;
                    const avail = s
                      ? Math.round((s.on_hand - s.reserved) * 100) / 100
                      : null;
                    const remnantItems = it.product_id
                      ? remnantAlerts[it.product_id]?.items ?? []
                      : [];
                    // Exclusive carpet-tile warehouse customer-order on-hand mixed-product SUM is not the order — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
                    // Hard-surface warehouse customer-order leftover planted on-hand mixed-product SUM stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage.
                    const remnantUnits = remnantItems.map((i) => (i.unit || "").trim());
                    const mixedRemnant = new Set(remnantUnits).size > 1;
                    const needed = cutsTotalSqYd(it) ?? it.quantity ?? null;
                    const comparable =
                      avail != null && needed != null && unitIsSqyd(s?.unit);
                    const product = [it.description, s?.name].filter(Boolean)[0] || "Item";
                    const manufacturer = s?.manufacturer || null;
                    const style = it.style || s?.style || null;
                    const color = it.color || s?.color || null;
                    const sku = s?.sku || null;
                    return (
                      <li key={it.id} className="rounded-md border p-2 text-sm">
                        <div className="font-medium">{product}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {[
                            manufacturer ? `Manufacturer: ${manufacturer}` : null,
                            style ? `Style: ${style}` : null,
                            color ? `Color: ${color}` : null,
                            sku ? `SKU: ${sku}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        {/* Exclusive carpet-tile warehouse customer-order qty from cuts is the order, not leftover planted quantity — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
                        {/* Hard-surface warehouse customer-order leftover planted Qty stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage. */}
                        {cutsTotalSqYd(it) == null && it.quantity ? (
                          <div className="text-xs">
                            Qty {it.quantity} {it.unit}
                          </div>
                        ) : null}
                        {s ? (
                          <div className="mt-0.5 text-xs">
                            <span
                              className={
                                avail && avail > 0
                                  ? "font-medium text-emerald-600"
                                  : "font-medium text-destructive"
                              }
                            >
                              {avail && avail > 0
                                ? mixedRemnant ? (remnantItems.length > 1 ? `stock across ${remnantItems.length} pieces` : "stock as a remnant/roll") : `${avail} ${s.unit} on hand`
                                : "none on hand"}
                            </span>
                            {comparable ? (
                              <span
                                className={
                                  (avail as number) >= (needed as number)
                                    ? " text-muted-foreground"
                                    : " font-medium text-destructive"
                                }
                              >
                                {" · needs "}
                                {needed} sq yd
                                {(avail as number) >= (needed as number)
                                  ? " — covered"
                                  : " — SHORT"}
                              </span>
                            ) : null}
                          </div>
                        ) : it.product_id ? null : (
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            Not a catalog item — check by hand.
                          </div>
                        )}
                        <CutList item={it} />
                      </li>
                    );
                  })}
                </ul>
                <form
                  action={reportOrderStock}
                  className="flex flex-wrap items-center gap-2 border-t pt-2"
                >
                  <input type="hidden" name="order_id" value={o.id} />
                  <input
                    name="stock_note"
                    placeholder="Note (optional) — e.g. have beige, gray backordered"
                    className="h-9 min-w-48 flex-1 rounded-md border border-input bg-transparent px-3 text-sm"
                    defaultValue={o.stock_note ?? ""}
                  />
                  <button
                    name="stock_status"
                    value="in_stock"
                    className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white"
                  >
                    {WAREHOUSE_ACTION_IN_STOCK}
                  </button>
                  <button
                    name="stock_status"
                    value="partial"
                    className="rounded-md bg-amber-500 px-3 py-1.5 text-sm font-medium text-white"
                  >
                    {WAREHOUSE_ACTION_PARTIAL}
                  </button>
                  <button
                    name="stock_status"
                    value="out_of_stock"
                    className="rounded-md bg-rose-600 px-3 py-1.5 text-sm font-medium text-white"
                  >
                    {WAREHOUSE_ACTION_OUT}
                  </button>
                </form>
                {o.stock_status !== "unknown" ? (
                  <p className="text-xs text-muted-foreground">
                    Stock status: {ORDER_STOCK_LABELS[o.stock_status]}
                    {o.stock_note ? ` — ${o.stock_note}` : ""}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {/* Notes for the shop. The warehouse used to read jobs.notes — the
          STRUCTURED scope field the questionnaire writes — which was never a
          message channel, it just happened to be visible. This is one. */}
      <div className="mb-6 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            Notes for the shop
            {warehouseNotes.length ? ` (${warehouseNotes.length})` : ""}
          </h2>
          <Link href="/shop-talk" className="text-sm font-medium text-primary hover:underline">
            Customer threads are in Shop talk
          </Link>
        </div>
        <WarehouseNotes notes={warehouseNotes} canPost role={profile.role} />
      </div>

      {/* Incoming deliveries — check what arrived against what was ordered.
          The warehouse could see the jobs but never the POs behind them, so a
          short shipment only surfaced when an installer opened the box. */}
      <div className="mb-6 space-y-2">
        <h2 className="text-sm font-semibold">
          Incoming deliveries ({incomingError ? "—" : orderedIncoming.total} on order)
        </h2>
        <p className="text-sm text-muted-foreground">
          Check each delivery in, confirm a full good count, and mark anything
          missing or damaged. A complete, installable job then notifies the
          admin, the account owner, and that customer&apos;s salesperson.
        </p>
        {incomingError ? (
          <p className="text-sm text-muted-foreground">{incomingError}</p>
        ) : (
          <>
            <IncomingDeliveries pos={incoming} receivedTotal={receivedIncoming.total} />
            {orderedIncoming.total > orderedIncoming.pageSize ? (
              <div>
                <p className="text-xs text-muted-foreground">On order</p>
                <WorkQueuePager
                  page={orderedIncoming.page}
                  pages={Math.max(1, Math.ceil(orderedIncoming.total / orderedIncoming.pageSize) || 1)}
                  hrefFor={(page) => incomingHref({ deliveries: page })}
                />
              </div>
            ) : null}
            {receivedIncoming.total > receivedIncoming.pageSize ? (
              <div>
                <p className="text-xs text-muted-foreground">Already received</p>
                <WorkQueuePager
                  page={receivedIncoming.page}
                  pages={Math.max(1, Math.ceil(receivedIncoming.total / receivedIncoming.pageSize) || 1)}
                  hrefFor={(page) => incomingHref({ received: page })}
                />
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* New remnants to shelve — give each a location + a reusability call. */}
      {remnantsToShelve.length > 0 ? (
        <div className="mb-6 rounded-lg border border-amber-400 bg-amber-50 p-3 dark:border-amber-500/50 dark:bg-amber-950/30">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 dark:text-amber-300">
            <MapPin className="size-4" /> New remnants to shelve ({remnantsToShelve.length})
          </div>
          <ul className="mt-2 divide-y text-sm">
            {remnantsToShelve.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{r.product_name}</span>{" "}
                  <span className="tabular-nums text-muted-foreground">{r.remaining_qty} {r.unit}</span>
                </span>
                <Link href={`/inventory/${r.product_id}`} className="font-medium text-primary hover:underline">
                  Locate &amp; mark →
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {listError ? (
        <EmptyState icon={HardHat} title={QUEUE_LIST_UNAVAILABLE} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={section === "staged" ? Archive : HardHat}
          title={
            q
              ? "No jobs match that search"
              : section === "staged"
                ? "Nothing is staged."
                : "No jobs need material prep."
          }
          description={
            section === "active" && !q
              ? "Staged jobs are on the Staged list."
              : undefined
          }
        />
      ) : (
        <div className="space-y-4">{jobs.map(renderCard)}</div>
      )}
      <WorkQueuePager
        page={board.page}
        pages={pages}
        hrefFor={(page) => warehouseHref(section, page)}
      />
    </WarehousePrintProvider>
  );
}
