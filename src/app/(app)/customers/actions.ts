"use server";

import { revalidatePath } from "next/cache";
import { jobEffectOnCancel, type WorkflowStageOutcome } from "@/lib/customer-lifecycle";
import { revalidateOperationalSurfaces } from "@/lib/revalidate-operational";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { employeeDbError } from "@/lib/employee-error";
import { sendEmail, emailLayout, siteUrl } from "@/lib/notify";
import {
  isSalesBookRole,
  leadAcceptanceForAssignment,
  seesEveryLead,
} from "@/lib/lead-acceptance";
import {
  assignedLeadOwner,
  assignmentSetsSalesperson,
  canAssignLead,
  leadStageForVisit,
  leadVisitAddress,
  parseLeadEstimateVisit,
} from "@/lib/lead-intake";
import { saveLeadEstimateVisit } from "@/lib/data/lead-visit";
import {
  notifyOwnerLeadDeclined,
  notifySalespersonOfLead,
} from "@/lib/lead-assignment-notify";
import {
  isOffSpine,
  resolveFlowStep,
  workflowAdvanceGate,
  type StageLike,
} from "@/lib/job-flow";
import { loadCustomerFlowFacts } from "@/lib/data/flow-facts";
import { advanceFromFirstStage, deriveLeadStage,
  settleJobsForStage,
} from "@/lib/workflow-engine";
import { requireProfile, assertRole } from "@/lib/auth";
import { ESTIMATE_FOLLOWUP_KIND, maySnoozeCustomerFollowup, snoozeDueAt } from "@/lib/ops-followup";
import { snoozeAutomatedOfficeTasks } from "@/lib/data/ops-automation";
import { releaseJobReservations } from "@/lib/po-stock";
import { cancelJobWithReservations } from "@/lib/job-cancel";
import {
  assertFinancialDeletionAllowed,
  deleteBareDraftPaperwork,
  reservationReleaseBlocker,
  reservationStillHeld,
  unconfirmedMessage,
} from "@/lib/financial-deletion";
import { listCustomers } from "@/lib/data/customers";
import { resolveOrCreateCustomer } from "@/lib/data/customer-resolve";
import {
  type DuplicateConfidence,
  type DuplicateReason,
} from "@/lib/customer-duplicate";
import type { ScoredCustomerMatch } from "@/lib/customer-resolve";
import {
  type ActivityType,
  type LeadSource,
  type LeadStage,
} from "@/lib/types";

export interface DuplicateMatch {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  street?: string | null;
  jobCount?: number;
  reason: DuplicateReason;
  confidence: DuplicateConfidence;
}

export interface CustomerFormState {
  error: string | null;
  ok?: boolean;
  /** Likely-existing customers found on create — the form asks to confirm. */
  duplicates?: DuplicateMatch[];
}

function toFormMatches(matches: ScoredCustomerMatch[]): DuplicateMatch[] {
  return matches.map((m) => ({
    id: m.id,
    full_name: m.full_name,
    email: m.email,
    phone: m.phone,
    city: m.city,
    street: m.street,
    jobCount: m.jobCount,
    reason: m.legacyReason,
    confidence: m.confidence,
  }));
}

/**
 * Set (or fix) a customer's lead source + drill-down from the inline estimate
 * prompt — a fast, in-place save so a source-less customer can proceed without
 * leaving the page. Never touches other fields.
 */
export async function setCustomerSource(formData: FormData): Promise<CustomerFormState> {
  const id = str(formData.get("customer_id"));
  const source_id = nullable(formData.get("source_id"));
  if (!id) return { error: "Missing customer." };
  if (!source_id) return { error: "Choose where this lead came from." };
  const supabase = await createClient();
  const source = await legacyEnumFor(supabase, source_id);
  const row = {
    source_id,
    source_detail_id: nullable(formData.get("source_detail_id")),
    source_detail_text: nullable(formData.get("source_detail_text")),
    referred_by_customer_id: nullable(formData.get("referred_by_customer_id")),
    source,
  };
  // Enforce the source's required sub-detail (e.g. Referral → who, Facebook → which).
  const { data: src } = await supabase
    .from("lead_sources")
    .select("detail_mode, detail_required")
    .eq("id", source_id)
    .maybeSingle();
  if (src?.detail_required) {
    const filled =
      src.detail_mode === "referrer"
        ? !!(row.source_detail_text || row.referred_by_customer_id)
        : !!(row.source_detail_id || row.source_detail_text);
    if (!filled) return { error: "Add the required detail for this source." };
  }
  const { error } = await supabase.from("customers").update(row).eq("id", id);
  if (error) {
    console.error("[setCustomerSource]", error.code);
    return {
      error: employeeDbError(error.message, "This customer could not be saved. Refresh and try again."),
    };
  }
  refreshCustomerViews(id);
  return { error: null, ok: true };
}

function str(v: FormDataEntryValue | null): string {
  return typeof v === "string" ? v.trim() : "";
}
function nullable(v: FormDataEntryValue | null): string | null {
  return str(v) || null;
}

