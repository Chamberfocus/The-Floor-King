"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertRole, getProfile } from "@/lib/auth";
import { sendEmail, emailLayout, emailInfoCard, siteUrl, ownerEmail } from "@/lib/notify";
import { materialIssueActivity, materialNoticeActivity } from "@/lib/material-notice";
import { materialStaffEmails } from "@/lib/material-staff";
import { sendSms } from "@/lib/sms";
import { addDaysYmd } from "@/lib/scheduling";
import { to12, formatDate } from "@/lib/format";
import { releaseJobReservations } from "@/lib/po-stock";
import { cancelJobWithReservations } from "@/lib/job-cancel";
import {
  assertFinancialDeletionAllowed,
  deleteBareDraftPaperwork,
  laborHistoryDeletionBlocker,
  reservationReleaseBlocker,
  reservationStillHeld,
  unconfirmedMessage,
} from "@/lib/financial-deletion";
import {
  moveToAutoActionStage,
  advanceToNamedStage,
} from "@/lib/workflow-engine";
import { estimatedLaborCostForOption } from "@/lib/installer-bill";
import { estimatedMaterialCostForOption } from "@/lib/job-costing";
import {
  assessJobStatusTransition,
  fieldStatusChangeAllowed,
  jobStatusUpdatePatch,
  JOB_CHANGED_MESSAGE,
} from "@/lib/job-status";
import { jobStatusEmployeeMessage } from "@/lib/install-closeout";
import {
  findInstallerScheduleConflict,
  employeeScheduleError,
  isScheduleRpcUnavailable,
  scheduleRpcFailureMessage,
  SCHEDULE_UNAVAILABLE_MESSAGE,
} from "@/lib/scheduling-conflicts";
import {
  ARCHIVED_CUSTOMER_SCHEDULE_ERROR,
  jobStatusChangeIsNewActiveWork,
  scheduleChangeAllowed,
} from "@/lib/customer-operational";
import {
  refuseNewActiveWorkForCustomer,
  refuseNewActiveWorkForJob,
} from "@/lib/active-work-guard";
import { warehouseJobIdFromForm } from "@/lib/job-warehouse";
import { applyEligibleDepositsToInvoice } from "@/lib/data/apply-customer-deposits";
import { employeePaymentError } from "@/lib/payment-safety";
import { customerOrderStagingBlockMessage } from "@/lib/order-warehouse-gates";

// Back-half pipeline stages carry no auto_action marker, so job-lifecycle events
// map to them by name (forward-only, best-effort).
// The "install is booked" stage — must match "Install Scheduled" but NOT the
// earlier "Installation Needs Scheduled" stage (both contain install+scheduled),
// or booking would try to move the customer to the stage they're already on and
// silently no-op. Excludes any "needs" scheduling stage.
const STAGE_INSTALL_SCHEDULED = /^(?!.*\bneeds\b).*install.*sched/;
const STAGE_INSTALLED = /installed|follow/;
/** The crew is on site — its own stage, between scheduled and installed. */
const STAGE_INSTALL_IN_PROGRESS = /in progress|in-progress/;
import { prepareJobMaterialsFor } from "./material-actions";
import {
  restampJobScopeIfPristine,
  seedJobScopeIfEmpty,
} from "@/lib/data/job-operational-lines";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { getJobOpenBalance } from "@/lib/data/invoices";
import { recomputeInvoiceStatus } from "@/lib/invoice-recompute";
import { buildInvoiceFromOrder } from "@/lib/data/order-invoice";
import { onJobCompletedOps } from "@/lib/data/ops-automation";
import type {
  JobDeliveryType,
  JobStatus,
  WarehouseStatus,
  EstimateLineItem,
  UserRole,
} from "@/lib/types";

export interface JobFormState {
  error: string | null;
  ok?: boolean;
}

function str(v: FormDataEntryValue | null): string {
  return typeof v === "string" ? v.trim() : "";
}
function nullable(v: FormDataEntryValue | null): string | null {
  return str(v) || null;
}

type JobsDb = Awaited<ReturnType<typeof createClient>>;

/**
 * Find-or-create the employee crew that represents a login installer, so pay and
 * the warehouse always have a crew to hang off of. Returns the crew id.
 */
async function ensureCrewForProfile(
  supabase: JobsDb,
  profileId: string,
): Promise<string | null> {
  const { data: prof } = await supabase
    .from("profiles")
    .select("full_name, email, phone")
    .eq("id", profileId)
    .maybeSingle();
  const name =
    (prof?.full_name as string) || (prof?.email as string) || "Installer";
  const email = (prof?.email as string) || null;
  const phone = (prof?.phone as string) || null;

  // 1) A crew already hard-linked to this profile? Use it. (Guarded so it's a
  //    no-op before the profile_id migration is run.)
  const { data: linked } = await supabase
    .from("install_crews")
    .select("id")
    .eq("profile_id", profileId)
    .limit(1)
    .maybeSingle();
  if (linked?.id) return linked.id as string;

  // 2) Match an existing crew by phone / email / name, then link it so it's
  //    never ambiguous again.
  const { data: crewRows } = await supabase
    .from("install_crews")
    .select("id, name, email, phone");
  const pp = phone10(phone);
  const match = (crewRows ?? []).find((c) => {
    const cc = c as { id: string; name: string | null; email: string | null; phone: string | null };
    return (
      (pp && phone10(cc.phone) === pp) ||
      (email && (cc.email ?? "").trim().toLowerCase() === email.toLowerCase()) ||
      (cc.name ?? "").trim().toLowerCase() === name.trim().toLowerCase()
    );
  }) as { id: string } | undefined;
  if (match?.id) {
    await supabase
      .from("install_crews")
      .update({ profile_id: profileId })
      .eq("id", match.id);
    return match.id;
  }

  // 3) Create a new employee crew, linked to this profile from the start.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const base = {
    name,
    kind: "employee",
    email,
    phone,
    active: true,
    created_by: user?.id ?? null,
  };
  let { data: created } = await supabase
    .from("install_crews")
    .insert({ ...base, profile_id: profileId })
    .select("id")
    .single();
  if (!created) {
    // Fallback for before the profile_id migration is run.
    ({ data: created } = await supabase
      .from("install_crews")
      .insert(base)
      .select("id")
      .single());
  }
  return (created?.id as string) ?? null;
}

/**
 * The login installer (crew/admin profile) a managed crew maps to — by email
 * first, then by exact name (subcontractor crews are often set up without an
 * email but share a name with the installer's phone login). Returns null when
 * there's no login installer behind the crew (a pure subcontractor).
 */
/** A phone reduced to its last 10 digits, for format-agnostic matching. */
function phone10(v: string | null | undefined): string {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

/**
 * One assignment/schedule change ripples to EVERY view that shows the job, so
 * the app stays interconnected: the installer's page, the warehouse queue, the
 * install calendar, the job board, the pipeline/dashboard, and the customer file.
 */
function revalidateJobEverywhere(id: string, customerId?: string | null): void {
  for (const p of [
    `/jobs/${id}`,
    "/jobs",
    "/jobs/calendar",
    "/installer",
    "/install-scheduler",
    "/warehouse",
    "/board",
    "/client-status",
    "/dashboard",
  ]) {
    revalidatePath(p);
  }
  if (customerId) revalidatePath(`/customers/${customerId}`);
}

/** Book a smart-scheduled install: assign installer + date range. */
/** Confirm to the customer that their install is booked, with the arrival
 *  window. Best-effort: every send is guarded so one failure never blocks. */
async function notifyInstallBooked(o: {
  customerId: string | null;
  title: string | null;
  date: string;
  window: string | null; // raw "HH:MM-HH:MM"
}): Promise<void> {
  if (!o.customerId) return;
  const admin = createAdminClient();
  const { data: c } = await admin
    .from("customers")
    .select("full_name, email, phone")
    .eq("id", o.customerId)
    .maybeSingle();
  if (!c) return;
  const first = (c.full_name as string | null)?.split(" ")[0] ?? "there";
  const niceDate = formatDate(o.date);
  const win = o.window
    ? o.window.split("-").map((t) => to12(t.trim())).join(" – ")
    : null;
  if (c.email)
    await sendEmail({
      to: c.email as string,
      subject: "Your installation is scheduled 🎉",
      html: emailLayout(
        "Your installation is booked!",
        `<p>Hi ${first},</p>
         <p>Great news — your flooring installation is on the calendar, and we can't wait to get started!</p>
         ${emailInfoCard(
           [
             { label: "Date", value: niceDate },
             ...(win ? [{ label: "Arrival window", value: win }] : []),
           ],
           { title: "Your installation" },
         )}
         <p>Our team will arrive within the window above. If you have any questions beforehand, just reply to this email — we're happy to help.</p>
         <p>Thank you for choosing us. See you soon!</p>`,
        { label: "View your project", url: `${siteUrl()}/portal` },
        {
          preheader: `Installation scheduled for ${niceDate}${win ? `, arriving ${win}` : ""}.`,
        },
      ),
    }).catch(() => {});
  if (c.phone)
    await sendSms(
      c.phone as string,
      `Cleveland Floor King: your installation is scheduled for ${niceDate}${win ? `, arriving ${win}` : ""}. We look forward to seeing you!`,
    ).catch(() => {});
}

/** Tell the assigned installer / crew they've been scheduled for an install,
 *  with the date, arrival window, and site address. Best-effort (guarded). */
async function notifyInstallerAssigned(o: {
  jobId: string;
  installerId: string | null; // login installer (profiles.id)
  crewId: string | null; // subcontractor crew (install_crews.id)
  customerId: string | null;
  title: string | null;
  date: string;
  window: string | null; // raw "HH:MM-HH:MM"
}): Promise<void> {
  const admin = createAdminClient();

  // Resolve the recipient (a login installer, else the assigned crew).
  let email: string | null = null;
  let phone: string | null = null;
  if (o.installerId) {
    const { data: p } = await admin
      .from("profiles")
      .select("email, phone")
      .eq("id", o.installerId)
      .maybeSingle();
    email = (p?.email as string | null) ?? null;
    phone = (p?.phone as string | null) ?? null;
  } else if (o.crewId) {
    const { data: cr } = await admin
      .from("install_crews")
      .select("email, phone")
      .eq("id", o.crewId)
      .maybeSingle();
    email = (cr?.email as string | null) ?? null;
    phone = (cr?.phone as string | null) ?? null;
  }
  if (!email && !phone) return;

  // Customer name + site address for the job.
  let custName = "a customer";
  if (o.customerId) {
    const { data: c } = await admin
      .from("customers")
      .select("full_name")
      .eq("id", o.customerId)
      .maybeSingle();
    custName = (c?.full_name as string | null) ?? custName;
  }
  const { data: j } = await admin
    .from("jobs")
    .select("site_street, site_city, site_state")
    .eq("id", o.jobId)
    .maybeSingle();
  const site =
    [j?.site_street, j?.site_city, j?.site_state].filter(Boolean).join(", ") ||
    null;

  const niceDate = formatDate(o.date);
  const win = o.window
    ? o.window.split("-").map((t) => to12(t.trim())).join(" – ")
    : null;
  const label = o.title || custName;

  if (email)
    await sendEmail({
      to: email,
      subject: `🧰 You're scheduled for an install — ${custName}`,
      html: emailLayout(
        "You've got an install scheduled",
        `<p>You've been assigned an installation${label ? ` for <strong>${label}</strong>` : ""}.</p>
         ${emailInfoCard(
           [
             { label: "Customer", value: custName },
             { label: "Date", value: niceDate },
             ...(win ? [{ label: "Arrival window", value: win }] : []),
             ...(site ? [{ label: "Address", value: site }] : []),
           ],
           { title: "Your install" },
         )}
         <p>Open your schedule for the full work order and cut list.</p>`,
        { label: "Open my schedule", url: `${siteUrl()}/installer` },
        { preheader: `${custName} · ${niceDate}${win ? `, ${win}` : ""}` },
      ),
    }).catch(() => {});
  if (phone)
    await sendSms(
      phone,
      `Floor King: you're scheduled to install for ${custName} on ${niceDate}${win ? `, ${win}` : ""}. Open the app for the work order.`,
    ).catch(() => {});
}

import { isMaterialLine } from "@/lib/job-scope";
import {
  assessMaterialsReadyForSchedule,
  assessScheduleMaterialsGate,
  assessWarehouseMarkReady,
  MATERIALS_NOT_READY_MESSAGE,
  MATERIALS_OVERRIDE_REASON_REQUIRED,
} from "@/lib/materials-ready";
import {
  planInstallHold,
  REQUESTED_INSTALL_MESSAGE,
  type InstallHold,
} from "@/lib/install-hold";
import { loadOperationalJobLines } from "@/lib/data/job-operational-lines";
import { loadJobCoverageItems } from "@/lib/data/job-purchasing";
import { computeLineCoverage } from "@/lib/po-coverage";
import { lineOrderQty, type CalcLine } from "@/lib/estimate-calc";

export async function enforceMaterialsReadyForSchedule(args: {
  jobId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (t: string) => any };
  userId: string | null;
  overrideReason: string | null;
  scheduledDate: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: job, error: jobErr } = await args.db
    .from("jobs")
    .select("warehouse_ready_at")
    .eq("id", args.jobId)
    .maybeSingle();
  if (jobErr) {
    return {
      ok: false,
      error: `${MATERIALS_NOT_READY_MESSAGE} Could not load this job’s materials status. Refresh and try again, or enter an override reason.`,
    };
  }

  // Material need is operational scope only: job_line_items, or the estimate
  // option lines loadOperationalJobLines uses when the job has no lines yet.
  // A purchase order does not create that need. Fail closed only when the
  // scope itself cannot be read.
  let hasMaterialNeed = true;
  try {
    const lines = await loadOperationalJobLines(args.db, args.jobId);
    hasMaterialNeed = lines.some((l) => isMaterialLine(l));
  } catch (err) {
    console.error("[schedule] material scope unavailable", {
      jobId: args.jobId,
      message: err instanceof Error ? err.message : "unknown",
    });
    hasMaterialNeed = true;
  }

  const gate = assessScheduleMaterialsGate({
    warehouseReadyAt: (job?.warehouse_ready_at as string | null) ?? null,
    hasMaterialNeed,
    overrideReason: args.overrideReason,
  });
  if (!gate.ok) {
    return {
      ok: false,
      error: `${MATERIALS_NOT_READY_MESSAGE} ${gate.error}`,
    };
  }
  if (gate.override) {
    await args.db.from("job_schedule_overrides").insert({
      job_id: args.jobId,
      overridden_by: args.userId,
      reason: (args.overrideReason ?? "").trim(),
      materials_ready: false,
      warehouse_ready_at: (job?.warehouse_ready_at as string | null) ?? null,
      scheduled_date: args.scheduledDate,
    });
  }
  return { ok: true };
}

