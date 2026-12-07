import { PrintLetterhead, PrintBillTo } from "@/components/print-letterhead";
import { hardSurfaceAreaCartonCount, lineOrderQty, lineTotal } from "@/lib/estimate-calc";
import { computeMaterialTakeoff } from "@/lib/flooring-knowledge";
import { formatDate, formatMoney, to12 } from "@/lib/format";
import { billedQtyToSqft, normalizeUnit } from "@/lib/units";
import {
  JOB_DELIVERY_LABELS,
  type EstimateLineItem,
  type OrgSettings,
} from "@/lib/types";
import { jobOperationsStatusLabel } from "@/lib/job-operations-status";
import {
  buildJobScope,
  jobMaterialType,
  lineSpec,
  MATERIAL_TYPE_LABEL,
  PAD_ROLL_SQYD,
  type ScopeRoom,
} from "@/lib/job-scope";
import { rollTicketLine } from "@/lib/job-extra";
import { CarpetCutList } from "@/components/carpet-cut-list";
import type { JobDetail } from "@/lib/data/jobs";

/** One scope line — the installer reads the item on the left and the amount to
 *  install on the right. Tuned for field legibility: real contrast, bigger type,
 *  quantities in bold. */
function ScopeLine({ l, showPrices }: { l: EstimateLineItem; showPrices: boolean }) {
  const spec = lineSpec(l);
  // Hard surface / exclusive carpet tile installs by the carton — show the box
  // count so the crew knows how many to open, with the sq-ft basis. Use the SAME
  // billed area as the estimate (spec.qtyNum). Tile bills per sq yd — convert
  // before ÷ coverage. Wrap / carton TBD / qty TBD How many is already the
  // order — do not divide by coverage. Mixed stretch-in + tile stays cuts.
  const spb = Number(l.sqft_per_box) || 0;
  // Exclusive carpet-tile installation-wo order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
  // Hard-surface installation-wo order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
  const cartons = hardSurfaceAreaCartonCount(l, lineOrderQty(l));
  const unitKey = normalizeUnit(l.unit);
  // Exclusive carpet-tile installation-wo pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
  // Hard-surface installation-wo pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage.
  const installWoPadTakeoff =
    l.category === "underlayment" && l.unit !== "sheet"
      ? computeMaterialTakeoff({
          family: "other",
          measuredSqft:
            billedQtyToSqft(lineOrderQty(l), unitKey === "sqyd" ? "sqyd" : "sqft") ?? 0,
          wasteAlreadyInQuantity: true,
          sqftPerBox: Number(l.sqft_per_box) > 0 ? Number(l.sqft_per_box) : null,
          billingUnit: unitKey === "sqyd" ? "sqyd" : "sqft",
          takeoffLabel: "Carpet pad",
        })
      : null;
  return (
    <tr className="border-b border-gray-200 align-top">
      <td className="py-1 pr-2">
        <span className="text-[14px] font-semibold text-black">{l.description || "Line item"}</span>
        {l.manufacturer || l.style || l.color || l.item_no ? (
          <span className="text-[12px] text-gray-600">
            {"  "}
            {[l.manufacturer, l.style, l.color, l.item_no ? `#${l.item_no}` : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ) : null}
        {l.from_stock ? (
          <span className="text-[11px] font-semibold uppercase text-gray-600"> · from stock</span>
        ) : null}
        {spec.isFill ? (
          <span className="ml-1 rounded-sm border border-gray-600 px-1 text-[9px] font-bold uppercase text-gray-700">
            Fill
          </span>
        ) : null}
        {l.note?.trim() ? (
          <div className="text-[12px] text-gray-700">{l.note.trim()}</div>
        ) : null}
      </td>
      {/* Amount to install — the column the crew scans down. Bold, high-contrast. */}
      <td className="whitespace-nowrap py-1 pl-2 text-right align-top">
        <div className="text-[14px] font-bold tabular-nums text-black">{spec.qty}</div>
        {cartons ? (
          <div className="text-[12px] font-bold text-black">
            📦 {cartons} carton{cartons === 1 ? "" : "s"}
            <span className="font-normal text-gray-500"> ({spb} SF/box)</span>
          </div>
        ) : null}
        {/* Exclusive carpet-tile installation-wo pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays off carton math. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
        {/* Hard-surface installation-wo pad takeoff order carton count from order qty ÷ coverage is the pull, not leftover measured sq ft. Wrap / count How many stays off carton math. Do not invent coverage. */}
        {installWoPadTakeoff?.cartons ? (
          <div className="text-[12px] font-bold text-black">
            📦 {installWoPadTakeoff.cartons.cartonCount} carton{installWoPadTakeoff.cartons.cartonCount === 1 ? "" : "s"}
            {spb > 0 ? (
              <span className="font-normal text-gray-500"> ({spb} SF/box)</span>
            ) : null}
          </div>
        ) : null}
        {spec.cut ? <div className="text-[12px] font-bold text-black">✂ {spec.cut}</div> : null}
        {/* Exclusive carpet-tile job scope order pad-roll count stays off 30-yard roll math — mixed stretch-in + tile and unanswered carpet stay open. Sq-ft underlayment stays off 30-yard roll math. Do not invent a 30-yard roll. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box. */}
        {/* Underlayment job scope order pad-roll count from order qty ÷ 30-yard roll is the pull, not leftover measured sq yd. Wrap / count How many stays off 30-yard roll math. Do not invent a 30-yard roll. */}
        {spec.rolls ? (
          <div className="text-[11px] text-gray-600">
            {spec.rolls} roll{spec.rolls > 1 ? "s" : ""} @ {PAD_ROLL_SQYD} sq yd
          </div>
        ) : null}
      </td>
      {showPrices ? (
        <td className="whitespace-nowrap py-1 pl-2 text-right align-top tabular-nums text-gray-600">
          {formatMoney(lineTotal(l))}
        </td>
      ) : null}
    </tr>
  );
}

/** A room's lines under a small tag (used for Labor and whole-job groups). */
function LineGroup({
  tag,
  lines,
  showPrices,
}: {
  tag: string;
  lines: EstimateLineItem[];
  showPrices: boolean;
}) {
  if (!lines.length) return null;
  return (
    <div className="mt-1">
      <div className="text-[10px] font-bold uppercase tracking-wide text-gray-500">{tag}</div>
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((l) => (
            <ScopeLine key={l.id} l={l} showPrices={showPrices} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoomBlock({ room, showPrices }: { room: ScopeRoom; showPrices: boolean }) {
  return (
    <div className="mt-3 break-inside-avoid">
      {/* Room header — the crew's primary landmark: big, bold, ruled. */}
      <div className="flex items-baseline justify-between border-b-2 border-black pb-0.5">
        <div className="text-[15px] font-bold uppercase tracking-wide">{room.name}</div>
        {room.sqft ? (
          <div className="text-[13px] font-bold tabular-nums text-black">
            {Math.round(room.sqft)} sq ft
          </div>
        ) : null}
      </div>
      {/* Prep — boxed so it can't be skimmed past; this is where jobs go wrong. */}
      {room.prep.length ? (
        <div className="mt-1 break-inside-avoid border border-black px-2 py-1 text-[12px]">
          <span className="font-bold uppercase tracking-wide">⚠ Prep — </span>
          <span className="font-semibold text-black">{room.prep.join("   ·   ")}</span>
        </div>
      ) : null}
      {/* Products lead the room — no label needed, they're the point. */}
      {room.products.length ? (
        <table className="mt-1 w-full border-collapse">
          <tbody>
            {room.products.map((l) => (
              <ScopeLine key={l.id} l={l} showPrices={showPrices} />
            ))}
          </tbody>
        </table>
      ) : null}
      <LineGroup tag="Labor" lines={room.labor} showPrices={showPrices} />
    </div>
  );
}

/**
 * The print-only INSTALLATION WORK ORDER — everything the installer needs to do
 * the job on site: who/where/when, then the scope grouped by room (product +
 * per-room prep + labor), whole-job labor, job-wide conditions and notes. No
 * pricing unless the office turns it on. Tuned for density + scannability so a
 * typical job fits one page: room names lead, everything else stays quiet.
 */
export function InstallationWorkOrderDoc({
  org,
  job,
  assignedName,
  collectOnSite = null,
  expectedDays = null,
  showPrices = false,
  crewNotes = [],
  preview = false,
  rolls = [],
}: {
  org: OrgSettings;
  job: JobDetail;
  assignedName: string | null;
  /** Balance the installer collects on site (when enabled), else null. */
  collectOnSite?: number | null;
  /** Expected install duration in days. */
  expectedDays?: number | null;
  /** Show prices on the work order — staff only; installers never see them. */
  showPrices?: boolean;
  /** Notes flagged to print — office and crew both write these. */
  crewNotes?: { body: string; authorName: string; created_at: string }[];
  /** On-screen document preview: show the doc as a white sheet (not print-only). */
  preview?: boolean;
  rolls?: {
    productName: string;
    rollNumber: string | null;
    dyeLot: string | null;
    qty: number;
    unit: string;
  }[];
}) {
  const scope = buildJobScope(job.line_items, job.notes);
  const totalSqft = scope.rooms.reduce((s, r) => s + (r.sqft ?? 0), 0);
  const matType = jobMaterialType(job.line_items);
  const hasRoll = matType === "carpet" || matType === "both";
  const hasHard = matType === "hard" || matType === "both";
  const hasHardwood = job.line_items.some((l) => l.category === "hardwood");

  const site = [
    job.site_street,
    [job.site_city, job.site_state].filter(Boolean).join(", "),
    job.site_zip,
  ]
    .filter(Boolean)
    .join(" · ");

  const dates = [
    job.scheduled_date ? formatDate(job.scheduled_date) : null,
    job.scheduled_end && job.scheduled_end !== job.scheduled_date
      ? formatDate(job.scheduled_end)
      : null,
  ].filter(Boolean);
  const windowLabel = job.arrival_window
    ? job.arrival_window.split("-").map((t) => to12(t)).join("–")
    : null;

  const facts: [string, string | null][] = [
    ["Job type", matType ? MATERIAL_TYPE_LABEL[matType] : null],
    ["Installer / crew", assignedName ?? null],
    ["Arrival", windowLabel],
    ["Expected", expectedDays ? `${expectedDays} day${expectedDays === 1 ? "" : "s"}` : null],
    ["Rooms", scope.rooms.length ? String(scope.rooms.length) : null],
    ["Total area", totalSqft ? `${Math.round(totalSqft)} sq ft` : null],
    ["Delivery", job.delivery_type ? JOB_DELIVERY_LABELS[job.delivery_type] : null],
    ["Staged at", job.staging_location ?? null],
  ];

  const hasScope =
    scope.rooms.length > 0 || scope.wholeJob.products.length > 0 || scope.wholeJob.labor.length > 0;

  return (
    <div
      className={
        "text-black print:block " +
        (preview
          ? "mx-auto max-w-4xl bg-white p-6 shadow-sm ring-1 ring-black/10 sm:p-10"
          : "hidden")
      }
    >
      <PrintLetterhead
        org={org}
        docTitle="INSTALLATION WORK ORDER"
        meta={
          <>
            {job.title ? <div className="text-sm font-medium">{job.title}</div> : null}
            <div className="text-xs">
              {dates.length ? `Scheduled ${dates.join(" – ")}` : "Not yet scheduled"}
              {windowLabel ? ` · arrives ${windowLabel}` : ""}
            </div>
            <div className="text-xs">Status: {jobOperationsStatusLabel(job.status)}</div>
          </>
        }
      />

      {/* Who / where — tight two-up. */}
      <div className="flex flex-wrap justify-between gap-6 py-1">
        {job.customer ? (
          <PrintBillTo
            label="Customer"
            name={job.customer.full_name}
            street={job.customer.street}
            city={job.customer.city}
            state={job.customer.state}
            zip={job.customer.zip}
            phone={job.customer.phone}
            email={job.customer.email}
          />
        ) : null}
        {site ? (
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Job site</div>
            <div className="text-[15px] font-bold text-black">{site}</div>
          </div>
        ) : null}
      </div>

      {/* Logistics strip — the at-a-glance facts, legible from arm's length. */}
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-y-2 border-gray-400 py-1.5">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="leading-tight">
              <span className="block text-[9px] font-bold uppercase tracking-wide text-gray-500">{k}</span>
              <span className="text-[13px] font-bold text-black">{v}</span>
            </div>
          ))}
      </div>

      {/* Payment the installer collects on site — kept prominent (it's an action). */}
      {collectOnSite && collectOnSite > 0 ? (
        <div className="mt-2 flex items-baseline justify-between break-inside-avoid rounded border-2 border-black px-2 py-1">
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-wide">Collect on site: </span>
            <span className="text-base font-bold">{formatMoney(collectOnSite)}</span>
          </div>
          <div className="text-[10px] text-gray-600">
            Cash / check / online — mark paid on My&nbsp;Work.
          </div>
        </div>
      ) : null}

      {/* Job-wide conditions — applies to all areas. Boxed so the crew sees it. */}
      {scope.conditions.length ? (
        <div className="mt-2 break-inside-avoid border border-black px-2 py-1 text-[12px]">
          <span className="font-bold uppercase tracking-wide">Conditions — all areas: </span>
          <span className="font-semibold text-black">{scope.conditions.join("   ·   ")}</span>
        </div>
      ) : null}

      {/* Notes for the crew — boxed like the conditions, because the whole
          reason for flagging a note "on work order" is that it must be read. */}
      {crewNotes.length ? (
        <div className="mt-2 break-inside-avoid border border-black px-2 py-1 text-[12px]">
          <div className="font-bold uppercase tracking-wide">Notes</div>
          <ul className="mt-0.5 space-y-0.5">
            {crewNotes.map((n, i) => (
              <li key={i} className="text-black">
                • {n.body}
                <span className="ml-1 text-[10px] text-gray-500">
                  — {n.authorName}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Scope of work — by room. The crew scans by room, so this leads. */}
      <div className="mt-3">
        <div className="border-b-2 border-black pb-0.5 text-base font-bold uppercase tracking-wide">
          Scope of work
        </div>
        {hasScope ? (
          <>
            {scope.rooms.map((r) => (
              <RoomBlock key={r.name} room={r} showPrices={showPrices} />
            ))}
            {scope.wholeJob.products.length || scope.wholeJob.labor.length ? (
              <div className="mt-2 break-inside-avoid">
                <div className="border-b border-gray-800 pb-0.5 text-sm font-bold">Whole job</div>
                <LineGroup tag="Material" lines={scope.wholeJob.products} showPrices={showPrices} />
                <LineGroup tag="Labor" lines={scope.wholeJob.labor} showPrices={showPrices} />
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-gray-600">No line items on file — see the estimate / notes.</p>
        )}
      </div>

      {/* Carpet cut list — every piece to cut off the roll, incl. fill pieces. */}
      <CarpetCutList
        items={job.line_items}
        note="Match these cut sizes on the roll; keep pile direction consistent and save usable remnants."
      />

      {rolls.length ? (
        <div className="mt-2 break-inside-avoid border border-black px-2 py-1 text-[13px]">
          <div className="text-[10px] font-bold uppercase tracking-wide text-gray-600">
            Rolls on this job
          </div>
          <ul className="mt-0.5">
            {rolls.map((roll, i) => (
              <li key={i}>{rollTicketLine(roll)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {scope.freeText ? (
        <div className="mt-2 break-inside-avoid border border-black px-2 py-1 text-[13px]">
          <div className="text-[10px] font-bold uppercase tracking-wide text-gray-600">
            Special instructions
          </div>
          <span className="whitespace-pre-wrap font-medium text-black">{scope.freeText}</span>
        </div>
      ) : null}

      {/* Crew reminders — the same every job, so kept small & quiet at the foot
          (all of it retained; it just no longer competes with the scope). */}
      {hasRoll || hasHard ? (
        <div className="mt-3 break-inside-avoid border-t border-gray-300 pt-1 text-[10px] leading-tight text-gray-600">
          <span className="font-semibold uppercase tracking-wide text-gray-500">Reminders  </span>
          {hasRoll ? (
            <span>
              <span className="font-semibold">Carpet:</span> plan seams &amp; keep pile direction consistent;
              tackless secured (concrete vs wood), pad seams offset; match cut sizes, save remnants.{" "}
            </span>
          ) : null}
          {hasHard ? (
            <span>
              <span className="font-semibold">Hard surface:</span> confirm subfloor prep &amp; moisture per room;
              dry-fit / rack from multiple cartons, same lot / dye lot;
              {hasHardwood ? " hardwood acclimation complete;" : ""} set transitions &amp; molding per area.
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 text-center text-[10px] text-gray-500">{org.company_name}</div>
    </div>
  );
}