function refreshCustomerViews(id?: string) {
  if (id) revalidatePath(`/customers/${id}`);
  revalidatePath("/customers");
  revalidatePath("/leads");
  revalidatePath("/dashboard");
  revalidatePath("/client-status");
  // Anything that changes a customer can change the money picture too.
  revalidatePath("/pulse");
  revalidatePath("/financials");
  revalidatePath("/reports");
}

// The legacy `source` enum values — kept in sync (best-effort) for any code that
// still reads the enum; new sources (instagram, yard_sign…) only set source_id.
const LEGACY_ENUM = new Set([
  "referral", "google", "website", "angi", "facebook", "repeat", "walk_in", "other",
]);

function readCustomerFields(formData: FormData) {
  return {
    full_name: str(formData.get("full_name")),
    company: nullable(formData.get("company")),
    email: nullable(formData.get("email")),
    phone: nullable(formData.get("phone")),
    street: nullable(formData.get("street")),
    city: nullable(formData.get("city")),
    state: nullable(formData.get("state")),
    zip: nullable(formData.get("zip")),
    source_id: nullable(formData.get("source_id")),
    source_detail_id: nullable(formData.get("source_detail_id")),
    source_detail_text: nullable(formData.get("source_detail_text")),
    referred_by_customer_id: nullable(formData.get("referred_by_customer_id")),
    notes: nullable(formData.get("notes")),
  };
}

/** Resolve the legacy `source` enum from a source_id (for backward compat). */
async function legacyEnumFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sourceId: string | null,
): Promise<LeadSource | null> {
  if (!sourceId) return null;
  try {
    const { data } = await supabase.from("lead_sources").select("key").eq("id", sourceId).maybeSingle();
    const key = data?.key as string | undefined;
    return key && LEGACY_ENUM.has(key) ? (key as LeadSource) : null;
  } catch {
    return null;
  }
}

export async function createCustomer(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const fields = readCustomerFields(formData);
  if (!fields.full_name) return { error: "A name is required." };
  if (!fields.source_id) {
    return { error: "Please choose where this lead came from." };
  }

  const supabase = await createClient();
  const profile = await requireProfile();
  const force = str(formData.get("force_create")) === "1";
  const overrideReason = str(formData.get("duplicate_override_reason"));

  const visitParsed = parseLeadEstimateVisit({
    date: str(formData.get("estimate_date")),
    time: str(formData.get("estimate_time")),
    end: str(formData.get("estimate_end")),
  });
  if (visitParsed && "error" in visitParsed) return { error: visitParsed.error };
  const visit = visitParsed && "date" in visitParsed ? visitParsed : null;
  const stage = leadStageForVisit(str(formData.get("stage")) || "new", !!visit) as LeadStage;
  const source = await legacyEnumFor(supabase, fields.source_id);
  const requestedAssignee = nullable(formData.get("assigned_to"));

  let assigneeEmail: string | null = null;
  let assigneePhone: string | null = null;
  let assigneeName: string | null = null;
  let requestedRole: string | null = null;
  if (requestedAssignee && requestedAssignee !== profile.id && canAssignLead(profile.role)) {
    const { data: assignee } = await supabase
      .from("profiles")
      .select("full_name, email, phone, role")
      .eq("id", requestedAssignee)
      .maybeSingle();
    if (assignee) {
      requestedRole = (assignee.role as string) ?? null;
      assigneeEmail = (assignee.email as string | null) ?? null;
      assigneePhone = (assignee.phone as string | null) ?? null;
      assigneeName = (assignee.full_name as string | null) ?? null;
    }
  }
  const { assignedTo, acceptance } = assignedLeadOwner({
    actorId: profile.id,
    actorRole: profile.role,
    requestedId: requestedAssignee,
    requestedRole,
  });

  const matchInput = {
    fullName: fields.full_name,
    email: fields.email,
    phone: fields.phone,
    address: fields.street,
    city: fields.city,
    state: fields.state,
    zip: fields.zip,
  };
  const row = {
    ...fields,
    source,
    stage,
    created_by: profile.id,
    assigned_to: assignedTo,
    ...(assignedTo !== profile.id ? { workflow_owner_id: assignedTo } : {}),
    ...(acceptance ?? {}),
  };

  const resolved = await resolveOrCreateCustomer({
    input: matchInput,
    insert: row,
    forceCreate: force,
    overrideReason,
  });
  if (resolved.action === "needs_choice") {
    return { error: null, duplicates: toFormMatches(resolved.matches) };
  }
  if (resolved.action === "error") return { error: resolved.error };

  const id = resolved.customerId;
  if (
    resolved.action === "created" &&
    acceptance?.lead_acceptance === "pending" &&
    assignedTo !== profile.id
  ) {
    try {
      const delivery = await notifySalespersonOfLead({
        toEmail: assigneeEmail,
        toPhone: assigneePhone,
        customerName: fields.full_name,
        customerId: id,
      });
      await supabase.from("activities").insert({
        customer_id: id,
        user_id: profile.id,
        type: "system",
        body: `Assigned to ${assigneeName ?? "a salesperson"}. They need to accept the lead. ${delivery}`,
      });
    } catch {
      /* the customer is saved; the assignment notice can be sent from the customer page */
    }
  }
  if (resolved.action === "created" && (profile.role === "salesman" || profile.role === "sales_manager") && assignedTo === profile.id) {
    await supabase
      .from("customers")
      .update({
        lead_acceptance: "accepted",
        lead_acceptance_at: new Date().toISOString(),
        lead_assigned_by: profile.id,
      })
      .eq("id", id);
  }
  if (resolved.action === "created" && visit) {
    const visitError = await saveLeadEstimateVisit(supabase, {
      customerId: id,
      salespersonId: assignedTo,
      createdBy: profile.id,
      visit,
      address: leadVisitAddress([fields.street, fields.city, fields.state, fields.zip]),
    });
    if (visitError) {
      refreshCustomerViews();
      redirect(`/customers/${id}?new=1&schedule_error=${encodeURIComponent(visitError)}`);
    }
  }
  if (force) {
    try {
      await createAdminClient()
        .from("customer_duplicate_overrides")
        .insert({
          created_customer_id: id,
          matched_customer_id: id,
          match_reason: "override",
          override_reason: overrideReason || "Confirmed create despite similar match",
          confidence: "high",
          created_by: profile.id,
          candidate_name: fields.full_name,
          candidate_email: fields.email,
          candidate_phone: fields.phone,
        });
    } catch {
      /* override audit is best-effort */
    }
  }

  refreshCustomerViews();
  redirect(`/customers/${id}?new=1`);
}