/** Request a date when the goods are not in. Confirm when they are, or when
 *  the scheduler writes an override reason. Does not fail a plain request. */
export async function classifyInstallBooking(args: {
  jobId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (t: string) => any };
  userId: string | null;
  overrideReason: string | null;
  scheduledDate: string | null;
}): Promise<{ ok: true; hold: InstallHold } | { ok: false; error: string }> {
  const { data: job, error: jobErr } = await args.db
    .from("jobs")
    .select("warehouse_ready_at")
    .eq("id", args.jobId)
    .maybeSingle();
  if (jobErr) {
    return {
      ok: false,
      error: `${MATERIALS_NOT_READY_MESSAGE} Could not load this job’s materials status. Refresh and try again.`,
    };
  }

  let hasMaterialNeed = true;
  try {
    const lines = await loadOperationalJobLines(args.db, args.jobId);
    hasMaterialNeed = lines.some((l) => isMaterialLine(l));
  } catch (err) {
    console.error("[schedule] material scope unavailable", {
      jobId: args.jobId,
      message: err instanceof Error ? err.message : "unknown",
    });
    hasMaterialNeed = true;
  }

  const ready = assessMaterialsReadyForSchedule({
    warehouseReadyAt: (job?.warehouse_ready_at as string | null) ?? null,
    hasMaterialNeed,
  }).ready;
  const hold = planInstallHold({
    materialsReady: ready,
    overrideReason: args.overrideReason,
  });
  if (hold === "confirmed" && !ready) {
    const reason = (args.overrideReason ?? "").trim();
    if (!reason) {
      return {
        ok: false,
        error: `${MATERIALS_NOT_READY_MESSAGE} ${MATERIALS_OVERRIDE_REASON_REQUIRED}`,
      };
    }
    await args.db.from("job_schedule_overrides").insert({
      job_id: args.jobId,
      overridden_by: args.userId,
      reason,
      materials_ready: false,
      warehouse_ready_at: (job?.warehouse_ready_at as string | null) ?? null,
      scheduled_date: args.scheduledDate,
    });
  }
  return { ok: true, hold };
}

const BOOK_INSTALL_ROLES: UserRole[] = [
  "admin",
  "office",
  "sales_manager",
  "salesman",
  "scheduler",
];

export async function bookInstall(formData: FormData): Promise<void> {
  const id = str(formData.get("job_id"));
  // One picker, one assignment. The value is either a login installer's profile
  // id (→ assigned_to, so it shows in their "My Work") or "crew:<id>" for a
  // subcontractor crew with no login (→ assigned_crew_id).
  const installerRaw = str(formData.get("installer_id"));
  const crewDirect = installerRaw.startsWith("crew:")
    ? installerRaw.slice(5)
    : null;
  const installer = crewDirect ? "" : installerRaw;
  const start = str(formData.get("start"));
  let end = str(formData.get("end")) || start;
  if (end < start) end = start; // never store an end date before the start
  const arrivalWindow = str(formData.get("arrival_window"));
  // The booking popup decides who gets notified: the customer (send_email) and
  // the assigned installer (notify_assignee). Absent = notify (back-compat).
  const skipClientEmail = str(formData.get("send_email")) === "no";
  const notifyAssignee = str(formData.get("notify_assignee")) !== "no";
  const overrideReason = str(formData.get("materials_override_reason")) || null;
  const afterBookRedirect = str(formData.get("redirect_to"));
  if (!id || !start) return;
  const supabase = await createClient();
  await assertRole(BOOK_INSTALL_ROLES);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: targetJob } = await supabase
    .from("jobs")
    .select("id, customer:customers(cancelled_at)")
    .eq("id", id)
    .maybeSingle();
  if (!targetJob) {
    redirect(
      (afterBookRedirect || `/jobs/${id}`) +
        `?schedule_error=${encodeURIComponent(
          "That job is not available to schedule.",
        )}`,
    );
  }
  const bookedCustomer = Array.isArray(targetJob.customer)
    ? targetJob.customer[0]
    : targetJob.customer;
  if (!scheduleChangeAllowed(bookedCustomer?.cancelled_at as string | null | undefined)) {
    redirect(
      (afterBookRedirect || `/jobs/${id}`) +
        `?schedule_error=${encodeURIComponent(
          "This customer is archived. Restore them before scheduling.",
        )}`,
    );
  }

  const mat = await classifyInstallBooking({
    jobId: id,
    db: supabase,
    userId: user?.id ?? null,
    overrideReason,
    scheduledDate: start,
  });
  if (!mat.ok) {
    redirect(
      (afterBookRedirect || `/jobs/${id}`) +
        `?schedule_error=${encodeURIComponent(mat.error)}`,
    );
  }
  const installHold = mat.hold;

  // Authoritative schedule write: schedule_job_install_safe (0178) + GiST EXCLUDE.
  // Preflight SELECT is UX only — concurrency is enforced in the database.
  if (installer || crewDirect) {
    const { data: booked } = await supabase
      .from("jobs")
      .select("id, assigned_to, assigned_crew_id, scheduled_date, scheduled_end")
      .not("scheduled_date", "is", null)
      .neq("status", "cancelled")
      .limit(500);
    const conflict = findInstallerScheduleConflict({
      jobId: id,
      installerProfileId: installer || null,
      crewId: crewDirect,
      start,
      end,
      existing: (booked ?? []).map((j) => ({
        jobId: j.id as string,
        assignedTo: (j.assigned_to as string | null) ?? null,
        assignedCrewId: (j.assigned_crew_id as string | null) ?? null,
        start: j.scheduled_date as string,
        end: ((j.scheduled_end as string | null) ||
          (j.scheduled_date as string)) as string,
      })),
    });
    if (conflict) {
      redirect(
        (afterBookRedirect || `/jobs/${id}`) +
          `?schedule_error=${encodeURIComponent(
            "That installer is already booked on overlapping dates. Pick another date or installer.",
          )}`,
      );
    }
  }

  const { data: schedRes, error: schedErr } = await supabase.rpc(
    "schedule_job_install_safe",
    {
      p_job_id: id,
      p_scheduled_date: start,
      p_scheduled_end: end,
      p_assigned_to: installer || null,
      p_assigned_crew_id: crewDirect,
      p_arrival_window: arrivalWindow || null,
      p_set_arrival_window: Boolean(arrivalWindow),
      p_open_for_claim: false,
    },
  );
  if (schedErr) {
    if (isScheduleRpcUnavailable(schedErr)) {
      console.error("[schedule] schedule_job_install_safe unavailable", {
        op: "bookInstall",
        jobId: id,
        code: schedErr.code ?? null,
        message: schedErr.message,
      });
    }
    redirect(
      (afterBookRedirect || `/jobs/${id}`) +
        `?schedule_error=${encodeURIComponent(
          isScheduleRpcUnavailable(schedErr)
            ? SCHEDULE_UNAVAILABLE_MESSAGE
            : employeeScheduleError(schedErr.message),
        )}`,
    );
  } else {
    const body = schedRes as { ok?: boolean; error?: string; code?: string } | null;
    if (body && body.ok === false) {
      redirect(
        (afterBookRedirect || `/jobs/${id}`) +
          `?schedule_error=${encodeURIComponent(
            scheduleRpcFailureMessage(body, "Could not schedule this install."),
          )}`,
      );
    }
  }

  const { error: holdErr } = await supabase
    .from("jobs")
    .update({ install_hold: installHold })
    .eq("id", id);
  if (holdErr && installHold === "requested") {
    console.error("[schedule] install_hold", holdErr.message);
    redirect(
      (afterBookRedirect || `/jobs/${id}`) +
        `?schedule_error=${encodeURIComponent(
          "The date is on the board, but install requests need the latest database update. Apply it, then check this date is still only requested.",
        )}`,
    );
  }

  // Install booked → advance out of the "schedule install" stage.
  const { data: job } = await supabase
    .from("jobs")
    .select("customer_id, title")
    .eq("id", id)
    .maybeSingle();

  // A requested date holds the crew and starts warehouse prep. It does not
  // tell the customer the date is locked, and it does not move the stage.
  await ensureWarehouseSubmitted(id);
  if (installHold === "confirmed" && job?.customer_id) {
    await advanceToNamedStage(job.customer_id as string, STAGE_INSTALL_SCHEDULED, id);
  }

  // Keep the crew record (pay + warehouse + the scheduler grid read it) matching
  // the booked login installer, so reassigning the installer moves the crew too.
  if (installer) {
    const crewId = await ensureCrewForProfile(supabase, installer);
    if (crewId)
      await supabase.from("jobs").update({ assigned_crew_id: crewId }).eq("id", id);
  }

  revalidateJobEverywhere(id, job?.customer_id as string | null);

  // A requested hold does not tell the customer or the crew the date is locked.
  if (installHold === "confirmed" && !skipClientEmail)
    after(() =>
      notifyInstallBooked({
        customerId: (job?.customer_id as string | null) ?? null,
        title: (job?.title as string | null) ?? null,
        date: start,
        window: arrivalWindow || null,
      }),
    );

  if (installHold === "confirmed" && notifyAssignee)
    after(() =>
      notifyInstallerAssigned({
        jobId: id,
        installerId: installer || null,
        crewId: crewDirect,
        customerId: (job?.customer_id as string | null) ?? null,
        title: (job?.title as string | null) ?? null,
        date: start,
        window: arrivalWindow || null,
      }),
    );

  // When invoked from the customer LIST, return there; the guided flow / file
  // pass nothing and stay put (revalidate only), as before.
  const redirectTo = str(formData.get("redirect_to"));
  if (redirectTo) {
    revalidatePath(redirectTo);
    const hashAt = redirectTo.indexOf("#");
    const base = hashAt >= 0 ? redirectTo.slice(0, hashAt) : redirectTo;
    const hash = hashAt >= 0 ? redirectTo.slice(hashAt) : "";
    redirect(
      installHold === "requested"
        ? `${base}${base.includes("?") ? "&" : "?"}schedule_notice=${encodeURIComponent(REQUESTED_INSTALL_MESSAGE)}${hash}`
        : redirectTo,
    );
  }
}