export async function updateCustomer(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const id = str(formData.get("id"));
  if (!id) return { error: "Missing customer id." };

  const fields = readCustomerFields(formData);
  if (!fields.full_name) return { error: "A name is required." };

  const supabase = await createClient();
  const source = await legacyEnumFor(supabase, fields.source_id);
  const row = { ...fields, source };
  let { error } = await supabase.from("customers").update(row).eq("id", id);
  if (error) {
    const { source_id: _si, source_detail_id: _di, source_detail_text: _dt, referred_by_customer_id: _rb, ...legacy } = row;
    ({ error } = await supabase.from("customers").update(legacy).eq("id", id));
  }
  if (error) {
    console.error("[updateCustomer]", error.code);
    return {
      error: employeeDbError(error.message, "This customer could not be saved. Refresh and try again."),
    };
  }

  refreshCustomerViews(id);
  return { error: null, ok: true };
}

/** Used as a form `action` from the stage dropdown — no return state needed. */
/** Create a customer portal login linked to this customer record. */
export async function inviteCustomerToPortal(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  // This mints a CONFIRMED auth user bound to a customer record, which grants
  // that customer's whole file via the portal RLS policies. It had no caller
  // check at all — anyone signed in could issue themselves a login onto any
  // customer. Office-and-above only.
  try {
    await assertRole(["admin", "office"]);
  } catch {
    return { error: "You don't have permission to create a portal login." };
  }
  const customerId = str(formData.get("customer_id"));
  const email = str(formData.get("email")).toLowerCase();
  const password = str(formData.get("password"));
  if (!customerId || !email) return { error: "Email is required." };
  if (password.length < 8) {
    return { error: "Password must be at least 8 characters." };
  }

  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customers")
    .select("full_name")
    .eq("id", customerId)
    .maybeSingle();

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return {
      error:
        "Portal invites need the Supabase secret key configured on the server.",
    };
  }

  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: (customer?.full_name as string) ?? null,
      role: "customer",
    },
  });
  if (error || !created.user) {
    return { error: error?.message ?? "Could not create the login." };
  }

  // Link the new login to this customer (and ensure the customer role).
  await admin
    .from("profiles")
    .update({ customer_id: customerId, role: "customer" })
    .eq("id", created.user.id);

  revalidatePath(`/customers/${customerId}`);
  return { error: null, ok: true };
}

export async function addActivity(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const customerId = str(formData.get("customer_id"));
  const body = str(formData.get("body"));
  const type = (str(formData.get("type")) || "note") as ActivityType;
  if (!customerId) return { error: "Missing customer." };
  if (!body) return { error: "Write something first." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase.from("activities").insert({
    customer_id: customerId,
    user_id: user?.id ?? null,
    type,
    body,
  });
  if (error) {
    console.error("[addActivity]", error.code);
    return {
      error: employeeDbError(error.message, "This note could not be saved. Refresh and try again."),
    };
  }

  // Intelligent flow: logging the first contact nudges a brand-new lead forward.
  if (type !== "stage_change") {
    await advanceFromFirstStage(customerId);
  }

  revalidatePath(`/customers/${customerId}`);
  return { error: null, ok: true };
}

/**
 * Tick step one — "we've spoken to them" — in a single click.
 *
 * The checklist's first step is proved by a real contact record, not a flag, so
 * this writes the same `activities` row that typing a note by hand would. The
 * Activity tab, the checklist and the pipeline all keep reading the one source
 * of truth, and a brand-new lead still gets nudged off stage one exactly as it
 * does for a hand-written note. Nothing to keep in step afterwards.
 */
export async function markContacted(formData: FormData): Promise<void> {
  const customerId = str(formData.get("customer_id"));
  if (!customerId) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase.from("activities").insert({
    customer_id: customerId,
    user_id: user?.id ?? null,
    type: "note" satisfies ActivityType,
    body: "Contacted the customer.",
  });
  if (error) return;

  await advanceFromFirstStage(customerId);

  revalidatePath(`/customers/${customerId}`);
  revalidatePath("/customers");
}

/**
 * Advance (or move) a customer to a workflow stage, assign the owner, set the
 * next-action due date from the stage SLA, log a handoff + activity, and notify
 * the new owner. This is the engine behind the customer command center.
 */
export async function advanceWorkflow(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const toStageId = str(formData.get("to_stage"));
  const toUser = nullable(formData.get("to_user"));
  const note = str(formData.get("note"));
  // Where to land after the move — defaults to the customer file, but the
  // customer LIST passes its own URL so a quick action there stays on the list.
  const redirectTo = nullable(formData.get("redirect_to"));
  if (!id || !toStageId) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: cust } = await supabase
    .from("customers")
    .select("workflow_stage_id, workflow_owner_id, full_name")
    .eq("id", id)
    .maybeSingle();

  // Pull the target stage plus all anchors so we can keep the legacy
  // lead_stage in lock-step with the workflow stage (one source of truth).
  const { data: allStages } = await supabase
    .from("workflow_stages")
    .select("id, position, auto_action, name, outcome");
  const { data: stage } = await supabase
    .from("workflow_stages")
    .select("id, name, position, sla_hours, next_action, auto_action, outcome")
    .eq("id", toStageId)
    .maybeSingle();

  const currentStage = (allStages ?? []).find(
    (s: { id: string }) => s.id === (cust?.workflow_stage_id as string | null),
  ) as StageLike | undefined;
  const stagesLike = (allStages ?? []) as StageLike[];
  const currentStep = resolveFlowStep(currentStage ?? null, stagesLike);
  const targetOff = stage ? isOffSpine(stage as StageLike) : false;
  const movingForward =
    !!stage &&
    !!currentStage &&
    (stage.position as number) > (currentStage.position as number);
  if (movingForward && !targetOff) {
    const facts = await loadCustomerFlowFacts(supabase, id);
    const gate = workflowAdvanceGate({
      currentStep,
      facts,
      targetOffSpine: targetOff,
      movingForward: true,
    });
    if (!gate.done) {
      redirect(
        `/customers/${id}?stage_error=${encodeURIComponent(gate.reason ?? "Complete the current step before advancing.")}`,
      );
    }
  }

  const due =
    stage?.sla_hours && stage.sla_hours > 0
      ? new Date(Date.now() + stage.sla_hours * 3600 * 1000).toISOString()
      : null;

  const leadStage = stage
    ? deriveLeadStage(
        { name: stage.name, position: stage.position, outcome: stage.outcome ?? null },
        allStages ?? [],
      )
    : undefined;

  const { error } = await supabase
    .from("customers")
    .update({
      workflow_stage_id: toStageId,
      workflow_owner_id: toUser,
      next_action_due: leadStage === "lost" ? null : due,
      ...(leadStage ? { stage: leadStage } : {}),
      // Moving to a Lost-type stage = the deal fell through: capture the reason
      // (so it shows in Win/Loss) and pull it out of the active pipeline. Moving
      // to any other stage reopens it.
      ...(leadStage === "lost"
        ? {
            cancelled_at: new Date().toISOString(),
            cancel_reason: note || null,
          }
        : leadStage
          ? { cancelled_at: null, cancel_reason: null }
          : {}),
    })
    .eq("id", id);
  if (error) return;

  await supabase.from("handoffs").insert({
    customer_id: id,
    from_stage_id: cust?.workflow_stage_id ?? null,
    to_stage_id: toStageId,
    from_user: cust?.workflow_owner_id ?? null,
    to_user: toUser,
    note: note || null,
  });

  await supabase.from("activities").insert({
    customer_id: id,
    user_id: user?.id ?? null,
    type: "stage_change",
    body: `Moved to "${stage?.name ?? "stage"}"${note ? ` — ${note}` : ""}`,
  });

  // Moving someone to the end of the pipeline by hand must finish their work
  // too — the same rule the auto-advance engine applies. Without this, dragging
  // a customer to Closed left the job scheduled and it stayed on the board, the
  // schedule and the warehouse queue indefinitely.
  if (stage) {
    await settleJobsForStage(
      supabase,
      id,
      {
        name: stage.name ?? "",
        position: stage.position ?? 0,
        outcome: stage.outcome ?? null,
      },
      (allStages ?? []).map((sst) => ({
        name: (sst.name as string) ?? "",
        position: (sst.position as number) ?? 0,
      })),
    );
    revalidatePath("/jobs");
    revalidatePath("/board");
    revalidatePath("/warehouse");
    revalidatePath("/install-scheduler");
    revalidatePath("/installer");
  }

  // Notify the new owner (best-effort).
  if (toUser && toUser !== user?.id) {
    const { data: prof } = await supabase
      .from("profiles")
      .select("email, full_name")
      .eq("id", toUser)
      .maybeSingle();
    if (prof?.email) {
      await sendEmail({
        to: prof.email,
        subject: `Your turn: ${cust?.full_name ?? "a customer"} — ${stage?.name ?? "next step"}`,
        html: emailLayout(
          "A customer needs your attention",
          `<p>${cust?.full_name ?? "A customer"} is now at <strong>${stage?.name ?? "a new stage"}</strong>.</p>
           <p>Next action: <strong>${stage?.next_action ?? "see the file"}</strong>.</p>
           ${note ? `<p>Note: ${note}</p>` : ""}`,
          { label: "Open customer", url: `${siteUrl()}/customers/${id}` },
        ),
      });
    }
  }

  refreshCustomerViews(id);
  revalidatePath("/client-status");
  // Redirect back so the command-center form closes and the new stage shows.
  redirect(redirectTo ?? `/customers/${id}`);
}