/** Lock a requested install once the goods are in, or with an override reason. */
export async function confirmRequestedInstall(formData: FormData): Promise<void> {
  const id = str(formData.get("job_id"));
  const overrideReason = str(formData.get("materials_override_reason")) || null;
  const redirectTo = str(formData.get("redirect_to"));
  if (!id) return;
  const supabase = await createClient();
  await assertRole(BOOK_INSTALL_ROLES);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: job } = await supabase
    .from("jobs")
    .select("id, customer_id, title, scheduled_date, scheduled_end, arrival_window, assigned_to, assigned_crew_id, install_hold")
    .eq("id", id)
    .maybeSingle();
  const back = redirectTo || `/jobs/${id}`;
  const withQuery = (key: string, value: string) => {
    const hashAt = back.indexOf("#");
    const base = hashAt >= 0 ? back.slice(0, hashAt) : back;
    const hash = hashAt >= 0 ? back.slice(hashAt) : "";
    return `${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}${hash}`;
  };
  if (!job?.scheduled_date) {
    redirect(withQuery("schedule_error", "Pick a date before confirming."));
  }
  if ((job.install_hold as string | null) === "confirmed") {
    redirect(back);
  }
  const mat = await classifyInstallBooking({
    jobId: id,
    db: supabase,
    userId: user?.id ?? null,
    overrideReason,
    scheduledDate: job.scheduled_date as string,
  });
  if (!mat.ok || mat.hold !== "confirmed") {
    redirect(
      withQuery(
        "schedule_error",
        mat.ok
          ? "The material is not in the building yet. Confirm only with a reason, or wait for the warehouse."
          : mat.error,
      ),
    );
  }
  await supabase.from("jobs").update({ install_hold: "confirmed" }).eq("id", id);
  if (job.customer_id) {
    await advanceToNamedStage(job.customer_id as string, STAGE_INSTALL_SCHEDULED, id);
  }
  const date = job.scheduled_date as string;
  const window = (job.arrival_window as string | null) ?? null;
  after(() => {
    notifyInstallBooked({
      customerId: (job.customer_id as string | null) ?? null,
      title: (job.title as string | null) ?? null,
      date,
      window,
    });
    notifyInstallerAssigned({
      jobId: id,
      installerId: (job.assigned_to as string | null) ?? null,
      crewId: (job.assigned_crew_id as string | null) ?? null,
      customerId: (job.customer_id as string | null) ?? null,
      title: (job.title as string | null) ?? null,
      date,
      window,
    });
  });
  revalidateJobEverywhere(id, (job.customer_id as string | null) ?? null);
  redirect(back);
}

/** Alert the customer AND the assigned installer/crew that an install moved.
 *  Best-effort: every send is guarded so one failure never blocks the others. */
async function alertReschedule(
  admin: ReturnType<typeof createAdminClient>,
  o: {
    customerId: string | null;
    installerId: string | null;
    crewId: string | null;
    title: string | null;
    window: string | null;
    newDate: string;
    actorId: string;
  },
): Promise<void> {
  const nice = new Date(`${o.newDate}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const win = o.window
    ? o.window.split("-").map((t) => to12(t.trim())).join("–")
    : null;

  // Customer: portal message + email + text.
  if (o.customerId) {
    const { data: c } = await admin
      .from("customers")
      .select("full_name, email, phone")
      .eq("id", o.customerId)
      .maybeSingle();
    const first = (c?.full_name as string | null)?.split(" ")[0] ?? "there";
    const line = `Your installation has been rescheduled to ${nice}${win ? ` (arriving ${win})` : ""}.`;
    await admin
      .from("messages")
      .insert({
        customer_id: o.customerId,
        channel: "client",
        author_id: o.actorId,
        body: `📅 ${line}`,
      })
      .then(() => {}, () => {});
    if (c?.email)
      await sendEmail({
        to: c.email as string,
        subject: "Your new installation date 🗓️",
        html: emailLayout(
          "Your installation has been rescheduled",
          `<p>Hi ${first},</p>
           <p>Just a heads-up — we've updated your flooring installation to a new date. Here are the latest details:</p>
           ${emailInfoCard(
             [
               { label: "New date", value: nice },
               ...(win ? [{ label: "Arrival window", value: win }] : []),
             ],
             { title: "Your installation" },
           )}
           <p>If this new time doesn't work for you, just reply and we'll happily sort it out. Thank you for your flexibility!</p>`,
          { label: "View your project", url: `${siteUrl()}/portal` },
          { preheader: line },
        ),
      }).catch(() => {});
    if (c?.phone)
      await sendSms(c.phone as string, `Cleveland Floor King: ${line}`).catch(
        () => {},
      );
  }

  // Installer (app login) and/or managed crew.
  const label = o.title || "an install";
  const instLine = `Install "${label}" was moved to ${nice}${win ? ` (${win})` : ""}.`;
  if (o.installerId) {
    const { data: p } = await admin
      .from("profiles")
      .select("email, phone")
      .eq("id", o.installerId)
      .maybeSingle();
    if (p?.email)
      await sendEmail({
        to: p.email as string,
        subject: "Install rescheduled",
        html: emailLayout("Install rescheduled", `<p>${instLine}</p>`, {
          label: "Open my schedule",
          url: `${siteUrl()}/installer`,
        }),
      }).catch(() => {});
    if (p?.phone)
      await sendSms(p.phone as string, `Floor King: ${instLine}`).catch(() => {});
  }
  if (o.crewId) {
    const { data: cr } = await admin
      .from("install_crews")
      .select("email, phone")
      .eq("id", o.crewId)
      .maybeSingle();
    if (cr?.email)
      await sendEmail({
        to: cr.email as string,
        subject: "Install rescheduled",
        html: emailLayout("Install rescheduled", `<p>${instLine}</p>`),
      }).catch(() => {});
    if (cr?.phone)
      await sendSms(cr.phone as string, `Floor King: ${instLine}`).catch(() => {});
  }
}

/** Move a booked install to a new date (drag-to-reschedule on the calendar).
 *  Preserves the job's duration, then alerts BOTH the customer and the assigned
 *  installer/crew. Staff can move any install; an installer can move one assigned
 *  to them. Alerts run after the response so the move feels instant. */
export async function rescheduleInstall(
  jobId: string,
  newDate: string,
  /** Optional target row on the installer grid: a user id, `crew:<id>`, or
   *  "unassigned". Staff only — reassigns the job to that installer/crew. */
  resourceId?: string,
  /** New arrival window "HH:MM-HH:MM" (or "" to clear). Omit to keep the
   *  existing window. */
  arrivalWindow?: string,
  /** Required when materials are not warehouse-ready. */
  materialsOverrideReason?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!jobId || !/^\d{4}-\d{2}-\d{2}$/.test(newDate))
    return { ok: false, error: "Missing job or a valid date." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again." };
  const { data: me } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role = (me?.role as string) ?? "";

  const admin = createAdminClient();
  const rescheduleColumns =
    "id, title, customer_id, assigned_to, assigned_crew_id, scheduled_date, scheduled_end, arrival_window, warehouse_ready_at, install_hold, customer:customers(cancelled_at)";
  let { data: job } = await admin
    .from("jobs")
    .select(rescheduleColumns)
    .eq("id", jobId)
    .maybeSingle();
  if (!job) {
    const fallback = await admin
      .from("jobs")
      .select(rescheduleColumns.replace(", install_hold", ""))
      .eq("id", jobId)
      .maybeSingle();
    job = fallback.data as typeof job;
  }
  if (!job) return { ok: false, error: "Job not found." };
  const movingCustomer = Array.isArray(job.customer) ? job.customer[0] : job.customer;
  if (!scheduleChangeAllowed((movingCustomer as { cancelled_at?: string | null } | null)?.cancelled_at)) {
    return { ok: false, error: "This customer is archived. Restore them before changing the install." };
  }

  const isStaff = ["admin", "office", "scheduler"].includes(role);
  const isAssigned = !!job.assigned_to && job.assigned_to === user.id;
  if (!isStaff && !isAssigned)
    return { ok: false, error: "You can only move installs assigned to you." };

  const existingHold = (job.install_hold as string | null) ?? null;
  const alreadyConfirmed =
    existingHold === "confirmed" ||
    (existingHold == null && !!job.scheduled_date);
  let nextHold: InstallHold = alreadyConfirmed ? "confirmed" : "requested";
  if (!alreadyConfirmed) {
    const mat = await classifyInstallBooking({
      jobId,
      db: admin,
      userId: user.id,
      overrideReason: materialsOverrideReason ?? null,
      scheduledDate: newDate,
    });
    if (!mat.ok) return { ok: false, error: mat.error };
    nextHold = mat.hold;
  }

  // Reassignment (installer grid): only staff may change WHO the job is on.
  let newInstaller = (job.assigned_to as string | null) ?? null;
  let newCrew = (job.assigned_crew_id as string | null) ?? null;
  let reassigned = false;
  if (resourceId != null && isStaff) {
    if (resourceId === "unassigned") {
      newInstaller = null;
      newCrew = null;
    } else if (resourceId.startsWith("crew:")) {
      newCrew = resourceId.slice(5);
      newInstaller = null;
    } else {
      newInstaller = resourceId;
    }
    reassigned =
      newInstaller !== ((job.assigned_to as string | null) ?? null) ||
      newCrew !== ((job.assigned_crew_id as string | null) ?? null);
  }

  const oldWindow = (job.arrival_window as string | null) ?? null;
  const nextWindow =
    arrivalWindow !== undefined ? arrivalWindow || null : oldWindow;
  const windowChanged = nextWindow !== oldWindow;

  const oldStart = (job.scheduled_date as string | null) ?? null;
  if (oldStart === newDate && !reassigned && !windowChanged) return { ok: true }; // nothing changed
  const oldEnd = (job.scheduled_end as string | null) || oldStart;
  let newEnd = newDate;
  if (oldStart && oldEnd) {
    const span = Math.max(
      0,
      Math.round((Date.parse(oldEnd) - Date.parse(oldStart)) / 86_400_000),
    );
    newEnd = addDaysYmd(newDate, span);
  }

  if (newInstaller || newCrew) {
    const { data: booked } = await admin
      .from("jobs")
      .select("id, assigned_to, assigned_crew_id, scheduled_date, scheduled_end")
      .not("scheduled_date", "is", null)
      .neq("status", "cancelled")
      .limit(500);
    const conflict = findInstallerScheduleConflict({
      jobId,
      installerProfileId: newInstaller,
      crewId: newCrew,
      start: newDate,
      end: newEnd,
      existing: (booked ?? []).map((j) => ({
        jobId: j.id as string,
        assignedTo: (j.assigned_to as string | null) ?? null,
        assignedCrewId: (j.assigned_crew_id as string | null) ?? null,
        start: j.scheduled_date as string,
        end: ((j.scheduled_end as string | null) ||
          (j.scheduled_date as string)) as string,
      })),
    });
    if (conflict) {
      return {
        ok: false,
        error:
          "That installer is already booked on overlapping dates. Pick another date or installer.",
      };
    }
  }

  const nextInstaller = reassigned
    ? newInstaller
    : ((job.assigned_to as string | null) ?? null);
  const nextCrew = reassigned
    ? newCrew
    : ((job.assigned_crew_id as string | null) ?? null);

  const { data: schedRes, error: schedErr } = await admin.rpc(
    "schedule_job_install_safe",
    {
      p_job_id: jobId,
      p_scheduled_date: newDate,
      p_scheduled_end: newEnd,
      p_assigned_to: nextInstaller,
      p_assigned_crew_id: nextCrew,
      p_arrival_window: nextWindow,
      p_set_arrival_window: arrivalWindow !== undefined,
      p_open_for_claim: false,
    },
  );
  if (schedErr) {
    if (isScheduleRpcUnavailable(schedErr)) {
      console.error("[schedule] schedule_job_install_safe unavailable", {
        op: "rescheduleInstall",
        jobId,
        code: schedErr.code ?? null,
        message: schedErr.message,
      });
      return { ok: false, error: SCHEDULE_UNAVAILABLE_MESSAGE };
    }
    return { ok: false, error: employeeScheduleError(schedErr.message) };
  } else {
    const body = schedRes as { ok?: boolean; error?: string } | null;
    if (body && body.ok === false) {
      return {
        ok: false,
        error: scheduleRpcFailureMessage(body, "Could not reschedule this install."),
      };
    }
  }

  await admin.from("jobs").update({ install_hold: nextHold }).eq("id", jobId);

  if (nextHold === "confirmed" && !alreadyConfirmed) {
    if (job.customer_id) {
      await advanceToNamedStage(
        job.customer_id as string,
        STAGE_INSTALL_SCHEDULED,
        jobId,
      );
    }
    after(() => {
      notifyInstallBooked({
        customerId: (job.customer_id as string | null) ?? null,
        title: (job.title as string | null) ?? null,
        date: newDate,
        window: nextWindow,
      });
      notifyInstallerAssigned({
        jobId,
        installerId: nextInstaller,
        crewId: nextCrew,
        customerId: (job.customer_id as string | null) ?? null,
        title: (job.title as string | null) ?? null,
        date: newDate,
        window: nextWindow,
      });
    });
  } else if (nextHold === "confirmed") {
    after(async () => {
      try {
        await alertReschedule(admin, {
          customerId: (job.customer_id as string | null) ?? null,
          installerId: newInstaller,
          crewId: newCrew,
          title: (job.title as string | null) ?? null,
          window: nextWindow,
          newDate,
          actorId: user.id,
        });
      } catch {
        /* alerts are best-effort */
      }
    });
  }

  revalidateJobEverywhere(jobId, (job.customer_id as string | null) ?? null);
  revalidatePath("/install-scheduler");
  revalidatePath("/installer");
  return { ok: true };
}

/** Set / change the install arrival window on a job (independent of booking). */
export async function setJobArrivalWindow(formData: FormData): Promise<void> {
  const id = str(formData.get("job_id"));
  const window = str(formData.get("arrival_window"));
  if (!id) return;
  const supabase = await createClient();
  await supabase
    .from("jobs")
    .update({ arrival_window: window || null })
    .eq("id", id);
  revalidatePath(`/jobs/${id}`);
  if (formData.get("customer_id")) {
    revalidatePath(`/customers/${str(formData.get("customer_id"))}`);
  }
}

/**
 * Reserve stock and write the draft purchase orders now, so the job page shows
 * them the moment it opens. Elevated: the trigger may be a customer's portal
 * approval. A purchasing failure never undoes the job — the work-order lines
 * are already saved, and purchasing can be re-run from the job.
 */
async function prepareMaterialsNow(jobId: string): Promise<void> {
  try {
    await prepareJobMaterialsFor(jobId, { admin: true });
  } catch (error) {
    console.error("[ensureJobForEstimate] materials prep failed", jobId, error);
  }
}

/** Create a job from an estimate (uses the accepted option, or the first one). */
/**
 * Create the job for an approved estimate — idempotent and reusable. Runs with
 * the service-role client so it works from ANY trigger: a staff "Create job"
 * click OR a customer approving in the portal (whose RLS session can't insert
 * jobs). Returns the job id (existing or new), or null on failure. Never throws
 * into the caller, so an approval is never blocked by a job-creation hiccup.
 */
export async function ensureJobForEstimate(
  estimateId: string,
  createdBy: string | null = null,
): Promise<string | null> {
  if (!estimateId) return null;
  try {
    const admin = createAdminClient();
    const { data: est } = await admin
      .from("estimates")
      .select(
        "id, customer_id, title, accepted_option_id, job_description, service_address_id, status, approval_stale, current_approval_snapshot_id",
      )
      .eq("id", estimateId)
      .maybeSingle();
    if (!est) return null;

    // F7: only create ops jobs from a non-stale approved commercial snapshot.
    // Existing job (idempotent) may still be returned even if estimate later drifts.
    let optionId = (est.accepted_option_id as string | null) ?? null;
    if (!optionId) {
      const { data: opt } = await admin
        .from("estimate_options")
        .select("id")
        .eq("estimate_id", estimateId)
        .order("position", { ascending: true })
        .limit(1)
        .maybeSingle();
      optionId = (opt?.id as string) ?? null;
    }

    const { data: existing } = await admin
      .from("jobs")
      .select("id")
      .eq("estimate_id", estimateId)
      .limit(1)
      .maybeSingle();
    if (existing) {
      const approvedFresh =
        (est.status as string) === "approved" &&
        est.approval_stale !== true &&
        !!est.current_approval_snapshot_id;
      if (approvedFresh) {
        const restamp = await restampJobScopeIfPristine(admin, existing.id as string);
        // A restamped job had no purchase orders yet: write them for the new scope.
        if (restamp.restamped) await prepareMaterialsNow(existing.id as string);
        if (restamp.restamped && optionId) {
          const { data: optLines } = await admin
            .from("estimate_line_items")
            .select("*")
            .eq("option_id", optionId);
          const lines = (optLines ?? []) as EstimateLineItem[];
          await admin
            .from("jobs")
            .update({
              option_id: optionId,
              estimated_labor_cost: estimatedLaborCostForOption(lines),
              estimated_material_cost: estimatedMaterialCostForOption(lines),
            })
            .eq("id", existing.id);
        } else if (!restamp.restamped) {
          await seedJobScopeIfEmpty(admin, existing.id as string);
        }
      } else {
        await seedJobScopeIfEmpty(admin, existing.id as string);
      }
      return existing.id as string;
    }

    if ((est.status as string) !== "approved") return null;
    if (est.approval_stale === true) return null;
    if (!est.current_approval_snapshot_id) return null;

    // Idempotent: one job per estimate (covers double-clicks AND a staff click
    // racing the portal approval). Existing jobs handled above.

    // Snapshot the estimate's isolated MATERIAL + LABOR cost onto the job —
    // written ONCE here, at approval (the estimate flow, NOT the costing/bill
    // views). Those views only read these later; nothing there overwrites them.
    let estimatedLaborCost: number | null = null;
    let estimatedMaterialCost: number | null = null;
    if (optionId) {
      const { data: optLines } = await admin
        .from("estimate_line_items")
        .select("*")
        .eq("option_id", optionId);
      const lines = (optLines ?? []) as EstimateLineItem[];
      estimatedLaborCost = estimatedLaborCostForOption(lines);
      estimatedMaterialCost = estimatedMaterialCostForOption(lines);
    }

    const { data: cust } = await admin
      .from("customers")
      .select("street, city, state, zip, cancelled_at")
      .eq("id", est.customer_id as string)
      .maybeSingle();
    if (
      cust &&
      (await refuseNewActiveWorkForCustomer(admin, est.customer_id as string))
    ) {
      return null;
    }

    // Site address: the estimate's chosen service address if set, else the
    // account's primary address.
    const svcId = (est.service_address_id as string | null) ?? null;
    let site = {
      street: cust?.street ?? null,
      city: cust?.city ?? null,
      state: cust?.state ?? null,
      zip: cust?.zip ?? null,
    };
    if (svcId) {
      const { data: sa } = await admin
        .from("service_addresses")
        .select("street, city, state, zip")
        .eq("id", svcId)
        .maybeSingle();
      if (sa)
        site = {
          street: (sa.street as string) ?? null,
          city: (sa.city as string) ?? null,
          state: (sa.state as string) ?? null,
          zip: (sa.zip as string) ?? null,
        };
    }

    const baseRow = {
      customer_id: est.customer_id,
      estimate_id: estimateId,
      option_id: optionId,
      service_address_id: svcId,
      title: (est.title as string) || "Job",
      notes: (est.job_description as string | null) || null,
      created_by: createdBy,
      site_street: site.street,
      site_city: site.city,
      site_state: site.state,
      site_zip: site.zip,
    };
    let { data: job, error } = await admin
      .from("jobs")
      .insert({
        ...baseRow,
        estimated_labor_cost: estimatedLaborCost,
        estimated_material_cost: estimatedMaterialCost,
      })
      .select("id")
      .single();
    if (error) {
      // Concurrent approval race: another writer won the unique estimate_id slot.
      if (error.code === "23505") {
        const { data: raced } = await admin
          .from("jobs")
          .select("id")
          .eq("estimate_id", estimateId)
          .limit(1)
          .maybeSingle();
        if (raced?.id) {
          await seedJobScopeIfEmpty(admin, raced.id as string);
          return raced.id as string;
        }
      }
      // Pre-migration fallback (0123 / 0124 not run yet): create the job without
      // the cost snapshots rather than blocking the win.
      ({ data: job, error } = await admin
        .from("jobs")
        .insert(baseRow)
        .select("id")
        .single());
    }
    if (error || !job) return null;

    // Operational scope: copy estimate lines into job_line_items immediately so
    // WO / staging / stock / PO / installer all share one job-owned source.
    // Idempotent — skips if lines already exist (race / retry).
    await seedJobScopeIfEmpty(admin, job.id as string);

    // Reserve stock + build POs for special-order items before the page moves
    // on, so the job never opens looking like nothing was ordered.
    await prepareMaterialsNow(job.id as string);

    revalidatePath("/jobs");
    if (est.customer_id) revalidatePath(`/customers/${est.customer_id}`);
    return job.id as string;
  } catch {
    return null;
  }
}

export async function createJobFromEstimate(formData: FormData): Promise<void> {
  const estimateId = str(formData.get("estimate_id"));
  if (!estimateId) return;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const jobId = await ensureJobForEstimate(estimateId, user?.id ?? null);
  if (jobId) redirect(`/jobs/${jobId}?created=1`);
  redirect(
    `/estimates/${estimateId}?job_error=${encodeURIComponent(
      "A job was not created. The estimate has to be approved on the current snapshot. Open the existing job if one is already on this estimate.",
    )}`,
  );
}

/**
 * `createJob` lived here: it made a work order titled literally "Job" with
 * nothing on it, then dropped you on the work order to fill in the blanks — and
 * the roll-up flagged the result as a stray click, safe to delete. Worse, it
 * nudged the pipeline off the deposit stage unconditionally, so starting a job
 * for someone still on "New Lead" teleported them into Materials & Warehouse
 * with no quote sent and no money taken.
 *
 * Starting work for an existing customer now goes through /jobs/new, which asks
 * what the work is and where, can hang it off an estimate that already exists,
 * and only advances the pipeline when the account is actually sold. See
 * `createJobForCustomer` in src/app/(app)/jobs/new/actions.ts.
 */

/** Change which address a job is for — refills its site_* fields to match. */
export async function setJobAddress(formData: FormData): Promise<void> {
  const id = str(formData.get("job_id"));
  if (!id) return;
  let serviceAddressId = str(formData.get("service_address_id")) || null;
  const supabase = await createClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("customer_id")
    .eq("id", id)
    .maybeSingle();
  if (!job) return;

  /**
   * Add the address here, rather than sending you away to create it.
   *
   * A job could only be pointed at a site that ALREADY existed, so using a
   * second address meant leaving the work order, adding it on the customer's
   * file, and coming back. That's why 32 of 36 live jobs carry a loose street
   * copied off the account instead of a real, reusable job site — the path of
   * least resistance was to not use the feature.
   *
   * Anything typed here is saved against the CUSTOMER, so the next job at that
   * property just picks it from the list.
   */
  const newStreet = str(formData.get("new_street"));
  const newLabel = str(formData.get("new_label"));
  if (!serviceAddressId && (newStreet || newLabel)) {
    const { data: created } = await supabase
      .from("service_addresses")
      .insert({
        customer_id: job.customer_id as string,
        label: newLabel || null,
        street: newStreet || null,
        city: str(formData.get("new_city")) || null,
        state: str(formData.get("new_state")) || null,
        zip: str(formData.get("new_zip")) || null,
      })
      .select("id")
      .single();
    serviceAddressId = (created?.id as string) ?? null;
  }

  let site = { street: null, city: null, state: null, zip: null } as {
    street: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  };
  if (serviceAddressId) {
    const { data: sa } = await supabase
      .from("service_addresses")
      .select("street, city, state, zip")
      .eq("id", serviceAddressId)
      .maybeSingle();
    site = {
      street: (sa?.street as string) ?? null,
      city: (sa?.city as string) ?? null,
      state: (sa?.state as string) ?? null,
      zip: (sa?.zip as string) ?? null,
    };
  } else {
    const { data: cust } = await supabase
      .from("customers")
      .select("street, city, state, zip")
      .eq("id", job.customer_id as string)
      .maybeSingle();
    site = {
      street: (cust?.street as string) ?? null,
      city: (cust?.city as string) ?? null,
      state: (cust?.state as string) ?? null,
      zip: (cust?.zip as string) ?? null,
    };
  }

  await supabase
    .from("jobs")
    .update({
      service_address_id: serviceAddressId,
      site_street: site.street,
      site_city: site.city,
      site_state: site.state,
      site_zip: site.zip,
    })
    .eq("id", id);
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  revalidatePath("/warehouse");
}

export async function updateJob(
  _prev: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const id = str(formData.get("id"));
  if (!id) return { error: "Missing job id." };

  // Job EDIT only — title, status, delivery, site, notes. The install DATE and
  // INSTALLER are owned solely by the "Schedule install" flow (bookInstall), so
  // this form can't produce a half-booked state (dated but still "unscheduled",
  // still on the claim board, no arrival window). See job-form.tsx.
  const profile = await getProfile();
  if (
    !profile ||
    !["admin", "office", "sales_manager", "scheduler"].includes(profile.role)
  ) {
    return { error: "Not authorized." };
  }
  const supabase = await createClient();
  const newStatus = (str(formData.get("status")) || "unscheduled") as JobStatus;
  const { data: prior } = await supabase
    .from("jobs")
    .select("status, completed_at, customer_id")
    .eq("id", id)
    .maybeSingle();
  if (!prior) return { error: "Job not found." };
  const from = (prior.status as JobStatus) ?? "unscheduled";
  const gate = assessJobStatusTransition(from, newStatus);
  if (!gate.ok) return { error: gate.error };
  if (jobStatusChangeIsNewActiveWork(from, newStatus)) {
    const blocked = await refuseNewActiveWorkForCustomer(
      supabase,
      (prior.customer_id as string | null) ?? null,
    );
    if (blocked) return { error: blocked };
  }
  if (newStatus === "cancelled") {
    const cancelled = await cancelJobWithReservations(supabase, id);
    if (!cancelled.ok) return { error: cancelled.error };
  }

  const patch = {
    title: nullable(formData.get("title")),
    ...jobStatusUpdatePatch(
      newStatus,
      (prior.completed_at as string | null) ?? null,
    ),
    site_street: nullable(formData.get("site_street")),
    site_city: nullable(formData.get("site_city")),
    site_state: nullable(formData.get("site_state")),
    site_zip: nullable(formData.get("site_zip")),
    notes: nullable(formData.get("notes")),
    delivery_type: (str(formData.get("delivery_type")) ||
      "deliver") as JobDeliveryType,
  };
  const expectedUpdatedAt = str(formData.get("expected_updated_at"));
  let update = supabase.from("jobs").update(patch).eq("id", id);
  if (newStatus === "cancelled") {
    update = update.eq("status", "cancelled");
  } else {
    update = update.eq("status", from);
    if (expectedUpdatedAt) update = update.eq("updated_at", expectedUpdatedAt);
  }
  const guarded =
    newStatus === "cancelled"
      ? update
      : prior.completed_at
        ? update.eq("completed_at", prior.completed_at as string)
        : update.is("completed_at", null);
  const { data: saved, error } = await guarded.select("id").maybeSingle();
  if (error) {
    console.error("[updateJob]", error.code);
    return { error: "This job could not be saved. Refresh and try again." };
  }
  if (!saved) return { error: JOB_CHANGED_MESSAGE };

  const customerId = (prior.customer_id as string | null) ?? null;
  // Completing / starting a job here advances the pipeline stage too, matching
  // the quick-status path (otherwise the dashboard/pipeline stay behind).
  if (customerId) {
    if (newStatus === "completed")
      await advanceToNamedStage(customerId, STAGE_INSTALLED, id);
    else if (newStatus === "in_progress")
      // Starting work now lands on its own stage. It used to advance only as far
      // as "Install Scheduled", so a job being worked on read the same as one
      // merely booked.
      await advanceToNamedStage(customerId, STAGE_INSTALL_IN_PROGRESS, id);
  }
  if (newStatus === "cancelled") {
    revalidatePath("/inventory");
    revalidatePath("/warehouse");
  }
  revalidateJobEverywhere(id, customerId);
  return { error: null, ok: true };
}

/** Quick status change (also usable by assigned crew from the field). */
export async function setJobStatus(formData: FormData): Promise<void> {
  const result = await commitJobStatus(formData);
  if (result.error) throw new Error(result.error);
}

/** Same write as setJobStatus, with an employee-safe error for the field UI. */
export async function setJobStatusFeedback(
  formData: FormData,
): Promise<{ error: string | null }> {
  return commitJobStatus(formData);
}

async function commitJobStatus(
  formData: FormData,
): Promise<{ error: string | null }> {
  const id = str(formData.get("id"));
  const status = str(formData.get("status")) as JobStatus;
  const intent =
    status === "completed" ? "complete" : status === "in_progress" ? "start" : "other";
  if (!id || !status) {
    return { error: jobStatusEmployeeMessage(intent, "missing") };
  }

  const profile = await getProfile();
  if (!profile || !fieldStatusChangeAllowed(profile.role, status)) {
    return { error: jobStatusEmployeeMessage(intent, "forbidden") };
  }
  const supabase = await createClient();
  const { data: prior } = await supabase
    .from("jobs")
    .select("status, completed_at, assigned_to")
    .eq("id", id)
    .maybeSingle();
  if (!prior) return { error: jobStatusEmployeeMessage(intent, "missing") };
  // Installation status is a jobs UPDATE. That stays on assigned_to (RLS
  // jobs_crew_update). A login linked only through assigned_crew_id may see
  // the job, add photos, sign, and report a problem, and still cannot start
  // or complete it. Collection stays on assigned_to as well.
  if (profile.role === "crew" && prior.assigned_to !== profile.id) {
    return { error: jobStatusEmployeeMessage(intent, "forbidden") };
  }
  const from = (prior.status as JobStatus) ?? "unscheduled";
  const gate = assessJobStatusTransition(from, status);
  if (!gate.ok) {
    return { error: jobStatusEmployeeMessage(intent, "blocked", from) };
  }
  if (jobStatusChangeIsNewActiveWork(from, status)) {
    const blocked = await refuseNewActiveWorkForJob(supabase, id);
    if (blocked) return { error: blocked };
  }
  if (status === "cancelled") {
    const cancelled = await cancelJobWithReservations(supabase, id);
    if (!cancelled.ok) return { error: cancelled.error };
    const { data: job } = await supabase
      .from("jobs")
      .select("customer_id")
      .eq("id", id)
      .maybeSingle();
    revalidatePath("/inventory");
    revalidatePath("/warehouse");
    revalidateJobEverywhere(id, (job?.customer_id as string | null) ?? null);
    return { error: null };
  }
  const patch = jobStatusUpdatePatch(
    status,
    (prior?.completed_at as string | null) ?? null,
  );
  const update = supabase.from("jobs").update(patch).eq("id", id).eq("status", from);
  const guarded = prior.completed_at
    ? update.eq("completed_at", prior.completed_at as string)
    : update.is("completed_at", null);
  const { data: saved, error: updateError } = await guarded.select("id").maybeSingle();
  if (updateError) {
    console.error("[commitJobStatus]", updateError.code);
    return { error: jobStatusEmployeeMessage(intent, "save") };
  }
  if (!saved) return { error: jobStatusEmployeeMessage(intent, "stale") };

  const { data: job } = await supabase
    .from("jobs")
    .select("customer_id, title")
    .eq("id", id)
    .maybeSingle();
  const customerId = (job?.customer_id as string | null) ?? null;
  if (customerId) {
    // Finishing advances to "Installed – Follow-up"; starting advances to
    // "Install Scheduled" if it lagged (both forward-only).
    if (status === "completed")
      await advanceToNamedStage(customerId, STAGE_INSTALLED, id);
    else if (status === "in_progress")
      await advanceToNamedStage(customerId, STAGE_INSTALL_IN_PROGRESS, id);
  }
  if (status === "completed") {
    const {
      data: { user: actor },
    } = await supabase.auth.getUser();
    const bal = await getJobOpenBalance(id).catch(() => ({ balance: 0 }));
    await onJobCompletedOps({
      jobId: id,
      customerId,
      actorId: actor?.id ?? null,
      title: (job?.title as string | null) ?? null,
      openBalance: bal.balance,
      db: supabase,
    });
  }

  // Fan out to every view that shows the job (installer, warehouse, board,
  // calendar, pipeline, dashboard, customer file) — not just the jobs list.
  revalidateJobEverywhere(id, customerId);
  return { error: null };
}

/** Email the customer their scheduled install date. */
export async function emailJobSchedule(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("title, scheduled_date, customer:customers(full_name, email)")
    .eq("id", id)
    .maybeSingle();
  const cust = job?.customer as unknown as {
    full_name: string | null;
    email: string | null;
  } | null;
  if (cust?.email) {
    const dateStr = job?.scheduled_date
      ? new Date(job.scheduled_date as string).toLocaleDateString("en-US", {
          weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : "soon";
    await sendEmail({
      to: cust.email,
      subject: "Your installation is scheduled",
      html: emailLayout(
        "Your installation is scheduled",
        `<p>Hi ${cust.full_name?.split(" ")[0] ?? "there"},</p>
         <p>Your flooring installation${job?.title ? ` (${job.title})` : ""} is scheduled for <strong>${dateStr}</strong>. We'll see you then!</p>`,
        { label: "View your project", url: `${siteUrl()}/portal` },
      ),
    });
  }
  revalidatePath(`/jobs/${id}`);
}