/**
 * OWNER-ONLY override of the action-gate: advance a step whose action isn't
 * complete, for a genuine exception. Requires a reason and is fully LOGGED —
 * who (user_id), when (created_at), which step (from/to stage + label), and why
 * (reason) — in both the handoff trail and the activity feed. Non-owners no-op.
 */
export async function overrideAdvanceWorkflow(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const toStageId = str(formData.get("to_stage"));
  const toUser = nullable(formData.get("to_user"));
  const reason = str(formData.get("reason")).trim();
  const stepLabel = str(formData.get("step_label"));
  const redirectTo = nullable(formData.get("redirect_to"));
  if (!id || !toStageId || !reason) return;

  const profile = await requireProfile();
  if (profile.role !== "admin") return; // owner-only

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: cust } = await supabase
    .from("customers")
    .select("workflow_stage_id, workflow_owner_id, full_name")
    .eq("id", id)
    .maybeSingle();
  const { data: allStages } = await supabase
    .from("workflow_stages")
    .select("position, auto_action, name, outcome");
  const { data: stage } = await supabase
    .from("workflow_stages")
    .select("name, position, sla_hours, next_action, outcome")
    .eq("id", toStageId)
    .maybeSingle();

  const due =
    stage?.sla_hours && stage.sla_hours > 0
      ? new Date(Date.now() + stage.sla_hours * 3600 * 1000).toISOString()
      : null;
  const leadStage = stage
    ? deriveLeadStage(
        { name: stage.name, position: stage.position, outcome: stage.outcome ?? null },
        allStages ?? [],
      )
    : undefined;

  const { error } = await supabase
    .from("customers")
    .update({
      workflow_stage_id: toStageId,
      workflow_owner_id: toUser,
      next_action_due: leadStage === "lost" ? null : due,
      ...(leadStage ? { stage: leadStage } : {}),
    })
    .eq("id", id);
  if (error) return;

  // Audit trail — logged twice for visibility: the handoff record + the feed.
  await supabase.from("handoffs").insert({
    customer_id: id,
    from_stage_id: cust?.workflow_stage_id ?? null,
    to_stage_id: toStageId,
    from_user: cust?.workflow_owner_id ?? null,
    to_user: toUser,
    note: `OWNER OVERRIDE — skipped "${stepLabel || "step"}": ${reason}`,
  });
  await supabase.from("activities").insert({
    customer_id: id,
    user_id: user?.id ?? null,
    type: "system",
    body: `⚠ Owner override by ${profile.full_name ?? "owner"} — advanced past "${stepLabel || stage?.name || "step"}" without completing it. Reason: ${reason}`,
  });

  refreshCustomerViews(id);
  revalidatePath("/client-status");
  redirect(redirectTo ?? `/customers/${id}`);
}

/**
 * Reassign just the owner of a customer (keeps the stage exactly where it is).
 * Logs a handoff + activity and notifies the new owner — the lightweight cousin
 * of advanceWorkflow used by the customer-page quick actions.
 */
export interface ReassignState {
  error: string | null;
  ok?: boolean;
  redirectTo?: string | null;
}