// --- Job board (installers claim open jobs) ---------------------------------

export async function postJobToBoard(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  await supabase.from("jobs").update({ open_for_claim: true }).eq("id", id);
  // Target window + expected duration for installers claiming it. Separate update
  // so a pre-migration DB (columns not added yet) can't block posting.
  const wantedStart = str(formData.get("wanted_start")) || null;
  const wantedEnd = str(formData.get("wanted_end")) || null;
  const daysRaw = str(formData.get("expected_days"));
  const expectedDays = daysRaw ? Math.max(0, parseFloat(daysRaw)) || null : null;
  if (wantedStart || wantedEnd || expectedDays) {
    await supabase
      .from("jobs")
      .update({
        board_wanted_start: wantedStart,
        board_wanted_end: wantedEnd,
        board_expected_days: expectedDays,
      })
      .eq("id", id);
  }
  // Targeting: specific installers, or everyone (empty). Separate update so a
  // pre-migration DB can't block posting. Always set so re-posting to everyone
  // clears any prior targeting.
  const installerIds = formData.getAll("installer_ids").map(String).filter(Boolean);
  await supabase
    .from("jobs")
    .update({ board_installer_ids: installerIds.length ? installerIds : null })
    .eq("id", id);
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/board");
}

/** Change the dates the customer wants the job done. Works whether the job is on
 *  the board OR already sent to an installer. If an installer/crew is on it, they
 *  get a text/email about the new requested window. */