export async function reassignCustomer(
  _prev: ReassignState,
  formData: FormData,
): Promise<ReassignState> {
  const id = str(formData.get("id"));
  const toUser = nullable(formData.get("to_user"));
  const redirectTo = nullable(formData.get("redirect_to"));
  if (!id) return { error: "Missing customer." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: cust } = await supabase
    .from("customers")
    .select("workflow_owner_id, workflow_stage_id, full_name, assigned_to")
    .eq("id", id)
    .maybeSingle();

  // Look up who we're assigning to. If they're a SALESPERSON, they also become
  // the permanent account owner (assigned_to) — so the client stays theirs even
  // after it's later passed down to admin/warehouse for a step. Handing a step
  // to Debbie/Fernando (non-sales roles) moves only the current owner.
  let toName: string | null = null;
  let isSalesperson = false;
  let assigneeIsSalesRole = false;
  let assigneeEmail: string | null = null;
  let assigneePhone: string | null = null;
  if (toUser) {
    const { data: p } = await supabase
      .from("profiles")
      .select("full_name, email, phone, role")
      .eq("id", toUser)
      .maybeSingle();
    toName = (p?.full_name as string) || (p?.email as string) || null;
    const role = (p?.role as string) ?? "";
    assigneeIsSalesRole = isSalesBookRole(role);
    isSalesperson = assignmentSetsSalesperson({
      assigneeRole: role,
      currentSalespersonId: (cust?.assigned_to as string | null) ?? null,
    });
    assigneeEmail = (p?.email as string | null) ?? null;
    assigneePhone = (p?.phone as string | null) ?? null;
  }

  const acceptance = leadAcceptanceForAssignment({
    actorId: user?.id ?? "",
    assigneeId: toUser,
    assigneeIsSales: assigneeIsSalesRole,
  });
  const patch: Record<string, unknown> = { workflow_owner_id: toUser };
  if (isSalesperson) patch.assigned_to = toUser;
  if (acceptance) Object.assign(patch, acceptance);

  // No-op only if nothing actually changes.
  const ownerSame = (cust?.workflow_owner_id ?? null) === toUser;
  const salesSame = !isSalesperson || (cust?.assigned_to ?? null) === toUser;
  if (ownerSame && salesSame) {
    refreshCustomerViews(id);
    return { ok: true, error: null, redirectTo };
  }

  let acceptanceSaved = !!acceptance;
  let { error } = await supabase.from("customers").update(patch).eq("id", id);
  if (error && acceptance && /lead_acceptance|lead_assigned_by/i.test(error.message)) {
    acceptanceSaved = false;
    const plain = { ...patch };
    delete plain.lead_acceptance;
    delete plain.lead_acceptance_note;
    delete plain.lead_acceptance_at;
    delete plain.lead_assigned_by;
    ({ error } = await supabase.from("customers").update(plain).eq("id", id));
  }
  if (error) {
    console.error("[assignCustomer]", error.code);
    return {
      error: employeeDbError(error.message, "Couldn't save the assignment."),
    };
  }

  // A client's booked estimate belongs to their salesperson — so when the owner
  // changes to a salesperson, re-credit their open (scheduled) estimate visits
  // instead of leaving them on whoever booked them.
  if (isSalesperson && !salesSame) {
    await supabase
      .from("appointments")
      .update({ salesperson_id: toUser })
      .eq("customer_id", id)
      .eq("kind", "estimate")
      .eq("status", "scheduled");
  }

  await supabase.from("handoffs").insert({
    customer_id: id,
    from_stage_id: cust?.workflow_stage_id ?? null,
    to_stage_id: cust?.workflow_stage_id ?? null,
    from_user: cust?.workflow_owner_id ?? null,
    to_user: toUser,
    note: "Reassigned",
  });

  let delivery = "";
  if (acceptance?.lead_acceptance === "pending" && toUser && toUser !== user?.id) {
    delivery = await notifySalespersonOfLead({
      toEmail: assigneeEmail,
      toPhone: assigneePhone,
      customerName: (cust?.full_name as string) || "A new lead",
      customerId: id,
    });
  }

  await supabase.from("activities").insert({
    customer_id: id,
    user_id: user?.id ?? null,
    type: "system",
    body: toUser
      ? `Assigned to ${toName ?? "a team member"}.${
          acceptance?.lead_acceptance === "pending"
            ? acceptanceSaved
              ? ` They need to accept the lead. ${delivery}`
              : " They were notified. Acceptance is waiting on the latest database update."
            : ""
        }`
      : "Owner unassigned.",
  });

  refreshCustomerViews(id);
  return { ok: true, error: null, redirectTo };
}

function leadBack(customerId: string, message: string): never {
  redirect(
    `/customers/${customerId}?lead_error=${encodeURIComponent(message)}`,
  );
}

/** The assigned salesperson takes the lead. A note is optional. */
export async function acceptLead(formData: FormData): Promise<void> {
  const customerId = str(formData.get("customer_id"));
  if (!customerId) return;
  const note = str(formData.get("note"));
  const profile = await requireProfile();
  if (profile.role !== "salesman" && profile.role !== "sales_manager") {
    leadBack(customerId, "The assigned salesperson accepts this lead.");
  }
  const supabase = await createClient();
  const { data: saved, error } = await supabase
    .from("customers")
    .update({
      lead_acceptance: "accepted",
      lead_acceptance_note: note || null,
      lead_acceptance_at: new Date().toISOString(),
    })
    .eq("id", customerId)
    .eq("assigned_to", profile.id)
    .eq("lead_acceptance", "pending")
    .select("id");
  if (error || !saved?.length) {
    leadBack(
      customerId,
      error && /lead_acceptance/i.test(error.message)
        ? "Lead acceptance is not on the database yet. Run the latest update, then try again."
        : "This lead could not be accepted. Refresh and try again.",
    );
  }
  await supabase.from("activities").insert({
    customer_id: customerId,
    user_id: profile.id,
    type: "system",
    body: note ? `Accepted the lead. Note: ${note}` : "Accepted the lead.",
  });
  refreshCustomerViews(customerId);
  redirect(`/customers/${customerId}`);
}