export async function updateWantedDates(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  const wantedStart = str(formData.get("wanted_start")) || null;
  const wantedEnd = str(formData.get("wanted_end")) || null;
  const daysRaw = str(formData.get("expected_days"));
  const expectedDays = daysRaw ? Math.max(0, parseFloat(daysRaw)) || null : null;
  await supabase
    .from("jobs")
    .update({
      board_wanted_start: wantedStart,
      board_wanted_end: wantedEnd,
      board_expected_days: expectedDays,
    })
    .eq("id", id);

  const { data: job } = await supabase
    .from("jobs")
    .select("customer_id, assigned_to, assigned_crew_id, title")
    .eq("id", id)
    .maybeSingle();

  // Tell the assigned installer/crew about the new requested window (best-effort).
  if (job && (wantedStart || wantedEnd) && (job.assigned_to || job.assigned_crew_id)) {
    const fmt = (d: string) =>
      new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const win = wantedStart
      ? `${fmt(wantedStart)}${wantedEnd ? ` – ${fmt(wantedEnd)}` : ""}`
      : "updated";
    const line = `Requested dates for "${(job.title as string) || "an install"}" changed to ${win}.`;
    try {
      if (job.assigned_to) {
        const { data: p } = await supabase
          .from("profiles")
          .select("email, phone")
          .eq("id", job.assigned_to)
          .maybeSingle();
        if (p?.email)
          await sendEmail({
            to: p.email as string,
            subject: "Requested install dates changed",
            html: emailLayout("Requested dates updated", `<p>${line}</p>`, {
              label: "Open my schedule",
              url: `${siteUrl()}/installer`,
            }),
          }).catch(() => {});
        if (p?.phone) await sendSms(p.phone as string, `Floor King: ${line}`).catch(() => {});
      }
      if (job.assigned_crew_id) {
        const { data: cr } = await supabase
          .from("install_crews")
          .select("email, phone")
          .eq("id", job.assigned_crew_id)
          .maybeSingle();
        if (cr?.email)
          await sendEmail({
            to: cr.email as string,
            subject: "Requested install dates changed",
            html: emailLayout("Requested dates updated", `<p>${line}</p>`),
          }).catch(() => {});
        if (cr?.phone) await sendSms(cr.phone as string, `Floor King: ${line}`).catch(() => {});
      }
    } catch {
      /* best-effort */
    }
  }

  revalidateJobEverywhere(id, (job?.customer_id as string | null) ?? null);
  revalidatePath("/board");
}

export async function unpostJobFromBoard(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  await supabase.from("jobs").update({ open_for_claim: false }).eq("id", id);
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/board");
}

/** Repost a job to the board MID-JOB — the assigned installer fell through, so
 *  clear the installer/crew and reopen it for anyone to claim, keeping the
 *  scheduled date as the target. Works from any status. */