/** The assigned salesperson sends the lead back. A note is required. */
export async function declineLead(formData: FormData): Promise<void> {
  const customerId = str(formData.get("customer_id"));
  if (!customerId) return;
  const note = str(formData.get("note"));
  if (!note) leadBack(customerId, "Add a note explaining why you can't take this lead.");
  const profile = await requireProfile();
  if (profile.role !== "salesman" && profile.role !== "sales_manager") {
    leadBack(customerId, "The assigned salesperson declines this lead.");
  }
  const supabase = await createClient();
  const { data: cust } = await supabase
    .from("customers")
    .select("assigned_to, full_name, workflow_owner_id, lead_acceptance")
    .eq("id", customerId)
    .maybeSingle();
  if (
    !cust ||
    cust.assigned_to !== profile.id ||
    cust.lead_acceptance !== "pending"
  ) {
    leadBack(customerId, "This lead is not waiting on you.");
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    leadBack(customerId, "This lead could not be sent back. Try again.");
  }
  const { error } = await admin
    .from("customers")
    .update({
      assigned_to: null,
      workflow_owner_id:
        cust.workflow_owner_id === profile.id ? null : cust.workflow_owner_id,
      lead_acceptance: "declined",
      lead_acceptance_note: note,
      lead_acceptance_at: new Date().toISOString(),
    })
    .eq("id", customerId)
    .eq("assigned_to", profile.id)
    .eq("lead_acceptance", "pending");
  if (error) {
    leadBack(customerId, "This lead could not be sent back. Refresh and try again.");
  }
  const who = profile.full_name || profile.email || "A salesperson";
  await admin.from("activities").insert({
    customer_id: customerId,
    user_id: profile.id,
    type: "system",
    body: `${who} declined the lead. ${note}`,
  });
  await notifyOwnerLeadDeclined({
    customerName: (cust.full_name as string) || "A lead",
    customerId,
    salespersonName: who,
    note,
  });
  refreshCustomerViews(customerId);
  redirect("/customers?acceptance=declined");
}

/** Type-to-search customer lookup for the quick "jump to customer" switcher. */
export async function searchCustomers(
  query: string,
): Promise<{ id: string; name: string; hint: string | null }[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const rows = await listCustomers({ search: q });
  return rows.slice(0, 10).map((c) => ({
    id: c.id,
    name: c.full_name || c.company || "Customer",
    hint:
      c.phone ||
      c.email ||
      [c.city, c.state].filter(Boolean).join(", ") ||
      null,
  }));
}

/** Cancel a customer/job (deal fell through, no-show, job called off). */
export async function cancelCustomer(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const reason = str(formData.get("reason"));
  const reasonId = nullable(formData.get("reason_id"));

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Cancelled = its own state: out of the active pipeline (stage → lost), never
  // "won/closed", and excluded from revenue (finance.ts). Store the structured
  // reason id + its label text for clean win/loss-by-reason reporting.
  const base = {
    cancelled_at: new Date().toISOString(),
    cancel_reason: reason || null,
    stage: "lost" as const,
    next_action_due: null,
  };
  let { error } = await supabase
    .from("customers")
    .update({ ...base, cancel_reason_id: reasonId })
    .eq("id", id);
  if (error) {
    // Pre-migration fallback (0126 not run): cancel without the structured id.
    ({ error } = await supabase.from("customers").update(base).eq("id", id));
  }

  // Cancelling the customer must cancel their WORK too, and give back anything
  // the warehouse was holding. This used to stop at the customer row, so a
  // written-off customer's install stayed booked: on the crew's list, in the
  // warehouse queue, and still receiving the day-before reminder — by email AND
  // text — because the cron filters on job status, which nobody had changed.
  const { data: liveJobs } = await supabase
    .from("jobs")
    .select("id, status")
    .eq("customer_id", id);
  const jobIds = (liveJobs ?? [])
    .filter((j) => jobEffectOnCancel(j.status as string) === "cancel")
    .map((j) => j.id as string);
  const cancelledJobIds: string[] = [];
  const releaseFailedIds: string[] = [];
  for (const jobId of jobIds) {
    const cancelled = await cancelJobWithReservations(supabase, jobId);
    if (cancelled.ok) cancelledJobIds.push(jobId);
    else releaseFailedIds.push(jobId);
  }
  if (cancelledJobIds.length) {
    await supabase.from("activities").insert({
      customer_id: id,
      user_id: user?.id ?? null,
      type: "system",
      body: `${cancelledJobIds.length} booked job${cancelledJobIds.length === 1 ? "" : "s"} cancelled and any reserved material released.`,
    });
  }
  if (releaseFailedIds.length) {
    await supabase.from("activities").insert({
      customer_id: id,
      user_id: user?.id ?? null,
      type: "system",
      body: `${releaseFailedIds.length} job${releaseFailedIds.length === 1 ? "" : "s"} stayed unchanged because reserved material could not be released.`,
    });
  }

  await supabase.from("activities").insert({
    customer_id: id,
    user_id: user?.id ?? null,
    type: "stage_change",
    body: `Customer cancelled${reason ? ` — ${reason}` : ""}.`,
  });

  refreshCustomerViews(id);
  revalidateOperationalSurfaces([`/customers/${id}`]);
  redirect(`/customers/${id}`);
}