export async function repostJobToBoard(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("customer_id")
    .eq("id", id)
    .maybeSingle();
  await supabase
    .from("jobs")
    .update({ open_for_claim: true, assigned_to: null, assigned_crew_id: null })
    .eq("id", id);
  // Reposting clears the fallen-through installer and reopens it. Target specific
  // installers if chosen, else everyone. Separate/guarded so a pre-migration DB
  // can't block it.
  const installerIds = formData.getAll("installer_ids").map(String).filter(Boolean);
  await supabase
    .from("jobs")
    .update({ board_installer_ids: installerIds.length ? installerIds : null })
    .eq("id", id);
  revalidateJobEverywhere(id, (job?.customer_id as string | null) ?? null);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

/** An installer files a CLAIM REQUEST on a posted job (Option B: you approve). */
export async function applyToJob(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  if (!jobId) return;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  // Only a genuinely-claimable (posted) job can be requested — guards against a
  // stale board tab requesting a job that was un-posted or already assigned.
  const { data: openJob } = await supabase
    .from("jobs")
    .select("id")
    .eq("id", jobId)
    .eq("open_for_claim", true)
    .is("assigned_to", null)
    .maybeSingle();
  if (!openJob) {
    revalidatePath("/board");
    return;
  }
  await supabase
    .from("job_applications")
    .upsert(
      { job_id: jobId, installer_id: user.id, status: "applied" },
      { onConflict: "job_id,installer_id" },
    );
  revalidatePath("/board");
  revalidatePath("/installer");
  revalidatePath(`/jobs/${jobId}`);

  // Tell the office a claim request came in — email + text, best-effort.
  after(async () => {
    try {
      const admin = createAdminClient();
      const { data: job } = await admin
        .from("jobs")
        .select("title, customer:customers(full_name)")
        .eq("id", jobId)
        .maybeSingle();
      const { data: me } = await admin
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();
      const cust = job?.customer as { full_name: string | null } | { full_name: string | null }[] | null;
      const custName =
        (Array.isArray(cust) ? cust[0]?.full_name : cust?.full_name) ??
        (job?.title as string | null) ??
        "a job";
      const installer = (me?.full_name as string | null) ?? "An installer";
      const line = `${installer} wants to claim ${custName}. Approve it on the job board.`;
      const url = `${siteUrl()}/jobs/${jobId}`;
      const { data: owners } = await admin
        .from("profiles")
        .select("email, phone")
        .in("role", ["admin", "office"]);
      for (const o of owners ?? []) {
        if (o.email)
          await sendEmail({
            to: o.email as string,
            subject: `Claim request: ${custName}`,
            html: emailLayout("Job board — claim request", `<p>${line}</p>`, {
              label: "Review & approve",
              url,
            }),
          }).catch(() => {});
        if (o.phone)
          await sendSms(o.phone as string, `Floor King: ${line} ${url}`).catch(() => {});
      }
    } catch {
      /* notifications are best-effort */
    }
  });
}

export async function withdrawApplication(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  if (!jobId) return;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  await supabase
    .from("job_applications")
    .delete()
    .eq("job_id", jobId)
    .eq("installer_id", user.id);
  revalidatePath("/board");
  revalidatePath("/installer");
  revalidatePath(`/jobs/${jobId}`);
}

/** Scheduler assigns an applicant — the job becomes theirs and leaves the board. */
export async function assignInstaller(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  const installerId = str(formData.get("installer_id"));
  if (!jobId || !installerId) return;
  const supabase = await createClient();
  const { data: job } = await supabase
    .from("jobs")
    .select("scheduled_date, scheduled_end, arrival_window")
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return;
  const assignmentBlocked = await refuseNewActiveWorkForJob(supabase, jobId);
  if (assignmentBlocked) {
    throw new Error(
      job.scheduled_date ? ARCHIVED_CUSTOMER_SCHEDULE_ERROR : assignmentBlocked,
    );
  }

  if (job.scheduled_date) {
    const mat = await enforceMaterialsReadyForSchedule({
      jobId,
      db: supabase,
      userId: (await supabase.auth.getUser()).data.user?.id ?? null,
      overrideReason: str(formData.get("materials_override_reason")) || null,
      scheduledDate: job.scheduled_date as string,
    });
    if (!mat.ok) throw new Error(mat.error);
    const { data: schedRes, error: schedErr } = await supabase.rpc(
      "schedule_job_install_safe",
      {
        p_job_id: jobId,
        p_scheduled_date: job.scheduled_date as string,
        p_scheduled_end: (job.scheduled_end as string | null) ?? null,
        p_assigned_to: installerId,
        p_assigned_crew_id: null,
        p_arrival_window: (job.arrival_window as string | null) ?? null,
        p_set_arrival_window: false,
        p_open_for_claim: false,
      },
    );
    if (schedErr) {
      if (isScheduleRpcUnavailable(schedErr)) {
        console.error("[schedule] schedule_job_install_safe unavailable", {
          op: "assignInstaller",
          jobId,
          code: schedErr.code ?? null,
          message: schedErr.message,
        });
        throw new Error(SCHEDULE_UNAVAILABLE_MESSAGE);
      }
      throw new Error(employeeScheduleError(schedErr.message));
    }
    const body = schedRes as { ok?: boolean; error?: string; code?: string } | null;
    if (body && body.ok === false) {
      throw new Error(scheduleRpcFailureMessage(body, "Could not assign installer (schedule conflict)."));
    }
  } else {
    // Undated board assign — keep unscheduled. Never invent a scheduled
    // status without a date, and do not skip the materials-ready gate.
    await supabase
      .from("jobs")
      .update({
        assigned_to: installerId,
        open_for_claim: false,
      })
      .eq("id", jobId);
  }
  await supabase
    .from("job_applications")
    .update({ status: "accepted" })
    .eq("job_id", jobId)
    .eq("installer_id", installerId);
  await supabase
    .from("job_applications")
    .update({ status: "declined" })
    .eq("job_id", jobId)
    .neq("installer_id", installerId);
  // Keep the crew in sync + ripple the assignment to every view.
  const { data: cur } = await supabase
    .from("jobs")
    .select("customer_id, assigned_crew_id")
    .eq("id", jobId)
    .maybeSingle();
  if (!cur?.assigned_crew_id) {
    const crewId = await ensureCrewForProfile(supabase, installerId);
    if (crewId)
      await supabase.from("jobs").update({ assigned_crew_id: crewId }).eq("id", jobId);
  }
  // Dated claim = scheduled. Undated claim only assigns the installer.
  if (job.scheduled_date && cur?.customer_id)
    await advanceToNamedStage(cur.customer_id as string, STAGE_INSTALL_SCHEDULED, jobId);
  if (job.scheduled_date) await ensureWarehouseSubmitted(jobId);
  revalidateJobEverywhere(jobId, cur?.customer_id as string | null);
}

// --- Warehouse --------------------------------------------------------------

type WhDb = Awaited<ReturnType<typeof createClient>>;

function fmtDay(d: string | null | undefined): string {
  if (!d) return "TBD";
  return new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Warehouse-role team members (id, name, email). */
async function warehouseUsers(
  db: WhDb,
): Promise<{ id: string; name: string; email: string | null }[]> {
  const { data } = await db
    .from("profiles")
    .select("id, full_name, email")
    .eq("role", "warehouse");
  return (data ?? []).map((p) => ({
    id: p.id as string,
    name: (p.full_name as string) || (p.email as string) || "Warehouse",
    email: (p.email as string) || null,
  }));
}

/** True when this job is a customer-order job that may not be staged yet. */
async function customerOrderJobStagingBlock(
  db: WhDb,
  jobId: string,
): Promise<string | null> {
  const { data: order } = await db
    .from("orders")
    .select("id, status, stock_status")
    .eq("job_id", jobId)
    .maybeSingle();
  if (!order) return null;
  return customerOrderStagingBlockMessage({
    status: order.status as string,
    stockStatus: order.stock_status as string,
  });
}

/**
 * Send a scheduled job to the warehouse ONCE — assigns a person (auto if there's
 * a single warehouse user, else leaves it open) and notifies them. No-op if the
 * job isn't scheduled yet or was already submitted. Runs elevated so it works no
 * matter which role scheduled the install (warehouse/customers/profiles reads
 * are otherwise RLS-restricted).
 *
 * Customer-order jobs additionally require owner approval + in_stock. Other
 * install jobs are unchanged.
 */
async function ensureWarehouseSubmitted(
  jobId: string,
  opts?: { force?: boolean },
): Promise<{ error: string | null }> {
  const db = createAdminClient() as unknown as WhDb;
  const { data: job } = await db
    .from("jobs")
    .select(
      "id, title, scheduled_date, warehouse_submitted_at, warehouse_assigned_to, site_street, site_city, site_state, customer:customers(full_name, cancelled_at)",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return { error: "That job no longer exists." };
  if (job.warehouse_submitted_at) return { error: null };
  const warehouseBlocked = await refuseNewActiveWorkForJob(db, jobId);
  if (warehouseBlocked) return { error: warehouseBlocked };
  // Installs go to the warehouse once scheduled; cash-and-carry / pickup orders
  // go when explicitly sent (force), since they have no install date.
  if (!job.scheduled_date && !opts?.force) return { error: null };

  const orderBlock = await customerOrderJobStagingBlock(db, jobId);
  if (orderBlock) return { error: orderBlock };

  const whu = await warehouseUsers(db);
  let assignee = (job.warehouse_assigned_to as string | null) ?? null;
  if (!assignee && whu.length === 1) assignee = whu[0].id;

  const { data: submitted } = await db
    .from("jobs")
    .update({
      warehouse_submitted_at: new Date().toISOString(),
      warehouse_assigned_to: assignee,
    })
    .eq("id", jobId)
    .is("warehouse_submitted_at", null)
    .select("id")
    .maybeSingle();
  if (!submitted) return { error: null };

  const cust = job.customer as unknown as { full_name: string | null } | null;
  const custName = cust?.full_name ?? "Customer";
  const site = [job.site_street, job.site_city, job.site_state]
    .filter(Boolean)
    .join(", ");
  const recipients = assignee ? whu.filter((u) => u.id === assignee) : whu;
  for (const u of recipients) {
    if (!u.email) continue;
    await sendEmail({
      to: u.email,
      subject: `🧰 New job to prep — ${custName}`,
      html: emailLayout(
        "New job to stage",
        `<p><strong>${custName}</strong>${job.title ? ` — ${job.title}` : ""}</p>
         <p>${job.scheduled_date ? `Install: <strong>${fmtDay(job.scheduled_date as string)}</strong>` : "<strong>Cash &amp; carry — cut for pickup</strong>"}${site ? ` · ${site}` : ""}</p>
         <p>Open it in the warehouse and <strong>accept</strong> it to get started.</p>`,
        { label: "Open warehouse", url: `${siteUrl()}/warehouse` },
      ),
    });
  }
  return { error: null };
}

/** Send a job to the warehouse now (cash-and-carry / pickup — no install date).
 *  Callable directly (e.g. from order approval) or via the form wrapper. */
export async function sendJobToWarehouse(
  jobId: string,
): Promise<{ error: string | null }> {
  if (!jobId) return { error: "Missing job." };
  const result = await ensureWarehouseSubmitted(jobId, { force: true });
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/warehouse");
  return result;
}

export async function submitJobToWarehouse(formData: FormData): Promise<void> {
  const id = warehouseJobIdFromForm(formData);
  if (!id) return;
  await sendJobToWarehouse(id);
}

/** Office/admin: assign (or change) which warehouse person preps a job. */
export async function assignWarehousePerson(
  formData: FormData,
): Promise<void> {
  const id = str(formData.get("job_id"));
  if (!id) return;
  const personId = str(formData.get("warehouse_person_id")) || null;
  const supabase = await createClient();
  const assignBlocked = await refuseNewActiveWorkForJob(supabase, id);
  if (assignBlocked) throw new Error(assignBlocked);
  await supabase
    .from("jobs")
    .update({ warehouse_assigned_to: personId })
    .eq("id", id);

  if (personId) {
    const { data: p } = await supabase
      .from("profiles")
      .select("email, full_name")
      .eq("id", personId)
      .maybeSingle();
    const { data: job } = await supabase
      .from("jobs")
      .select("title, scheduled_date, customer:customers(full_name)")
      .eq("id", id)
      .maybeSingle();
    const cust = job?.customer as unknown as { full_name: string | null } | null;
    if (p?.email) {
      await sendEmail({
        to: p.email as string,
        subject: `🧰 You're assigned to prep — ${cust?.full_name ?? "a job"}`,
        html: emailLayout(
          "You've been assigned a job to stage",
          `<p><strong>${cust?.full_name ?? "Customer"}</strong>${job?.title ? ` — ${job.title}` : ""}</p>
           <p>Install: <strong>${fmtDay(job?.scheduled_date as string)}</strong></p>
           <p>Open it in the warehouse and <strong>accept</strong> it to get started.</p>`,
          { label: "Open warehouse", url: `${siteUrl()}/warehouse` },
        ),
      });
    }
  }
  revalidatePath("/warehouse");
  revalidatePath(`/jobs/${id}`);
}

/**
 * Warehouse accepts a job — must acknowledge cutting/pulling the right material.
 * Whoever accepts an unassigned job becomes its owner.
 */
export async function acceptWarehouseJob(formData: FormData): Promise<void> {
  const id = str(formData.get("job_id"));
  const ack = str(formData.get("ack")); // "on" when the checkbox is ticked
  if (!id || ack !== "on") return;
  const supabase = await createClient();
  const acceptBlocked = await refuseNewActiveWorkForJob(supabase, id);
  if (acceptBlocked) throw new Error(acceptBlocked);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const now = new Date().toISOString();
  const { data: job } = await supabase
    .from("jobs")
    .select("warehouse_assigned_to")
    .eq("id", id)
    .maybeSingle();
  const patch: Record<string, string | null> = {
    warehouse_accepted_at: now,
    warehouse_ack_at: now,
  };
  if (!job?.warehouse_assigned_to && user?.id)
    patch.warehouse_assigned_to = user.id;
  await supabase.from("jobs").update(patch).eq("id", id);
  revalidatePath("/warehouse");
  revalidatePath(`/jobs/${id}`);
}

/**
 * Warehouse marks a job staged & ready at a location — notifies the installer,
 * salesperson and admin (with the staging location) and drops the customer a
 * brief heads-up. Keeps the existing auto-advance to install scheduling.
 */
export async function completeWarehouseJob(
  formData: FormData,
): Promise<{ error: string | null }> {
  const id = str(formData.get("id") || formData.get("job_id"));
  const location = str(formData.get("staging_location"));
  const overrideReason = str(formData.get("override_reason"));
  if (!id || !location) return { error: "Enter where it's staged." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // Elevated: the warehouse role can't read customers/profiles or write messages
  // under RLS, but this action legitimately needs to notify everyone.
  const admin = createAdminClient() as unknown as WhDb;
  const now = new Date().toISOString();

  const { data: jobRow } = await admin
    .from("jobs")
    .select("id, estimate_id, warehouse_ready_at")
    .eq("id", id)
    .maybeSingle();
  if (!jobRow) return { error: "That job no longer exists." };
  if (jobRow.warehouse_ready_at) return { error: null };
  const readyBlocked = await refuseNewActiveWorkForJob(admin, id);
  if (readyBlocked) return { error: readyBlocked };

  const lines = await loadOperationalJobLines(admin, id);
  const hasMaterialNeed = lines.some((l) => isMaterialLine(l));
  let outstandingArrival = 0;
  try {
    const coverageItems = await loadJobCoverageItems(
      admin,
      id,
      (jobRow.estimate_id as string | null) ?? null,
    );
    for (const l of lines) {
      if (!isMaterialLine(l)) continue;
      const src = (l as { source?: string | null }).source;
      if (src === "stock") continue;
      const need = lineOrderQty(l as CalcLine);
      if (need <= 0) continue;
      outstandingArrival += computeLineCoverage(l.id, need, coverageItems)
        .outstandingArrival;
    }
  } catch {
    if (hasMaterialNeed && !overrideReason) {
      return {
        error:
          "Could not verify material receipts. Receive the PO first, or enter an override reason.",
      };
    }
  }
  const gate = assessWarehouseMarkReady({
    hasMaterialNeed,
    outstandingArrival,
    overrideReason,
  });
  if (!gate.ok) return { error: gate.error };

  await admin
    .from("jobs")
    .update({
      warehouse_status: "staged",
      warehouse_ready_at: now,
      staging_location: location,
    })
    .eq("id", id);

  if (gate.override) {
    const { data: jobCust } = await admin
      .from("jobs")
      .select("customer_id")
      .eq("id", id)
      .maybeSingle();
    if (jobCust?.customer_id) {
      await admin.from("activities").insert({
        customer_id: jobCust.customer_id,
        user_id: user?.id ?? null,
        type: "system",
        body: `Warehouse marked materials ready with override (job ${id}): ${overrideReason}`,
      });
    }
  }

  const { data: job } = await admin
    .from("jobs")
    .select(
      "title, scheduled_date, assigned_to, customer_id, delivery_type, customer:customers(full_name, email, assigned_to, workflow_owner_id)",
    )
    .eq("id", id)
    .maybeSingle();
  // Materials ready → advance the lead to install scheduling (unchanged).
  if (job?.customer_id)
    await moveToAutoActionStage(job.customer_id as string, "schedule_install", id);

  const cust = job?.customer as unknown as {
    full_name: string | null;
    email: string | null;
    assigned_to: string | null;
    workflow_owner_id: string | null;
  } | null;
  const custName = cust?.full_name ?? "Customer";

  // Admin, the business owner, the account owner, the salesperson, and the
  // installer hear that the material is installable. The customer does not,
  // until one of those people chooses a message on the job.
  const recipients = await materialStaffEmails(admin as never, [
    (job?.assigned_to as string | null) ?? null,
    cust?.assigned_to ?? null,
    cust?.workflow_owner_id ?? null,
  ]);
  for (const to of recipients) {
    await sendEmail({
      to,
      subject: `Material is ready to install — ${custName}`,
      html: emailLayout(
        "Material is ready to install",
        `<p><strong>${custName}</strong>${job?.title ? ` — ${job.title}` : ""}</p>
         <p>The warehouse checked this material. It is complete and in installable condition.</p>
         <p>Staged at: <strong>${location}</strong></p>
         <p>The customer has not been told. On the job, choose whether to say that everything has arrived and someone will call to schedule, that some of it is still on the way, or that the customer should not be notified yet.</p>`,
        { label: "Choose what the customer hears", url: `${siteUrl()}/jobs/${id}` },
      ),
    });
  }

  if (job?.customer_id) {
    await admin.from("activities").insert({
      customer_id: job.customer_id,
      user_id: user?.id ?? null,
      type: "system",
      body: materialNoticeActivity({
        jobId: id,
        kind: "hold",
        detail: `The warehouse confirmed this material is complete and ready to install at ${location}. The customer has not been told yet.`,
      }),
    });
  }

  // If this job came from a client order, auto-generate the invoice now that
  // it's cut & staged (idempotent — skips if one already exists).
  const { data: linkedOrder } = await admin
    .from("orders")
    .select("id, invoice_id")
    .eq("job_id", id)
    .maybeSingle();
  if (linkedOrder && !linkedOrder.invoice_id) {
    const invId = await buildInvoiceFromOrder(
      admin,
      linkedOrder.id as string,
      user?.id ?? null,
    );
    if (invId) {
      await sendEmail({
        to: ownerEmail(),
        subject: `🧾 Invoice ready — ${custName}`,
        html: emailLayout(
          "Invoice generated",
          `<p><strong>${custName}</strong>'s order is cut &amp; staged, so a draft invoice was generated automatically. Review it and collect at pickup.</p>`,
          { label: "Open invoice", url: `${siteUrl()}/invoices/${invId}` },
        ),
      });
    }
  }

  revalidatePath("/warehouse");
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/orders");
  revalidatePath("/invoices");
  if (job?.customer_id) revalidatePath(`/customers/${job.customer_id}`);
  return { error: null };
}

/**
 * Installer collects the on-site balance (opt-in via business settings). Cash/
 * check record the full-balance payment and mark the invoice paid; "link" just
 * flags the office to collect online (no money recorded). Runs elevated (crews
 * can't touch invoices/payments under RLS) but is GUARDED: the setting must be
 * on and the caller must be the job's assigned installer (or staff).
 */
export async function collectJobBalance(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  const method = str(formData.get("method")); // 'cash' | 'check' | 'link'
  const reference = str(formData.get("reference")) || null;
  if (!jobId || !["cash", "check", "link"].includes(method)) {
    throw new Error("Missing job or payment method.");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("You must be signed in to collect payment.");

  const settings = await getBusinessSettings();
  if (!settings.installer_collects_balance) {
    throw new Error("On-site collection is turned off in business settings.");
  }

  const { data: me } = await supabase
    .from("profiles")
    .select("role, full_name")
    .eq("id", user.id)
    .maybeSingle();
  const role = me?.role as string | undefined;
  const isStaff = role === "admin" || role === "office";

  const admin = createAdminClient() as unknown as WhDb;
  const { data: job } = await admin
    .from("jobs")
    .select(
      "assigned_to, customer_id, title, customer:customers(full_name, assigned_to, workflow_owner_id)",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (!job) throw new Error("Job not found.");
  // Guard: only the assigned installer (or staff) may collect.
  if (!isStaff && job.assigned_to !== user.id) {
    throw new Error("Only the assigned installer or office staff may collect.");
  }

  const coll = await getJobOpenBalance(jobId);
  if (!coll.openInvoices.length || coll.balance <= 0) {
    throw new Error("Nothing left to collect on this job.");
  }

  const paidAt = new Date().toISOString().slice(0, 10);
  for (const open of coll.openInvoices) {
    await applyEligibleDepositsToInvoice(admin, {
      invoiceId: open.invoiceId,
      createdBy: user.id,
      appliedOn: paidAt,
    });
  }

  const installerName = (me?.full_name as string) || "Installer";
  const cust = job.customer as unknown as {
    full_name: string | null;
    assigned_to: string | null;
    workflow_owner_id: string | null;
  } | null;
  const custName = cust?.full_name ?? "Customer";
  const afterDeposits = await getJobOpenBalance(jobId);
  const amt = afterDeposits.balance.toFixed(2);

  // Notify the office (owner + the customer's rep).
  const notifyOffice = async (subject: string, bodyHtml: string) => {
    const ids = [cust?.assigned_to ?? null, cust?.workflow_owner_id ?? null].filter(
      Boolean,
    ) as string[];
    const recipients = new Set<string>([ownerEmail()]);
    if (ids.length) {
      const { data: profs } = await admin
        .from("profiles")
        .select("email")
        .in("id", [...new Set(ids)]);
      for (const p of profs ?? [])
        if (p.email) recipients.add(p.email as string);
    }
    for (const to of recipients) {
      await sendEmail({
        to,
        subject,
        html: emailLayout(subject, bodyHtml, {
          label: "Open job",
          url: `${siteUrl()}/jobs/${jobId}`,
        }),
      });
    }
  };

  if (method === "link") {
    await notifyOffice(
      `💳 Online payment requested — ${custName}`,
      `<p>${installerName} asked <strong>${custName}</strong> to pay the remaining balance of <strong>$${amt}</strong> online. Send them a payment link to close it out.</p>`,
    );
    revalidatePath(`/jobs/${jobId}`);
    return;
  }

  // Re-read open balances immediately before paying (race soften), then record
  // each remaining amount via the safe RPC (locks + overpay block).
  const fresh = await getJobOpenBalance(jobId);
  if (!fresh.openInvoices.length || fresh.balance <= 0) {
    throw new Error("Balance was already collected (or is zero). Refresh and try again.");
  }

  for (const open of fresh.openInvoices) {
    const { data, error } = await admin.rpc("record_invoice_payment_safe", {
      p_invoice_id: open.invoiceId,
      p_amount: open.balance,
      p_method: method,
      p_reference: reference,
      p_paid_at: paidAt,
      p_notes: `Collected on site by ${installerName}`,
      p_created_by: user.id,
      p_idempotency_key: `collect:${jobId}:${open.invoiceId}:${paidAt}:${user.id}:${open.balance}`,
      p_allow_deposit_on_zero_total: false,
    });
    const result = data as { ok?: boolean; error?: string; duplicate?: boolean } | null;
    if (error) {
      console.error("[collectJobBalance]", error.code, jobId, open.invoiceId);
      throw new Error(employeePaymentError(error.message));
    }
    if (!result?.ok) {
      throw new Error(employeePaymentError(result?.error));
    }
    await recomputeInvoiceStatus(admin, open.invoiceId, user.id);
  }

  await notifyOffice(
    `💵 Balance collected — ${custName}`,
    `<p>${installerName} collected <strong>$${fresh.balance.toFixed(2)}</strong> by <strong>${method}</strong> on site for <strong>${custName}</strong>${
      reference ? ` · ref ${reference}` : ""
    }. ${fresh.openInvoices.length > 1 ? `${fresh.openInvoices.length} invoices marked paid.` : "The invoice is marked paid."}</p>`,
  );

  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/invoices");
  if (job.customer_id) revalidatePath(`/customers/${job.customer_id}`);
}

export async function setWarehouseStatus(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const status = str(formData.get("warehouse_status")) as WarehouseStatus;
  if (!id || !status) return;
  const supabase = await createClient();
  const { data: prevJob } = await supabase
    .from("jobs")
    .select("warehouse_status, customer_id")
    .eq("id", id)
    .maybeSingle();
  await supabase.from("jobs").update({ warehouse_status: status }).eq("id", id);
  const customerId = (prevJob?.customer_id as string | null) ?? null;

  // Intelligent flow: materials received/staged → jump to the install-scheduling stage.
  if (status === "staged" && customerId) {
    await moveToAutoActionStage(customerId, "schedule_install", id);
  }

  // Newly delivered → let the customer know their materials arrived on site (the
  // "delivered" step previously notified no one).
  if (status === "delivered" && prevJob?.warehouse_status !== "delivered" && customerId) {
    const { data: c } = await supabase
      .from("customers")
      .select("full_name, email")
      .eq("id", customerId)
      .maybeSingle();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (c?.email) {
      await sendEmail({
        to: c.email as string,
        subject: "Your materials have been delivered",
        html: emailLayout(
          "Materials delivered ✅",
          `<p>Hi ${(c.full_name as string)?.split(" ")[0] ?? "there"},</p>
           <p>Your flooring materials have been delivered. We'll be in touch to get your installation on the calendar.</p>`,
          { label: "View your project", url: `${siteUrl()}/portal` },
        ),
      });
    }
    await supabase.from("messages").insert({
      customer_id: customerId,
      channel: "client",
      author_id: user?.id ?? null,
      body: "🚚 Your materials have been delivered.",
    });
  }

  revalidatePath("/warehouse");
  revalidatePath(`/jobs/${id}`);
  if (customerId) revalidatePath(`/customers/${customerId}`);
}

/** Warehouse flags missing or damaged material and alerts the people on that customer. */
export async function reportMaterialIssue(formData: FormData): Promise<void> {
  const jobId = str(formData.get("id"));
  const note = str(formData.get("note"));
  const kind = str(formData.get("kind")) === "damaged" ? "damaged" : "missing";
  if (!jobId || !note) return;
  const profile = await assertRole(["admin", "office", "warehouse"]);
  const admin = createAdminClient();
  const { data: job } = await admin
    .from("jobs")
    .select(
      "title, assigned_to, customer_id, workflow_owner_id, customer:customers(full_name, assigned_to, workflow_owner_id)",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return;

  const cust = job.customer as unknown as {
    full_name: string | null;
    assigned_to: string | null;
    workflow_owner_id: string | null;
  } | null;

  const recipients = await materialStaffEmails(admin as never, [
    job.assigned_to as string | null,
    (job.workflow_owner_id as string | null) ?? null,
    cust?.assigned_to ?? null,
    cust?.workflow_owner_id ?? null,
  ]);

  const label = kind === "damaged" ? "Damaged material" : "Missing material";
  const who = (job.title as string) || cust?.full_name || "job";
  for (const to of recipients) {
    await sendEmail({
      to,
      subject: `${label} — ${who}`,
      html: emailLayout(
        label,
        `<p>The warehouse reported ${kind} material${job.title ? ` on "${job.title}"` : ""}${cust?.full_name ? ` for ${cust.full_name}` : ""}.</p><p><strong>${note}</strong></p><p>The customer has not been told. The admin, the account owner, and the salesperson can send an update from the job.</p>`,
        { label: "Open job", url: `${siteUrl()}/jobs/${jobId}` },
      ),
    });
  }

  if (job.customer_id) {
    await admin.from("activities").insert({
      customer_id: job.customer_id,
      user_id: profile.id,
      type: "system",
      body: materialIssueActivity({ jobId, kind, detail: note }),
    });
  }

  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/warehouse");
  if (job.customer_id) revalidatePath(`/customers/${job.customer_id}`);
}

export async function setDeliveryType(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const deliveryType = str(formData.get("delivery_type")) as JobDeliveryType;
  if (!id || !deliveryType) return;
  const supabase = await createClient();
  await supabase
    .from("jobs")
    .update({ delivery_type: deliveryType })
    .eq("id", id);
  revalidatePath("/warehouse");
  revalidatePath(`/jobs/${id}`);
}

export async function deleteJob(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const customerId = str(formData.get("customer_id"));
  if (!id) return;
  await assertRole(["admin", "office"]);

  const jobError = (message: string) =>
    `/jobs/${id}?job_error=${encodeURIComponent(message)}`;

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect(jobError(unconfirmedMessage("job")));
  }

  const gate = await assertFinancialDeletionAllowed(admin, "job", { jobIds: [id] });
  if (!gate.ok) redirect(jobError(gate.message));

  await releaseJobReservations(admin, [id]);
  const held = await reservationStillHeld(admin, [id]);
  if (!held.ok || held.qty > 0) {
    redirect(jobError(reservationReleaseBlocker("job", held.ok ? held.qty : 1)?.message ?? unconfirmedMessage("job")));
  }

  const again = await assertFinancialDeletionAllowed(admin, "job", { jobIds: [id] });
  if (!again.ok) redirect(jobError(again.message));

  const removed = await deleteBareDraftPaperwork(admin, "job", again.snapshot);
  if (!removed.ok) redirect(jobError(removed.message));

  revalidateJobEverywhere(id, customerId || null);
  if (customerId) redirect(`/customers/${customerId}`);
  redirect("/jobs");
}

// --- Subcontractor / crew payouts (the real labor cost per job) -------------

function toNum(v: FormDataEntryValue | null): number | null {
  const s = str(v).replace(/[^0-9.]/g, "");
  if (!s) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** Record what we paid a crew/sub on a job. Amount is computed when per-unit. */
export async function addJobLabor(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  if (!jobId) return;
  const basis = (str(formData.get("basis")) || "flat") as
    | "flat"
    | "per_sqft"
    | "per_sqyd";
  const rate = toNum(formData.get("rate"));
  const area = toNum(formData.get("area"));
  const flat = toNum(formData.get("amount"));
  const amount =
    basis === "flat"
      ? (flat ?? 0)
      : Math.round((rate ?? 0) * (area ?? 0) * 100) / 100;
  if (amount <= 0) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const row = {
    job_id: jobId,
    payee: nullable(formData.get("payee")),
    basis,
    rate: basis === "flat" ? null : rate,
    area: basis === "flat" ? null : area,
    amount,
    paid: str(formData.get("paid")) === "on",
    paid_on: str(formData.get("paid")) === "on" ? nullable(formData.get("paid_on")) : null,
    note: nullable(formData.get("note")),
    created_by: user?.id ?? null,
  };
  const crewId = nullable(formData.get("crew_id"));
  // Tie the payout to the assigned crew. If the crew_id column isn't there yet
  // (migration 0049 not run), fall back to recording without it.
  const res = await supabase.from("job_labor").insert({ ...row, crew_id: crewId });
  if (res.error) await supabase.from("job_labor").insert(row);
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/pulse");
  revalidatePath("/financials");
}

export async function toggleJobLaborPaid(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const jobId = str(formData.get("job_id"));
  const paid = str(formData.get("paid")) === "true"; // current value
  if (!id) return;
  const supabase = await createClient();
  await supabase
    .from("job_labor")
    .update({
      paid: !paid,
      paid_on: !paid ? new Date().toISOString().slice(0, 10) : null,
    })
    .eq("id", id);
  if (jobId) revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/pulse");
}

export async function deleteJobLabor(formData: FormData): Promise<void> {
  const jobId = str(formData.get("job_id"));
  const message = laborHistoryDeletionBlocker().message;
  if (jobId) redirect(`/jobs/${jobId}?job_error=${encodeURIComponent(message)}`);
}