/** Reopen a previously cancelled customer. */
export async function reopenCustomer(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Re-derive the pipeline stage from where they actually are in the workflow,
  // so a reopened customer doesn't stay stuck showing "lost".
  const { data: cust } = await supabase
    .from("customers")
    .select("workflow_stage_id")
    .eq("id", id)
    .maybeSingle();
  let stage: LeadStage = "new";
  if (cust?.workflow_stage_id) {
    const { data: all } = await supabase
      .from("workflow_stages")
      .select("id, position, auto_action, name, outcome");
    const current = (all ?? []).find(
      (s) => s.id === cust.workflow_stage_id,
    ) as { name: string | null; position: number; outcome?: WorkflowStageOutcome | null } | undefined;
    if (current) stage = deriveLeadStage(current, all ?? []);
  }

  await supabase
    .from("customers")
    .update({ cancelled_at: null, cancel_reason: null, stage })
    .eq("id", id);

  await supabase.from("activities").insert({
    customer_id: id,
    user_id: user?.id ?? null,
    type: "stage_change",
    body: "Customer reopened.",
  });

  refreshCustomerViews(id);
  revalidateOperationalSurfaces([`/customers/${id}`]);
  redirect(`/customers/${id}`);
}

/**
 * Delete a customer only when that cannot remove posted financial history.
 * Bare drafts may go. Invoices, payments, labor, and receipts stay.
 * Admin/office only.
 */
export async function deleteCustomer(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const { data: me } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (!me || !["admin", "office"].includes(me.role as string)) return;

  const customerErrorUrl = (message: string) =>
    `/customers/${id}?customer_error=${encodeURIComponent(message)}`;

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect(customerErrorUrl(unconfirmedMessage("customer")));
  }

  const gate = await assertFinancialDeletionAllowed(admin, "customer", { customerId: id });
  if (!gate.ok) redirect(customerErrorUrl(gate.message));

  const jobIds = gate.snapshot.jobIds;
  if (jobIds.length) await releaseJobReservations(admin, jobIds);
  const held = await reservationStillHeld(admin, jobIds);
  if (!held.ok || held.qty > 0) {
    redirect(
      customerErrorUrl(
        reservationReleaseBlocker("customer", held.ok ? held.qty : 1)?.message ??
          unconfirmedMessage("customer"),
      ),
    );
  }

  const again = await assertFinancialDeletionAllowed(admin, "customer", { customerId: id });
  if (!again.ok) redirect(customerErrorUrl(again.message));

  const removed = await deleteBareDraftPaperwork(admin, "customer", again.snapshot);
  if (!removed.ok) redirect(customerErrorUrl(removed.message));

  if (again.snapshot.estimateIds.length) {
    const { error } = await admin.from("estimates").delete().in("id", again.snapshot.estimateIds);
    if (error) redirect(customerErrorUrl(unconfirmedMessage("customer")));
  }

  const { error: customerError } = await admin.from("customers").delete().eq("id", id);
  if (customerError) redirect(customerErrorUrl(unconfirmedMessage("customer")));

  refreshCustomerViews();
  redirect("/customers");
}

const FOLLOWUP_ROLES = [
  "admin",
  "office",
  "sales_manager",
  "salesman",
] as const;

/** Push next_action_due forward (1 / 3 / 7 days) and snooze matching follow-up tasks. */
export async function snoozeCustomerFollowup(formData: FormData): Promise<void> {
  const profile = await assertRole([...FOLLOWUP_ROLES]);
  const id = str(formData.get("customer_id"));
  const days = Number(str(formData.get("days")) || "3");
  if (!id) throw new Error("Missing customer.");
  const dueAt = snoozeDueAt(new Date(), days);
  const supabase = await createClient();
  const { data: cust } = await supabase
    .from("customers")
    .select("id, assigned_to, workflow_owner_id")
    .eq("id", id)
    .maybeSingle();
  if (!cust) throw new Error("Customer not found.");
  if (
    !maySnoozeCustomerFollowup({
      role: profile.role,
      actorId: profile.id,
      assignedTo: (cust.assigned_to as string | null) ?? null,
      workflowOwnerId: (cust.workflow_owner_id as string | null) ?? null,
    })
  ) {
    throw new Error("You can only snooze follow-up on customers you own.");
  }
  const { error } = await supabase
    .from("customers")
    .update({ next_action_due: dueAt })
    .eq("id", id);
  if (error) {
    console.error("[snoozeCustomerFollowup]", error.code);
    throw new Error(
      employeeDbError(error.message, "This follow-up could not be saved. Refresh and try again."),
    );
  }
  const { data: ests } = await supabase
    .from("estimates")
    .select("id")
    .eq("customer_id", id)
    .eq("status", "sent");
  for (const e of ests ?? []) {
    await snoozeAutomatedOfficeTasks({
      sourceKind: ESTIMATE_FOLLOWUP_KIND,
      entityId: e.id as string,
      dueAt,
    });
  }
  await supabase.from("activities").insert({
    customer_id: id,
    user_id: profile.id,
    type: "system",
    body: `Follow-up snoozed ${days} day${days === 1 ? "" : "s"}.`,
  });
  refreshCustomerViews(id);
}
