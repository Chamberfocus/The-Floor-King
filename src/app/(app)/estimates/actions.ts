"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, assertRole } from "@/lib/auth";
import { releaseJobReservations } from "@/lib/po-stock";
import {
  assertFinancialDeletionAllowed,
  deleteBareDraftPaperwork,
  reservationReleaseBlocker,
  reservationStillHeld,
  unconfirmedMessage,
} from "@/lib/financial-deletion";
import { syncPosForEstimate } from "@/app/(app)/purchase-orders/actions";
import {
  num,
  type SaveEstimateInput,
  type SaveLineInput,
  type WizardSubmit,
} from "@/lib/estimate-calc";
import {
  planEstimateLinePersist,
  stripLineIdentityForCopy,
} from "@/lib/estimate-line-persist";
import {
  ACCEPTED_OPTION_PROTECTED_MESSAGE,
  isMaterialCommercialChange,
  optionRemovalBlocked,
  protectedOptionIds,
} from "@/lib/estimate-approval";
import {
  lineRowToRpcJson,
  recordEstimateApproval,
} from "@/lib/data/estimate-approvals";
import { sendEmail, emailLayout, siteUrl, ownerEmail } from "@/lib/notify";
import { sendCustomerEmailAndSms } from "@/lib/notify-customer";
import { describeMessageSend, type MessageSendResult } from "@/lib/message-send";
import { APPROVE_OPTION_REQUIRED_MESSAGE } from "@/lib/estimate-approve-ui";
import {
  DECLINE_REASON_REQUIRED_MESSAGE,
  declineReason,
} from "@/lib/estimate-client-response";
import {
  moveToAutoActionStage,
  advanceFromAutoAction,
  advanceToLostStage,
} from "@/lib/workflow-engine";
import { ensureJobForEstimate } from "@/app/(app)/jobs/actions";
import { getCustomerSourceStatus } from "@/lib/data/lead-sources";
import { leadEstimateBlock } from "@/lib/lead-acceptance-guard";
import { getCustomerDepositSummary } from "@/lib/data/customer-deposits";
import {
  onEstimateChangesRequestedOps,
  onEstimateResolvedOps,
  onEstimateSentOps,
} from "@/lib/data/ops-automation";
import { persistCommissionOverride } from "@/lib/estimate-commission";
import type { EstimateStatus } from "@/lib/types";
import { formatServiceAddress } from "@/lib/types";
import { employeeDbError } from "@/lib/employee-error";

function str(v: FormDataEntryValue | null): string {
  return typeof v === "string" ? v.trim() : "";
}

function toNumOrNull(v: string | number | null): number | null {
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** DB columns for one estimate line (no id — inserts get a new UUID; updates set by .eq). */
function estimateLineColumns(line: SaveLineInput, optionId: string, position: number) {
  // A labor line charges labor only — never persist a material rate/cost on
  // it (that's what was double-charging installation labor).
  const isLabor = (line.category || null) === "labor";
  return {
    option_id: optionId,
    position,
    room: line.room || null,
    description: line.description || "",
    note: line.note?.trim() || null,
    line_type: line.line_type,
    category: line.category || null,
    sqft: toNumOrNull(line.sqft),
    length_in: toNumOrNull(line.length_in),
    width_in: toNumOrNull(line.width_in),
    measure_unit: line.measure_unit === "sqyd" ? "sqyd" : "sqft",
    material_rate: isLabor ? null : toNumOrNull(line.material_rate),
    labor_rate: toNumOrNull(line.labor_rate),
    installed_rate: toNumOrNull(line.installed_rate),
    flat_amount: toNumOrNull(line.flat_amount),
    waste_pct: toNumOrNull(line.waste_pct ?? null) ?? 0,
    product_id: line.product_id || null,
    manufacturer: line.manufacturer || null,
    style: line.style || null,
    color: line.color || null,
    item_no: line.item_no || null,
    material_cost: isLabor ? null : toNumOrNull(line.material_cost ?? null),
    labor_cost: toNumOrNull(line.labor_cost ?? null),
    quantity: toNumOrNull(line.quantity ?? null),
    unit: line.unit || null,
    from_stock: !!line.from_stock,
    margin_pct: toNumOrNull(line.margin_pct ?? null),
    order_as_roll: !!line.order_as_roll,
    roll_width_ft: toNumOrNull(line.roll_width_ft ?? null),
    sqft_per_box: toNumOrNull(line.sqft_per_box ?? null),
    is_fill: !!line.is_fill,
    is_optional: !!line.is_optional,
    coverage_sqft: toNumOrNull(line.coverage_sqft ?? null),
    coverage_thickness_in: toNumOrNull(line.coverage_thickness_in ?? null),
    prep_thickness_in: toNumOrNull(line.prep_thickness_in ?? null),
    prep_key: line.prep_key || null,
    // First-class measured pieces (areas / carpet cuts). Labor isn't measured.
    measurements:
      !isLabor && line.measurements && line.measurements.length
        ? line.measurements
        : null,
  };
}

async function applyOptionLinesAtomic(
  supabase: Awaited<ReturnType<typeof createClient>>,
  optionId: string,
  updates: Array<{ id: string; row: ReturnType<typeof estimateLineColumns> }>,
  inserts: ReturnType<typeof estimateLineColumns>[],
  deleteIds: string[],
): Promise<string | null> {
  const { error } = await supabase.rpc("apply_estimate_option_lines", {
    p_option_id: optionId,
    p_updates: updates.map((u) => ({
      id: u.id,
      row: lineRowToRpcJson(u.row as unknown as Record<string, unknown>),
    })),
    p_inserts: inserts.map((r) =>
      lineRowToRpcJson(r as unknown as Record<string, unknown>),
    ),
    p_delete_ids: deleteIds,
  });
  if (!error) return null;
  // Migration 0155 not applied yet — refuse rather than risk partial writes.
  if (/could not find the function|schema cache|does not exist/i.test(error.message)) {
    return "Estimate line save requires database migration 0155. Run it in the Supabase SQL editor, then try again.";
  }
  if (/not authorized/i.test(error.message)) {
    return "You can save an estimate for a customer assigned to you. Office can save any estimate. If this customer is yours, apply the latest database update and try again.";
  }
  console.error("[applyOptionLinesAtomic]", error.code);
  return employeeDbError(
    error.message,
    "This estimate could not be saved. Refresh and try again.",
  );
}

/** Quote expiration date = today + the org's quote_valid_days (default 30). */
async function quoteValidUntil(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<string> {
  const { data } = await supabase
    .from("org_settings")
    .select("quote_valid_days")
    .eq("id", "default")
    .maybeSingle();
  const days = Number(data?.quote_valid_days) || 30;
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Create a blank draft estimate for a customer and open the builder. */
export async function createEstimate(formData: FormData): Promise<void> {
  const customerId = str(formData.get("customer_id"));
  if (!customerId) return;

  const supabase = await createClient();
  // Lead source (+ its required sub-detail) must be recorded. The dashboard's
  // inline gate normally handles this before we get here; this is the fallback.
  const { ok } = await getCustomerSourceStatus(customerId);
  if (!ok) redirect(`/customers/${customerId}`);
  const leadBlock = await leadEstimateBlock(customerId);
  if (leadBlock) {
    redirect(`/customers/${customerId}?estimate_error=${encodeURIComponent(leadBlock)}`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  /**
   * WHICH of the customer's addresses this quote is for.
   *
   * A customer can have many properties, and the estimate already has a column
   * for it — the copy path has always set it. Creating one never asked, so a
   * quote for Unit 814 was indistinguishable from a quote for Unit 813, and the
   * job raised from it inherited the account's billing address instead of the
   * property the work is at. Housecall Pro makes picking the address part of
   * "+ Estimate" for the same reason.
   */
  const serviceAddressId = str(formData.get("service_address_id")) || null;

  const { data: estimate, error } = await supabase
    .from("estimates")
    .insert({
      customer_id: customerId,
      created_by: user?.id ?? null,
      title: "New estimate",
      valid_until: await quoteValidUntil(supabase),
      ...(serviceAddressId ? { service_address_id: serviceAddressId } : {}),
    })
    .select("id")
    .single();
  if (error || !estimate) {
    const denied = /row-level security|42501|not authorized/i.test(error?.message ?? "");
    redirect(
      `/customers/${customerId}?estimate_error=${encodeURIComponent(
        denied
          ? "This customer is assigned to someone else. Ask the office to assign them to you, then start the estimate."
          : "The estimate could not be started. Refresh and try again.",
      )}`,
    );
  }

  await supabase
    .from("estimate_options")
    .insert({ estimate_id: estimate.id, name: "Option 1", position: 0 });

  revalidatePath(`/customers/${customerId}`);
  redirect(`/estimates/${estimate.id}/edit`);
}

/** Replace the estimate's options + lines with the builder's current state. */
export async function saveEstimate(
  estimateId: string,
  input: SaveEstimateInput,
): Promise<{ error: string | null; reapprovalRequired?: boolean }> {
  const supabase = await createClient();
  const { data: savedFor } = await supabase
    .from("estimates")
    .select("customer_id")
    .eq("id", estimateId)
    .maybeSingle();
  const leadBlock = savedFor?.customer_id
    ? await leadEstimateBlock(savedFor.customer_id as string)
    : null;
  if (leadBlock) return { error: leadBlock };

  let { data: beforeEst, error: beforeEstErr } = await supabase
    .from("estimates")
    .select(
      "id, customer_id, status, tax_rate, discount_kind, discount_value, accepted_option_id, approval_stale, current_approval_snapshot_id, commission_override_pct, commission_override_amount",
    )
    .eq("id", estimateId)
    .maybeSingle();
  if (beforeEstErr && /commission_override/i.test(beforeEstErr.message)) {
    ({ data: beforeEst, error: beforeEstErr } = await supabase
      .from("estimates")
      .select(
        "id, customer_id, status, tax_rate, discount_kind, discount_value, accepted_option_id, approval_stale, current_approval_snapshot_id",
      )
      .eq("id", estimateId)
      .maybeSingle());
  }
  if (beforeEstErr) return { error: beforeEstErr.message };
  if (!beforeEst) return { error: "Estimate not found." };

  const acceptedOptionId = (beforeEst.accepted_option_id as string | null) ?? null;

  // Capture commercial fingerprint for the accepted option BEFORE writes.
  let beforeAcceptedLines: Record<string, unknown>[] = [];
  if (acceptedOptionId) {
    const { data } = await supabase
      .from("estimate_line_items")
      .select("*")
      .eq("option_id", acceptedOptionId)
      .order("position", { ascending: true });
    beforeAcceptedLines = (data ?? []) as Record<string, unknown>[];
  }

  const { data: jobOpts } = await supabase
    .from("jobs")
    .select("option_id")
    .eq("estimate_id", estimateId)
    .neq("status", "cancelled");
  const jobOptionIds = (jobOpts ?? [])
    .map((j) => j.option_id as string | null)
    .filter((id): id is string => !!id);

  const protectedIds = protectedOptionIds({
    status: beforeEst.status as string,
    acceptedOptionId,
    jobOptionIds,
  });

  // Load existing options early so accepted/job-linked removal fails before any write.
  const { data: existingOpts } = await supabase
    .from("estimate_options")
    .select("id")
    .eq("estimate_id", estimateId)
    .order("position", { ascending: true });
  const existingIds = (existingOpts ?? []).map((o) => o.id as string);
  const removedIds = existingIds.slice(input.options.length);
  if (optionRemovalBlocked(removedIds, protectedIds)) {
    return { error: ACCEPTED_OPTION_PROTECTED_MESSAGE };
  }

  const persistedCommission = persistCommissionOverride({
    overridePct: input.commission_override_pct,
    overrideAmount: input.commission_override_amount,
  });
  const prevPct =
    (beforeEst as { commission_override_pct?: number | null }).commission_override_pct ??
    null;
  const prevAmt =
    (beforeEst as { commission_override_amount?: number | null })
      .commission_override_amount ?? null;
  const overrideChanged =
    prevPct !== persistedCommission.pct || prevAmt !== persistedCommission.amount;
  const {
    data: { user: actor },
  } = await supabase.auth.getUser();
  const commissionPatch =
    persistedCommission.pct == null && persistedCommission.amount == null
      ? {
          commission_override_pct: null,
          commission_override_amount: null,
          commission_overridden_at: null,
          commission_overridden_by: null,
        }
      : {
          commission_override_pct: persistedCommission.pct,
          commission_override_amount: persistedCommission.amount,
          ...(overrideChanged
            ? {
                commission_overridden_at: new Date().toISOString(),
                commission_overridden_by: actor?.id ?? null,
              }
            : {}),
        };

  const estimatePatch = {
      title: input.title || null,
      tax_rate: num(input.tax_rate),
      presentation: input.presentation,
      notes: input.notes || null,
      job_description: input.job_description || null,
      target_margin:
        input.target_margin != null && input.target_margin !== ""
          ? num(input.target_margin)
          : null,
      discount_kind: input.discount_kind === "percent" ? "percent" : "amount",
      discount_value: num(input.discount_value),
      ...commissionPatch,
  };

  let { error: updateError } = await supabase
    .from("estimates")
    .update(estimatePatch)
    .eq("id", estimateId);
  if (updateError && /commission_override/i.test(updateError.message)) {
    const { commission_override_pct: _p, commission_override_amount: _a, commission_overridden_at: _t, commission_overridden_by: _b, ...withoutCommission } = estimatePatch;
    ({ error: updateError } = await supabase
      .from("estimates")
      .update(withoutCommission)
      .eq("id", estimateId));
  }
  if (updateError) return { error: updateError.message };

  // Rebuild options + lines. CRITICAL: reuse existing option rows by position.
  // Line items: Step 5 stable ids via transactional RPC (Step 6). After a job
  // exists, ops still read job_line_items — commercial save must not rewrite them.

  const savedOptionIds: string[] = [];
  /** After-save lines for the accepted option (from payload when that option is saved). */
  let afterAcceptedLines: SaveLineInput[] | null = null;

  for (let i = 0; i < input.options.length; i++) {
    const option = input.options[i];
    let optionId = existingIds[i];
    if (optionId) {
      const { error: optUpErr } = await supabase
        .from("estimate_options")
        .update({
          name: option.name || `Option ${i + 1}`,
          position: i,
          notes: option.notes || null,
        })
        .eq("id", optionId);
      if (optUpErr) return { error: optUpErr.message };
    } else {
      const { data: optionRow, error: optionError } = await supabase
        .from("estimate_options")
        .insert({
          estimate_id: estimateId,
          name: option.name || `Option ${i + 1}`,
          position: i,
          notes: option.notes || null,
        })
        .select("id")
        .single();
      if (optionError || !optionRow) {
        return { error: optionError?.message ?? "Could not save an option." };
      }
      optionId = optionRow.id as string;
    }
    savedOptionIds[i] = optionId;
    if (acceptedOptionId && optionId === acceptedOptionId) {
      afterAcceptedLines = option.lines;
    }

    const { data: existingLineRows } = await supabase
      .from("estimate_line_items")
      .select("id")
      .eq("option_id", optionId);
    const existingLineIds = (existingLineRows ?? []).map((r) => r.id as string);

    const plan = planEstimateLinePersist(
      existingLineIds,
      option.lines.map((l) => l.id),
    );
    if (!plan.ok) return { error: plan.error };

    const updates = plan.toUpdate.map(({ index, id }) => ({
      id,
      row: estimateLineColumns(option.lines[index], optionId, index),
    }));
    const inserts = plan.toInsert.map((index) =>
      estimateLineColumns(option.lines[index], optionId, index),
    );
    const applyErr = await applyOptionLinesAtomic(
      supabase,
      optionId,
      updates,
      inserts,
      plan.toDelete,
    );
    if (applyErr) return { error: applyErr };
  }

  const recIdx = input.recommended_index;
  const recommendedId =
    recIdx != null && recIdx >= 0 && recIdx < savedOptionIds.length
      ? savedOptionIds[recIdx]
      : null;
  await supabase
    .from("estimates")
    .update({ recommended_option_id: recommendedId })
    .eq("id", estimateId);

  if (removedIds.length) {
    if (optionRemovalBlocked(removedIds, protectedIds)) {
      return { error: ACCEPTED_OPTION_PROTECTED_MESSAGE };
    }
    await supabase.from("estimate_options").delete().in("id", removedIds);
  }

  // Material commercial change after approval → require reapproval (R1/R6).
  // Previous approval snapshots stay immutable. Job / invoice / PO untouched.
  let reapprovalRequired = false;
  const wasApproved = beforeEst.status === "approved";
  const hasApprovalHistory =
    !!beforeEst.current_approval_snapshot_id ||
    wasApproved ||
    !!beforeEst.approval_stale;

  if (hasApprovalHistory && acceptedOptionId) {
    let afterLines: SaveLineInput[] | Record<string, unknown>[] =
      afterAcceptedLines ?? [];
    if (!afterAcceptedLines) {
      const { data } = await supabase
        .from("estimate_line_items")
        .select("*")
        .eq("option_id", acceptedOptionId)
        .order("position", { ascending: true });
      afterLines = (data ?? []) as Record<string, unknown>[];
    }

    const material = isMaterialCommercialChange({
      beforeHeader: {
        tax_rate: beforeEst.tax_rate,
        discount_kind: beforeEst.discount_kind,
        discount_value: beforeEst.discount_value,
        accepted_option_id: acceptedOptionId,
      },
      afterHeader: {
        tax_rate: input.tax_rate,
        discount_kind: input.discount_kind,
        discount_value: input.discount_value,
        accepted_option_id: acceptedOptionId,
      },
      beforeLines: beforeAcceptedLines,
      afterLines: afterLines as Parameters<
        typeof isMaterialCommercialChange
      >[0]["afterLines"],
    });

    if (material) {
      reapprovalRequired = true;
      await supabase
        .from("estimates")
        .update({
          status: "sent",
          approval_stale: true,
        })
        .eq("id", estimateId);
    }
  }

  const { data: est } = await supabase
    .from("estimates")
    .select("customer_id")
    .eq("id", estimateId)
    .maybeSingle();
  await syncPosForEstimate(estimateId);

  revalidatePath(`/estimates/${estimateId}`);
  revalidatePath(`/estimates/${estimateId}/edit`);
  revalidatePath("/estimates");
  if (est?.customer_id) revalidatePath(`/customers/${est.customer_id}`);
  revalidatePath("/jobs");
  revalidatePath("/warehouse");
  revalidatePath("/purchase-orders");
  revalidatePath(`/portal/estimates/${estimateId}`);
  return { error: null, reapprovalRequired };
}

/**
 * Save the priced builder, freeze a staff approval snapshot, and create (or
 * restamp, when still unused) the installer work order in one step.
 */
export async function buildWorkOrderFromEstimate(
  estimateId: string,
  input: SaveEstimateInput,
): Promise<{ error: string | null; jobId?: string }> {
  const saved = await saveEstimate(estimateId, input);
  if (saved.error) return { error: saved.error };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: est } = await supabase
    .from("estimates")
    .select("accepted_option_id, customer_id")
    .eq("id", estimateId)
    .maybeSingle();
  if (!est) return { error: "Estimate not found." };

  let optionId = (est.accepted_option_id as string | null) ?? null;
  if (!optionId) {
    const { data: opt } = await supabase
      .from("estimate_options")
      .select("id")
      .eq("estimate_id", estimateId)
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle();
    optionId = (opt?.id as string) ?? null;
  }
  if (!optionId) {
    return { error: "Add a priced option before building the work order." };
  }

  const snap = await recordEstimateApproval({
    estimateId,
    acceptedOptionId: optionId,
    source: "staff",
    approvedByUserId: user?.id ?? null,
  });
  if (!snap.snapshotId) {
    return {
      error:
        snap.error ||
        "This estimate could not be approved, so the work order was not built.",
    };
  }

  if (est.customer_id) {
    await moveToAutoActionStage(est.customer_id as string, "collect_deposit");
  }

  const jobId = await ensureJobForEstimate(estimateId, user?.id ?? null);
  if (!jobId) {
    return {
      error:
        "The work order could not be created. Approve this estimate on the current prices and try again.",
    };
  }

  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/estimates/${estimateId}`);
  if (est.customer_id) revalidatePath(`/customers/${est.customer_id as string}`);
  revalidatePath("/jobs");
  return { error: null, jobId };
}

/** Move an estimate through its status workflow. */
export async function setEstimateStatus(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  const status = str(formData.get("status")) as EstimateStatus;
  if (!id || !status) return;
  // The "send to client" popup can opt OUT of the customer email (still marks
  // the estimate sent — just doesn't email). Absent field = send (back-compat).
  const skipClientEmail = str(formData.get("send_email")) === "no";

  const patch: Record<string, unknown> = { status };
  if (status === "sent") {
    patch.sent_at = new Date().toISOString();
    // The 2-hour follow-up is driven off thankyou_sent_at being null. When the
    // send popup opts OUT of emailing the client, stamp it now so the cron
    // doesn't email them anyway — the opt-out was being honoured for two hours
    // and then quietly overridden.
    patch.thankyou_sent_at = skipClientEmail ? new Date().toISOString() : null;
  }
  if (status === "approved") {
    patch.accepted_option_id = str(formData.get("accepted_option_id")) || null;
  }
  if (status === "declined") {
    const reason = declineReason(str(formData.get("customer_response_note")));
    if (!reason) {
      redirect(
        `/estimates/${id}?approval_error=${encodeURIComponent(
          DECLINE_REASON_REQUIRED_MESSAGE,
        )}`,
      );
    }
    patch.customer_response_note = reason;
  } else if (status === "changes_requested") {
    patch.customer_response_note =
      str(formData.get("customer_response_note")) || null;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let notify: MessageSendResult | null = null;
  const backEarly = str(formData.get("redirect_to"));
  const destEarly = backEarly || `/estimates/${id}`;

  // Send the customer email BEFORE marking sent. A failed send must not
  // advance the estimate to "sent" (cron thank-you would then fire too).
  if (status === "sent" && !skipClientEmail) {
    const { data: est } = await supabase
      .from("estimates")
      .select("title, customer:customers(full_name, email, phone)")
      .eq("id", id)
      .maybeSingle();
    const cust = est?.customer as unknown as {
      full_name: string | null;
      email: string | null;
      phone: string | null;
    } | null;
    const portalUrl = `${siteUrl()}/portal/estimates/${id}`;
    notify = await sendCustomerEmailAndSms({
      email: cust?.email,
      phone: cust?.phone,
      subject: "Your estimate from Cleveland Floor King 🎉",
      html: emailLayout(
        "Thank you for the opportunity!",
        `<p>Hi ${cust?.full_name?.split(" ")[0] ?? "there"},</p>
           <p>Thank you so much for the opportunity to earn your business — we truly appreciate it and would be delighted to bring your floors to life.</p>
           <p>Your estimate${est?.title ? ` &ldquo;${est.title}&rdquo;` : ""} is ready to review. Tap below to view it and approve, decline, or ask to discuss it — whatever works best for you.</p>
           <p>We can't wait to work with you!</p>`,
        { label: "View & approve your estimate", url: portalUrl },
        { preheader: "Thank you for the opportunity — your estimate is ready to review." },
      ),
      sms: `Cleveland Floor King: your estimate is ready to review. ${portalUrl}`,
      tags: [
        { name: "category", value: "estimate" },
        { name: "estimate_id", value: id },
      ],
    });
    if (notify.status === "failed") {
      const sep = destEarly.includes("?") ? "&" : "?";
      redirect(
        `${destEarly}${sep}notify=${notify.status}&notify_detail=${encodeURIComponent(describeMessageSend(notify))}`,
      );
    }
  } else if (status === "sent" && skipClientEmail) {
    notify = {
      status: "not_attempted",
      reason: "Marked sent without messaging the customer.",
    };
  }

  if (status === "approved") {
    // Immutable snapshot + audit (Step 6). Creates a NEW version; never overwrites.
    // Must succeed as a unit — never leave status=approved without a snapshot.
    const accepted = str(formData.get("accepted_option_id")) || null;
    if (!accepted) {
      redirect(
        `/estimates/${id}?approval_error=${encodeURIComponent(APPROVE_OPTION_REQUIRED_MESSAGE)}`,
      );
    }
    const snap = await recordEstimateApproval({
      estimateId: id,
      acceptedOptionId: accepted,
      source: "staff",
      approvedByUserId: user?.id ?? null,
    });
    if (!snap.snapshotId) {
      redirect(
        `/estimates/${id}?approval_error=${encodeURIComponent(
          snap.error ||
            "Approval could not be completed — the approval record could not be saved.",
        )}`,
      );
    }
  } else {
    await supabase.from("estimates").update(patch).eq("id", id);
  }

  if (status === "declined") await onEstimateDeclined(supabase, id);

  // Intelligent flow: approved → jump the customer to the deposit stage;
  // sent → advance out of the "build/price the quote" stage.
  if (status === "approved" || status === "sent") {
    const { data: ec } = await supabase
      .from("estimates")
      .select("customer_id")
      .eq("id", id)
      .maybeSingle();
    if (ec?.customer_id) {
      if (status === "approved")
        await moveToAutoActionStage(ec.customer_id as string, "collect_deposit");
      else await advanceFromAutoAction(ec.customer_id as string, "build_quote");
    }
    // Approval auto-creates the job (idempotent) so the win never stalls.
    if (status === "approved") {
      const {
        data: { user: approver },
      } = await supabase.auth.getUser();
      await ensureJobForEstimate(id, approver?.id ?? null);
    }
    revalidatePath("/client-status");
    revalidatePath("/dashboard");
    revalidatePath("/jobs");
    if (ec?.customer_id) revalidatePath(`/customers/${ec.customer_id}`);
  }

  // Follow-up tasks must stop on declined as well as approved. Declined is
  // handled above (onEstimateDeclined) and is not in the sent/approved block.
  if (status === "sent" || status === "approved" || status === "declined") {
    const { data: opsCust } = await supabase
      .from("estimates")
      .select(
        "title, customer_id, customer:customers(assigned_to, workflow_owner_id)",
      )
      .eq("id", id)
      .maybeSingle();
    const opsOwner = opsCust?.customer as unknown as {
      assigned_to?: string | null;
      workflow_owner_id?: string | null;
    } | null;
    const actorId = user?.id ?? null;
    if (status === "sent") {
      await onEstimateSentOps({
        estimateId: id,
        customerId: (opsCust?.customer_id as string | null) ?? null,
        assignedTo: opsOwner?.workflow_owner_id ?? opsOwner?.assigned_to ?? null,
        actorId,
        title: (opsCust?.title as string | null) ?? null,
        db: supabase,
      });
    }
    if (status === "approved" || status === "declined") {
      let available: number | undefined;
      let applied: number | undefined;
      if (status === "approved" && opsCust?.customer_id) {
        const dep = await getCustomerDepositSummary(
          opsCust.customer_id as string,
        ).catch(() => null);
        if (dep) {
          available = dep.available;
          applied = dep.applied;
        }
      }
      await onEstimateResolvedOps({
        estimateId: id,
        status,
        customerId: (opsCust?.customer_id as string | null) ?? null,
        assignedTo: opsOwner?.workflow_owner_id ?? opsOwner?.assigned_to ?? null,
        actorId,
        title: (opsCust?.title as string | null) ?? null,
        availableDeposit: available,
        appliedDeposit: applied,
        db: supabase,
      });
    }
  }

  if (status === "changes_requested") {
    const { data: changeCust } = await supabase
      .from("estimates")
      .select(
        "title, customer_id, customer:customers(assigned_to, workflow_owner_id)",
      )
      .eq("id", id)
      .maybeSingle();
    const changeOwner = changeCust?.customer as unknown as {
      assigned_to?: string | null;
      workflow_owner_id?: string | null;
    } | null;
    await onEstimateChangesRequestedOps({
      estimateId: id,
      customerId: (changeCust?.customer_id as string | null) ?? null,
      assignedTo:
        changeOwner?.workflow_owner_id ?? changeOwner?.assigned_to ?? null,
      actorId: user?.id ?? null,
      title: (changeCust?.title as string | null) ?? null,
      note: str(formData.get("customer_response_note")) || null,
      db: supabase,
    });
  }

  if (status === "approved") {
    const { data: est } = await supabase
      .from("estimates")
      .select("title, customer:customers(full_name, assigned_to, workflow_owner_id)")
      .eq("id", id)
      .maybeSingle();
    const cust = est?.customer as unknown as {
      full_name: string | null;
      assigned_to: string | null;
      workflow_owner_id: string | null;
    } | null;

    const recipients = new Set<string>([ownerEmail()]);
    const repId = cust?.assigned_to ?? cust?.workflow_owner_id ?? null;
    if (repId) {
      const { data: rep } = await supabase
        .from("profiles")
        .select("email")
        .eq("id", repId)
        .maybeSingle();
      if (rep?.email) recipients.add(rep.email as string);
    }
    for (const to of recipients) {
      await sendEmail({
        to,
        subject: `Estimate approved 🎉 — ${cust?.full_name ?? "customer"}`,
        html: emailLayout(
          "Estimate approved",
          `<p><strong>${cust?.full_name ?? "A customer"}</strong> approved estimate${est?.title ? ` "${est.title}"` : ""}. Time to collect the deposit and order materials.</p>`,
          { label: "Open estimate", url: `${siteUrl()}/estimates/${id}` },
        ),
      });
    }
  }

  revalidatePath(`/estimates/${id}`);
  revalidatePath("/estimates");
  // Called from a checklist row on the customer file or the work order, this
  // posts "redirect_to" so you stay on the list you were reading. Without it
  // every send or approval threw you onto the estimate page and you had to find
  // your way back — which is most of what "bouncing between screens" was.
  const back = str(formData.get("redirect_to"));
  const dest = back || `/estimates/${id}`;
  if (!notify) redirect(dest);
  const sep = dest.includes("?") ? "&" : "?";
  redirect(
    `${dest}${sep}notify=${notify.status}&notify_detail=${encodeURIComponent(describeMessageSend(notify))}`,
  );
}

/** Build a complete estimate from the wizard: one line per room + add-on lines. */
export async function createEstimateFromWizard(
  customerId: string,
  input: WizardSubmit,
): Promise<{ error: string | null; id?: string }> {
  if (!customerId) return { error: "Missing customer." };

  const supabase = await createClient();
  const { ok } = await getCustomerSourceStatus(customerId);
  if (!ok) {
    return {
      error: "Record this customer's lead source (and its detail) before creating an estimate.",
    };
  }
  const leadBlock = await leadEstimateBlock(customerId);
  if (leadBlock) return { error: leadBlock };

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Compile the job description from detail answers + included add-ons.
  const detailLines = input.answers
    .filter((a) => a.kind === "detail" && a.value.trim())
    .map((a) => `${a.label}: ${a.value.trim()}`);
  const addons = input.answers.filter((a) => a.kind === "addon" && a.included);
  const jobDescription = [
    ...detailLines,
    addons.length ? `Includes: ${addons.map((a) => a.label).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const { data: estimate, error } = await supabase
    .from("estimates")
    .insert({
      customer_id: customerId,
      created_by: user?.id ?? null,
      title: input.title || "Estimate",
      tax_rate: num(input.tax_rate),
      presentation: input.presentation,
      job_description: jobDescription || null,
      valid_until: await quoteValidUntil(supabase),
    })
    .select("id")
    .single();
  if (error || !estimate) {
    return { error: error?.message ?? "Could not create the estimate." };
  }

  const { data: option, error: optionError } = await supabase
    .from("estimate_options")
    .insert({ estimate_id: estimate.id, name: "Option 1", position: 0 })
    .select("id")
    .single();
  if (optionError || !option) {
    return { error: optionError?.message ?? "Could not create the option." };
  }

  const lines: Record<string, unknown>[] = [];
  let pos = 0;
  for (const r of input.rooms) {
    if (!r.name && !r.sqft && !r.description && !r.length_in && !r.width_in)
      continue;
    lines.push({
      option_id: option.id,
      position: pos++,
      room: r.name || null,
      description: r.description || r.name || "Flooring",
      line_type: r.line_type,
      sqft: toNumOrNull(r.sqft),
      length_in: toNumOrNull(r.length_in),
      width_in: toNumOrNull(r.width_in),
      measure_unit: r.measure_unit === "sqyd" ? "sqyd" : "sqft",
      material_rate: toNumOrNull(r.material_rate),
      labor_rate: toNumOrNull(r.labor_rate),
      installed_rate: toNumOrNull(r.installed_rate),
      flat_amount: null,
      product_id: r.product_id || null,
      material_cost: toNumOrNull(r.material_cost ?? null),
      labor_cost: toNumOrNull(r.labor_cost ?? null),
      quantity: null,
      unit: r.measure_unit === "sqyd" ? "sqyd" : "sqft",
      category: r.category || null,
      manufacturer: r.manufacturer || null,
      style: r.style || null,
      color: r.color || null,
      item_no: r.item_no || null,
    });
  }
  for (const a of addons) {
    const qty = toNumOrNull(a.quantity ?? null);
    const unitPrice = toNumOrNull(a.unit_price ?? null);
    const usesQty = qty != null || unitPrice != null;
    lines.push({
      option_id: option.id,
      position: pos++,
      room: null,
      description: a.label,
      line_type: usesQty ? "mat_labor" : "flat",
      sqft: null,
      measure_unit: "sqft",
      material_rate: usesQty ? unitPrice : null,
      labor_rate: usesQty ? 0 : null,
      installed_rate: null,
      flat_amount: usesQty ? null : toNumOrNull(a.amount),
      product_id: null,
      material_cost: toNumOrNull(a.material_cost ?? null),
      labor_cost: toNumOrNull(a.labor_cost ?? null),
      quantity: usesQty ? (qty ?? 1) : null,
      unit: a.unit || null,
    });
  }
  if (lines.length) {
    const { error: lineError } = await supabase
      .from("estimate_line_items")
      .insert(lines);
    if (lineError) return { error: lineError.message };
  }

  revalidatePath(`/customers/${customerId}`);
  revalidatePath("/estimates");
  return { error: null, id: estimate.id };
}

/** Delete DRAFT estimates that have no job, invoice, purchase order, or approval snapshot. */
export async function deleteAllDraftEstimates(): Promise<void> {
  const supabase = await createClient();
  const { data: drafts, error } = await supabase
    .from("estimates")
    .select("id")
    .eq("status", "draft");
  if (error || !drafts?.length) {
    revalidatePath("/estimates");
    redirect("/estimates");
  }
  const ids = drafts.map((row) => row.id as string);
  const blocked = new Set<string>();
  const mark = (rows: { estimate_id?: string | null }[] | null) => {
    for (const row of rows ?? []) if (row.estimate_id) blocked.add(row.estimate_id);
  };
  const [jobs, invoices, purchaseOrders, snapshots] = await Promise.all([
    supabase.from("jobs").select("estimate_id").in("estimate_id", ids),
    supabase.from("invoices").select("estimate_id").in("estimate_id", ids),
    supabase.from("purchase_orders").select("estimate_id").in("estimate_id", ids),
    supabase.from("estimate_approval_snapshots").select("estimate_id").in("estimate_id", ids),
  ]);
  if (jobs.error || invoices.error || purchaseOrders.error || snapshots.error) {
    revalidatePath("/estimates");
    redirect("/estimates");
  }
  mark(jobs.data);
  mark(invoices.data);
  mark(purchaseOrders.data);
  mark(snapshots.data);
  const free = ids.filter((id) => !blocked.has(id));
  if (free.length) await supabase.from("estimates").delete().in("id", free);
  revalidatePath("/estimates");
  revalidatePath("/dashboard");
  revalidatePath("/pulse");
  redirect("/estimates");
}

export interface EstimateDeleteImpact {
  jobs: number; // work orders
  purchaseOrders: number;
  invoices: number;
  payments: number;
  /** Job photos / site files that go with the work orders. */
  documents: number;
  /** Money records against the job — expenses and supplier bills. */
  moneyRecords: number;
  /** Stock movements and roll allocations that get undone. */
  stockRecords: number;
  /** The customer is sitting on a won stage because of THIS estimate. */
  movesStageBack: boolean;
}

/** Count everything a delete would take down, so the warning is honest. */
export async function getEstimateDeleteImpact(id: string): Promise<EstimateDeleteImpact> {
  const empty: EstimateDeleteImpact = {
    jobs: 0, purchaseOrders: 0, invoices: 0, payments: 0,
    documents: 0, moneyRecords: 0, stockRecords: 0, movesStageBack: false,
  };
  if (!id) return empty;
  // Same gate as the delete it previews — otherwise it confirms which estimate
  // ids are real, and how much damage each one would do, to anyone signed in.
  await assertRole(["admin", "office"]);
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return empty;
  }
  const { data: jobRows } = await admin.from("jobs").select("id").eq("estimate_id", id);
  const jobIds = (jobRows ?? []).map((j) => j.id as string);
  const countWhere = async (table: string) => {
    const orParts = [`estimate_id.eq.${id}`];
    if (jobIds.length) orParts.push(`job_id.in.(${jobIds.join(",")})`);
    const { count } = await admin
      .from(table)
      .select("id", { count: "exact", head: true })
      .or(orParts.join(","));
    return count ?? 0;
  };
  // Counts for the job-scoped tables that DON'T cascade — the ones a delete
  // used to leave behind, and the reason this warning was understating itself.
  const countJobScoped = async (tables: string[]) => {
    if (!jobIds.length) return 0;
    let n = 0;
    for (const table of tables) {
      const { count, error } = await admin
        .from(table)
        .select("id", { count: "exact", head: true })
        .in("job_id", jobIds);
      if (!error) n += count ?? 0;
    }
    return n;
  };

  // Payments ride on the invoices, so they die with them — and they're the one
  // thing on this list you can never rebuild from memory.
  let payments = 0;
  const { data: invRows } = await admin
    .from("invoices")
    .select("id")
    .or([`estimate_id.eq.${id}`, ...(jobIds.length ? [`job_id.in.(${jobIds.join(",")})`] : [])].join(","));
  const invIds = (invRows ?? []).map((i) => i.id as string);
  if (invIds.length) {
    const { count } = await admin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .in("invoice_id", invIds);
    payments = count ?? 0;
  }

  // Would this delete drag the customer off a won stage?
  let movesStageBack = false;
  const { data: est } = await admin
    .from("estimates")
    .select("customer_id, status")
    .eq("id", id)
    .maybeSingle();
  if (est?.status === "approved" && est.customer_id) {
    const { count: others } = await admin
      .from("estimates")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", est.customer_id as string)
      .eq("status", "approved")
      .neq("id", id);
    movesStageBack = !others;
  }

  return {
    jobs: jobIds.length,
    purchaseOrders: await countWhere("purchase_orders"),
    invoices: await countWhere("invoices"),
    payments,
    documents: await countJobScoped(["documents"]),
    moneyRecords: await countJobScoped(["expenses", "bills"]),
    stockRecords: await countJobScoped(["stock_movements", "stock_rolls"]),
    movesStageBack,
  };
}

/**
 * What actually happens when a quote is turned down.
 *
 * Declining used to write a status string and stop: the customer stayed on
 * "Awaiting Customer Response" in the pipeline, and next_action_due kept firing
 * the daily "stuck too long" nudge at the rep forever. The win/loss report
 * counted them as lost (it reads estimate status) while the pipeline counted
 * them as live (it reads workflow_stage_id) — two sources of truth disagreeing
 * about the same customer.
 *
 * Deliberately does NOT move the customer when they still have another live
 * quote: someone weighing two options who declines one is very much still a
 * live client. And it never sets cancelled_at — a declined quote is real
 * lost-business data that the win/loss report needs, not a cancellation.
 */
export async function onEstimateDeclined(
  supabase: Awaited<ReturnType<typeof createClient>>,
  estimateId: string,
): Promise<void> {
  const { data: est } = await supabase
    .from("estimates")
    .select("customer_id")
    .eq("id", estimateId)
    .maybeSingle();
  let customerId = (est?.customer_id as string | null) ?? null;
  let others: { id: string; status: string }[] = [];
  if (est) {
    const { data: staffOthers } = await supabase
      .from("estimates")
      .select("id, status")
      .eq("customer_id", est.customer_id)
      .neq("id", estimateId);
    others = (staffOthers ?? []) as { id: string; status: string }[];
    customerId = (est.customer_id as string | null) ?? null;
  } else {
    const { data: portalEst } = await supabase
      .from("estimates_customer")
      .select("customer_id")
      .eq("id", estimateId)
      .maybeSingle();
    customerId = (portalEst?.customer_id as string | null) ?? null;
    if (customerId) {
      const { data: portalOthers } = await supabase
        .from("estimates_customer")
        .select("id, status")
        .eq("customer_id", customerId)
        .neq("id", estimateId);
      others = (portalOthers ?? []) as { id: string; status: string }[];
    }
  }
  if (!customerId) return;
  const LIVE = ["draft", "sent", "changes_requested", "approved"];
  if (others.some((o) => LIVE.includes(o.status))) return;

  await advanceToLostStage(customerId);
  // Stop the daily nudge chasing a dead lead, and let the coarse stage agree
  // with the detailed one.
  await supabase
    .from("customers")
    .update({ stage: "lost", next_action_due: null })
    .eq("id", customerId);
  revalidatePath("/client-status");
  revalidatePath("/dashboard");
  revalidatePath(`/customers/${customerId}`);
}

export interface UnapproveResult {
  error: string | null;
  removedJob?: boolean;
  releasedPos?: number;
}

/**
 * Undo an estimate approval.
 *
 * Approving is not a status change — it creates a job, reserves stock, raises
 * purchase orders and moves the customer to Collect Deposit. The "Reopen" button
 * only flipped the status back, leaving all of that behind: a phantom job on the
 * board, material held for work nobody sold, and a customer reading as Won.
 *
 * REFUSES when the job has real progress behind it. Once an invoice exists, a
 * payment has landed, material has been received or the crew has started, this
 * is no longer a mis-click to undo — it's a cancellation, and cancelling has its
 * own path that keeps the paperwork. Silently deleting that history to be
 * helpful would be the worst thing this function could do.
 */
export async function unapproveEstimate(
  formData: FormData,
): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  await assertRole(["admin", "office", "sales_manager"]);
  const blocked = (message: string) =>
    `/estimates/${id}?undo=blocked&why=${encodeURIComponent(message)}`;

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect(blocked(unconfirmedMessage("approval")));
  }
  const supabase = admin;

  const { data: est } = await supabase
    .from("estimates")
    .select("id, customer_id, status, title")
    .eq("id", id)
    .maybeSingle();
  if (!est || est.status !== "approved") return;

  const gate = await assertFinancialDeletionAllowed(
    admin,
    "approval",
    { estimateIds: [id] },
    { blockAnyInvoice: true },
  );
  if (!gate.ok) redirect(blocked(gate.message));

  const jobIds = gate.snapshot.jobIds;
  if (jobIds.length) await releaseJobReservations(admin, jobIds);
  const held = await reservationStillHeld(admin, jobIds);
  if (!held.ok || held.qty > 0) {
    redirect(
      blocked(
        reservationReleaseBlocker("approval", held.ok ? held.qty : 1)?.message ??
          unconfirmedMessage("approval"),
      ),
    );
  }

  const again = await assertFinancialDeletionAllowed(
    admin,
    "approval",
    { estimateIds: [id] },
    { blockAnyInvoice: true },
  );
  if (!again.ok) redirect(blocked(again.message));

  const removed = await deleteBareDraftPaperwork(admin, "approval", again.snapshot, {
    preserveInvoices: true,
  });
  if (!removed.ok) redirect(blocked(removed.message));
  const releasedPos = again.snapshot.facts.purchaseOrders.length;

  const { error: statusError } = await supabase
    .from("estimates")
    .update({
      status: "sent",
      accepted_option_id: null,
      current_approval_snapshot_id: null,
      approval_stale: false,
    })
    .eq("id", id);
  if (statusError) redirect(blocked(unconfirmedMessage("approval")));

  // Put the customer back where they were: awaiting an answer, not Won. The
  // engine only moves forward, so this is written directly.
  //
  // But ONLY if nothing else of theirs is sold. A customer with two quotes who
  // un-approves one is still Won on the other, and dragging them back to
  // "Awaiting Customer Response" would take a live job off the pipeline. This
  // is exactly what happened undoing the Behun tile approval while the flooring
  // estimate was approved.
  if (est.customer_id) {
    const { count: stillSold } = await supabase
      .from("estimates")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", est.customer_id)
      .eq("status", "approved")
      .neq("id", id);

    if (!stillSold) {
      const { data: stages } = await supabase
        .from("workflow_stages")
        .select("id, name, position")
        .order("position");
      const back = (stages ?? []).find((s) =>
        /awaiting customer|customer response/i.test((s.name as string) ?? ""),
      );
      const patch: Record<string, unknown> = { stage: "quoted" };
      if (back) patch.workflow_stage_id = back.id;
      await supabase.from("customers").update(patch).eq("id", est.customer_id);
    }

    await supabase.from("activities").insert({
      customer_id: est.customer_id,
      type: "system",
      body: `Approval undone on "${est.title ?? "estimate"}" — back to Sent.${
        jobIds.length ? ` The job it created was removed.` : ""
      }${releasedPos ? ` ${releasedPos} draft purchase order(s) removed.` : ""} Any reserved material was released.`,
    });
    revalidatePath(`/customers/${est.customer_id}`);
  }

  revalidatePath(`/estimates/${id}`);
  revalidatePath("/estimates");
  revalidatePath("/jobs");
  revalidatePath("/board");
  revalidatePath("/client-status");
  revalidatePath("/dashboard");
  revalidatePath("/purchase-orders");
  revalidatePath("/inventory");
  redirect(`/estimates/${id}?undo=ok`);
}

export async function deleteEstimate(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  let customerId = str(formData.get("customer_id"));
  if (!id) return;
  // requireProfile only proves you are SIGNED IN — it returns any role,
  // including a portal customer. This function then elevates to the service
  // role and cascade-deletes invoices AND their payments, which is the
  // accounting history. It must be office-and-above, matching the is_staff()
  // policy the service role is bypassing.
  await assertRole(["admin", "office"]);

  // Cascade EVERYTHING tied to this estimate. Jobs/POs/invoices reference the
  // estimate with `on delete set null`, so deleting the estimate alone would
  // orphan them — instead we delete them (their children cascade), then the
  // estimate (its options + line items cascade). Service-role client so the
  // cleanup can't be half-blocked by row-level security.
  const deleteError = (message: string) =>
    `/estimates/${id}?delete_error=${encodeURIComponent(message)}`;

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect(deleteError(unconfirmedMessage("estimate")));
  }

  const { data: estRow } = await admin
    .from("estimates")
    .select("customer_id, title, status")
    .eq("id", id)
    .maybeSingle();
  if (!customerId) customerId = (estRow?.customer_id as string) || "";
  const estTitle = (estRow?.title as string) || "";
  const wasApproved = estRow?.status === "approved";

  const gate = await assertFinancialDeletionAllowed(admin, "estimate", { estimateIds: [id] });
  if (!gate.ok) redirect(deleteError(gate.message));

  const jobIds = gate.snapshot.jobIds;
  if (jobIds.length) await releaseJobReservations(admin, jobIds);
  const held = await reservationStillHeld(admin, jobIds);
  if (!held.ok || held.qty > 0) {
    redirect(
      deleteError(
        reservationReleaseBlocker("estimate", held.ok ? held.qty : 1)?.message ??
          unconfirmedMessage("estimate"),
      ),
    );
  }

  const again = await assertFinancialDeletionAllowed(admin, "estimate", { estimateIds: [id] });
  if (!again.ok) redirect(deleteError(again.message));

  const removed = await deleteBareDraftPaperwork(admin, "estimate", again.snapshot);
  if (!removed.ok) redirect(deleteError(removed.message));

  await admin.from("appointments").delete().eq("estimate_id", id);
  const { error: estimateError } = await admin.from("estimates").delete().eq("id", id);
  if (estimateError) redirect(deleteError(unconfirmedMessage("estimate")));

  /**
   * Put the customer back where they belong.
   *
   * Deleting the estimate that WON the job left the customer parked on "Won —
   * Collect Deposit" with a checklist showing progress toward work that no
   * longer exists. Same rule unapproveEstimate uses: only walk them back if
   * nothing else of theirs is still sold.
   */
  if (customerId && wasApproved) {
    const { count: stillSold } = await admin
      .from("estimates")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", customerId)
      .eq("status", "approved");
    if (!stillSold) {
      const { data: stages } = await admin
        .from("workflow_stages")
        .select("id, name, position")
        .order("position");
      const back = (stages ?? []).find((s) =>
        /awaiting customer|customer response/i.test((s.name as string) ?? ""),
      );
      const patch: Record<string, unknown> = { stage: "quoted" };
      if (back) patch.workflow_stage_id = back.id;
      await admin.from("customers").update(patch).eq("id", customerId);
    }
  }

  // Say what went, so a delete is never silent about the records it took with
  // it — money rows especially.
  if (customerId) {
    await admin.from("activities").insert({
      customer_id: customerId,
      type: "system",
      body: `Estimate deleted${estTitle ? ` — "${estTitle}"` : ""}.${
        jobIds.length ? ` ${jobIds.length} bare draft work order(s) removed.` : ""
      } Posted invoices, payments, labor, and received material were kept.${
        wasApproved ? " The customer was moved back off the won stage." : ""
      }`,
    });
  }

  // Start-clean: wipe this customer's questionnaire state so a NEW guided estimate
  // begins completely blank — both any leftover in-progress answers (draft) and
  // the saved measured rooms that would otherwise pre-fill. (Confirmed behavior:
  // deleting an estimate resets the customer to a clean slate.)
  if (customerId) {
    await admin.from("estimate_drafts").delete().eq("customer_id", customerId);
    await admin.from("customer_areas").delete().eq("customer_id", customerId);
  }

  // An estimate drives pipeline value & quoted-revenue forecasts — refresh the
  // money views so they don't show a deleted estimate's numbers.
  revalidatePath("/estimates");
  revalidatePath("/jobs");
  revalidatePath("/purchase-orders");
  revalidatePath("/invoices");
  revalidatePath("/pulse");
  revalidatePath("/financials");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
  if (customerId) {
    revalidatePath(`/customers/${customerId}`);
    redirect(`/customers/${customerId}`);
  }
  redirect("/estimates");
}

// --- Builder auto-save: one in-progress draft per estimate --------------------
// Best-effort (no-op if the drafts table isn't there yet). Fire-and-forget from
// the builder: it READS the current builder state and persists it; it never
// writes anything back into the fields being edited.

/** Auto-save the estimate builder's in-progress state (debounced by the client). */
export async function saveEstimateBuilderDraft(
  estimateId: string,
  data: unknown,
): Promise<{ ok: boolean }> {
  if (!estimateId) return { ok: false };
  try {
    const supabase = await createClient();
    const { error } = await supabase.from("estimate_builder_drafts").upsert(
      { estimate_id: estimateId, data, updated_at: new Date().toISOString() },
      { onConflict: "estimate_id" },
    );
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}

/** Load a builder's in-progress draft (null if none / table not set up). */
export async function getEstimateBuilderDraft(estimateId: string): Promise<unknown | null> {
  if (!estimateId) return null;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("estimate_builder_drafts")
      .select("data")
      .eq("estimate_id", estimateId)
      .maybeSingle();
    return (data?.data as unknown) ?? null;
  } catch {
    return null;
  }
}

/** Clear a builder's draft (on an explicit Save, or "discard"). */
export async function clearEstimateBuilderDraft(estimateId: string): Promise<void> {
  if (!estimateId) return;
  try {
    const supabase = await createClient();
    await supabase.from("estimate_builder_drafts").delete().eq("estimate_id", estimateId);
  } catch {
    // best-effort
  }
}

/** Save the notes shown on the estimate (and its printed / PDF copy). */
export async function saveEstimateNotes(formData: FormData): Promise<void> {
  const id = str(formData.get("id"));
  if (!id) return;
  const notes = str(formData.get("notes"));
  const supabase = await createClient();
  await supabase.from("estimates").update({ notes: notes || null }).eq("id", id);
  revalidatePath(`/estimates/${id}`);
}

/**
 * How the customer copy prices the job: "detailed" = itemized (a price on each
 * line); "summary" = one lump-sum total. Presentation only — the underlying
 * totals never change.
 */
export async function setEstimatePresentation(
  id: string,
  presentation: "detailed" | "summary",
): Promise<void> {
  if (!id) return;
  const supabase = await createClient();
  await supabase
    .from("estimates")
    .update({ presentation: presentation === "summary" ? "summary" : "detailed" })
    .eq("id", id);
  revalidatePath(`/estimates/${id}`);
}

/** Independently toggle whether the captured questionnaire answers (the Project
 *  details list) appear on the customer copy. Only an explicit true turns it on. */
export async function setEstimateProjectDetails(
  id: string,
  show: boolean,
): Promise<{ ok: boolean; show: boolean; error?: string }> {
  if (!id) return { ok: false, show: false, error: "Missing estimate." };
  const next = show === true;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("estimates")
    .update({ show_project_details: next })
    .eq("id", id)
    .select("show_project_details")
    .maybeSingle();
  revalidatePath(`/estimates/${id}`);
  if (error || !data) {
    return { ok: false, show: !next, error: "Couldn't update project details." };
  }
  const saved = data.show_project_details === true;
  if (saved !== next) {
    return { ok: false, show: saved, error: "Project details did not switch." };
  }
  return { ok: true, show: saved };
}

/**
 * Mark an estimate sent: email the customer their portal link and advance the
 * customer's workflow stage. No redirect — callers decide where to go next
 * (the builder's "Save & send" sends here, then goes to the dashboard).
 */
export async function sendEstimateById(
  id: string,
  notifyClient = true,
): Promise<{ notify: MessageSendResult }> {
  if (!id) {
    return { notify: { status: "not_attempted", reason: "Missing estimate." } };
  }
  const supabase = await createClient();
  const { data: est } = await supabase
    .from("estimates")
    .select(
      "title, customer_id, customer:customers(full_name, email, phone, assigned_to, workflow_owner_id)",
    )
    .eq("id", id)
    .maybeSingle();

  const cust = est?.customer as unknown as {
    full_name: string | null;
    email: string | null;
    phone: string | null;
    assigned_to?: string | null;
    workflow_owner_id?: string | null;
  } | null;

  let notify: MessageSendResult = {
    status: "not_attempted",
    reason: notifyClient
      ? "No email or phone on file."
      : "Marked sent without messaging.",
  };

  // Message first. A failed or missing send must not mark the estimate sent.
  // Mark sent (notifyClient false) records delivery outside the CRM and does not message.
  if (notifyClient) {
    const portalUrl = `${siteUrl()}/portal/estimates/${id}`;
    notify = await sendCustomerEmailAndSms({
      email: cust?.email,
      phone: cust?.phone,
      subject: "Your estimate from Cleveland Floor King 🎉",
      html: emailLayout(
        "Thank you for the opportunity!",
        `<p>Hi ${cust?.full_name?.split(" ")[0] ?? "there"},</p>
         <p>Thank you so much for the opportunity to earn your business — we truly appreciate it and would be delighted to bring your floors to life.</p>
         <p>Your estimate${est?.title ? ` &ldquo;${est.title}&rdquo;` : ""} is ready to review. Tap below to view it and approve, decline, or request changes — whatever works best for you.</p>
         <p>We can't wait to work with you!</p>`,
        { label: "View & approve your estimate", url: portalUrl },
        { preheader: "Thank you for the opportunity — your estimate is ready to review." },
      ),
      sms: `Cleveland Floor King: your estimate is ready to review. ${portalUrl}`,
      tags: [
        { name: "category", value: "estimate" },
        { name: "estimate_id", value: id },
      ],
    });
    if (notify.status !== "success") {
      return { notify };
    }
  }

  await supabase
    .from("estimates")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      thankyou_sent_at: notifyClient ? null : new Date().toISOString(),
    })
    .eq("id", id);

  if (est?.customer_id)
    await advanceFromAutoAction(est.customer_id as string, "build_quote");

  const {
    data: { user: sender },
  } = await supabase.auth.getUser();
  await onEstimateSentOps({
    estimateId: id,
    customerId: (est?.customer_id as string | null) ?? null,
    assignedTo: cust?.workflow_owner_id ?? cust?.assigned_to ?? null,
    actorId: sender?.id ?? null,
    title: (est?.title as string | null) ?? null,
    db: supabase,
  });

  revalidatePath(`/estimates/${id}`);
  revalidatePath("/estimates");
  revalidatePath("/client-status");
  revalidatePath("/dashboard");
  return { notify };
}

/** Strip the per-row identity so a line item can be re-inserted under a new option. */
function copyLineRow(line: Record<string, unknown>, optionId: string) {
  return stripLineIdentityForCopy(line, optionId);
}

/** Copy an option (good/better/best) into a new option on the SAME estimate. */
export async function duplicateOption(formData: FormData): Promise<void> {
  const estimateId = str(formData.get("estimate_id"));
  const optionId = str(formData.get("option_id"));
  if (!estimateId || !optionId) return;
  const supabase = await createClient();

  const { data: opts } = await supabase
    .from("estimate_options")
    .select("id")
    .eq("estimate_id", estimateId);
  const count = (opts ?? []).length;
  const letter = String.fromCharCode(65 + count); // A, B, C…

  const { data: newOpt } = await supabase
    .from("estimate_options")
    .insert({ estimate_id: estimateId, name: `Option ${letter}`, position: count })
    .select("id")
    .single();
  if (!newOpt) return;

  const { data: lines } = await supabase
    .from("estimate_line_items")
    .select("*")
    .eq("option_id", optionId)
    .order("position", { ascending: true });
  const rows = (lines ?? []).map((l) => copyLineRow(l as Record<string, unknown>, newOpt.id as string));
  if (rows.length) await supabase.from("estimate_line_items").insert(rows);

  revalidatePath(`/estimates/${estimateId}`);
  redirect(`/estimates/${estimateId}`);
}

/** Customer search for the "copy to a new estimate" picker. */
export async function searchCustomersForCopy(
  query: string,
): Promise<{ id: string; name: string; city: string | null }[]> {
  const q = (query ?? "").trim();
  const supabase = await createClient();
  let sel = supabase
    .from("customers")
    .select("id, full_name, city")
    .order("updated_at", { ascending: false })
    .limit(8);
  if (q) {
    const like = `%${q.replace(/[%,]/g, "")}%`;
    sel = sel.or(`full_name.ilike.${like},company.ilike.${like},city.ilike.${like}`);
  }
  const { data } = await sel;
  return (data ?? []).map((c) => ({
    id: c.id as string,
    name: c.full_name as string,
    city: (c.city as string) ?? null,
  }));
}

/** Copy a whole estimate (every option + line) to a NEW estimate for a chosen client. */
/** A customer's saved service addresses, for the copy dialog's picker. */
/**
 * What a customer already has, for starting the NEXT piece of work.
 *
 * Repeat work is the normal case — Pamela Haba wants another room, a landlord
 * wants the next unit — and the answer was always "go to the customer list,
 * find them, open them, then look for a button". This gives the estimates page
 * everything it needs to start without leaving.
 */
export async function customerWorkContext(customerId: string): Promise<{
  sourceOk: boolean;
  estimates: { id: string; title: string; status: string; createdAt: string }[];
  /** Which of this customer's properties the quote could be for. */
  addresses: { id: string; label: string }[];
}> {
  if (!customerId) return { sourceOk: false, estimates: [], addresses: [] };
  await requireProfile();
  const { ok } = await getCustomerSourceStatus(customerId);
  const supabase = await createClient();
  const { data } = await supabase
    .from("estimates")
    .select("id, title, status, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(6);
  const { data: addrRows } = await supabase
    .from("service_addresses")
    .select("id, label, street, city, state, zip")
    .eq("customer_id", customerId);

  return {
    sourceOk: ok,
    addresses: (addrRows ?? []).map((a) => ({
      id: a.id as string,
      label:
        (a.label as string) ||
        formatServiceAddress({
          street: a.street as string | null,
          city: a.city as string | null,
          state: a.state as string | null,
          zip: a.zip as string | null,
        }) ||
        "Job site",
    })),
    estimates: (data ?? []).map((e) => ({
      id: e.id as string,
      title: (e.title as string) || "Estimate",
      status: e.status as string,
      createdAt: e.created_at as string,
    })),
  };
}

export async function serviceAddressesForCustomer(customerId: string): Promise<
  { id: string; label: string | null; street: string | null; city: string | null; state: string | null; zip: string | null }[]
> {
  if (!customerId) return [];
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase
    .from("service_addresses")
    .select("id, label, street, city, state, zip")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true });
  return (data ?? []) as {
    id: string; label: string | null; street: string | null;
    city: string | null; state: string | null; zip: string | null;
  }[];
}

export interface CopyAddressInput {
  /** An existing saved address on the target customer. */
  serviceAddressId?: string | null;
  /** Or a new one to create and attach. */
  newAddress?: {
    label?: string;
    street?: string;
    city?: string;
    state?: string;
    zip?: string;
  } | null;
}

/**
 * Change which property an EXISTING estimate is for.
 *
 * Until now the service address could only be set when the estimate was
 * created (guided/AI/smart) or when it was copied. Get it wrong on a landlord
 * or builder account — where every estimate is for the same customer but a
 * different unit — and there was no way back short of rebuilding the estimate.
 *
 * Follows through, because the address is not just a label on the estimate:
 *  - the job created from it inherits service_address_id (ensureJobForEstimate),
 *    so an estimate fixed BEFORE the job is enough;
 *  - a job that already exists is re-pointed here, site_* fields and all, or the
 *    crew still gets sent to the old door.
 */
export async function setEstimateAddress(
  estimateId: string,
  address: CopyAddressInput = {},
): Promise<{ error: string | null }> {
  if (!estimateId) return { error: "No estimate." };
  await assertRole(["admin", "office"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: est } = await supabase
    .from("estimates")
    .select("id, customer_id")
    .eq("id", estimateId)
    .maybeSingle();
  if (!est) return { error: "Estimate not found." };
  const customerId = est.customer_id as string;

  // A typed address is saved against the customer, so the next estimate for
  // that property picks it from the list instead of retyping it.
  let serviceAddressId: string | null = address.serviceAddressId || null;
  const na = address.newAddress;
  if (!serviceAddressId && na && (na.street?.trim() || na.label?.trim())) {
    const { data: created, error } = await supabase
      .from("service_addresses")
      .insert({
        customer_id: customerId,
        label: na.label?.trim() || null,
        street: na.street?.trim() || null,
        city: na.city?.trim() || null,
        state: na.state?.trim() || null,
        zip: na.zip?.trim() || null,
        created_by: user?.id ?? null,
      })
      .select("id")
      .single();
    if (error || !created) return { error: error?.message || "Couldn't save the address." };
    serviceAddressId = created.id as string;
  }

  const { error: updErr } = await supabase
    .from("estimates")
    .update({ service_address_id: serviceAddressId })
    .eq("id", estimateId);
  if (updErr) return { error: updErr.message };

  // Re-point any job already made from this estimate. Copying the site_* fields
  // matters: the staging sheet, the work order and the warehouse all read those,
  // not the service_addresses row.
  const { data: jobs } = await supabase
    .from("jobs")
    .select("id")
    .eq("estimate_id", estimateId);
  if (jobs?.length) {
    let site: { street: string | null; city: string | null; state: string | null; zip: string | null } = {
      street: null, city: null, state: null, zip: null,
    };
    const src = serviceAddressId
      ? await supabase.from("service_addresses").select("street, city, state, zip").eq("id", serviceAddressId).maybeSingle()
      : await supabase.from("customers").select("street, city, state, zip").eq("id", customerId).maybeSingle();
    if (src.data)
      site = {
        street: (src.data.street as string) ?? null,
        city: (src.data.city as string) ?? null,
        state: (src.data.state as string) ?? null,
        zip: (src.data.zip as string) ?? null,
      };
    for (const j of jobs) {
      await supabase
        .from("jobs")
        .update({
          service_address_id: serviceAddressId,
          site_street: site.street,
          site_city: site.city,
          site_state: site.state,
          site_zip: site.zip,
        })
        .eq("id", j.id as string);
      revalidatePath(`/jobs/${j.id}`);
    }
    revalidatePath("/jobs");
    revalidatePath("/warehouse");
  }

  revalidatePath(`/estimates/${estimateId}`);
  revalidatePath(`/customers/${customerId}`);
  return { error: null };
}

export async function duplicateEstimateToCustomer(
  estimateId: string,
  customerId: string,
  address: CopyAddressInput = {},
): Promise<{ error: string | null; estimateId?: string }> {
  if (!estimateId || !customerId) return { error: "Pick a client first." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: src } = await supabase
    .from("estimates")
    .select(
      "title, tax_rate, presentation, job_description, commission_override_pct, commission_override_amount",
    )
    .eq("id", estimateId)
    .maybeSingle();
  if (!src) return { error: "Original estimate not found." };

  /**
   * Where the work happens.
   *
   * A copy is usually the same scope at a DIFFERENT property — a landlord's
   * next unit, a builder's next lot. The copy dropped service_address_id
   * entirely, so the new estimate silently inherited the customer's billing
   * address and the crew was sent to the wrong door.
   *
   * A typed address is saved against the customer, so the second time you quote
   * that property it's already in the list.
   */
  let serviceAddressId: string | null = address.serviceAddressId || null;
  const na = address.newAddress;
  if (!serviceAddressId && na && (na.street?.trim() || na.label?.trim())) {
    const { data: created } = await supabase
      .from("service_addresses")
      .insert({
        customer_id: customerId,
        label: na.label?.trim() || null,
        street: na.street?.trim() || null,
        city: na.city?.trim() || null,
        state: na.state?.trim() || null,
        zip: na.zip?.trim() || null,
        created_by: user?.id ?? null,
      })
      .select("id")
      .single();
    serviceAddressId = (created?.id as string) ?? null;
  }

  const { data: est, error: estErr } = await supabase
    .from("estimates")
    .insert({
      customer_id: customerId,
      title: src.title,
      status: "draft",
      tax_rate: src.tax_rate,
      presentation: src.presentation,
      job_description: src.job_description,
      service_address_id: serviceAddressId,
      created_by: user?.id ?? null,
      commission_override_pct:
        (src as { commission_override_pct?: number | null }).commission_override_pct ??
        null,
      commission_override_amount:
        (src as { commission_override_amount?: number | null })
          .commission_override_amount ?? null,
      commission_overridden_at:
        (src as { commission_override_pct?: number | null }).commission_override_pct !=
          null ||
        (src as { commission_override_amount?: number | null })
          .commission_override_amount != null
          ? new Date().toISOString()
          : null,
      commission_overridden_by:
        (src as { commission_override_pct?: number | null }).commission_override_pct !=
          null ||
        (src as { commission_override_amount?: number | null })
          .commission_override_amount != null
          ? (user?.id ?? null)
          : null,
    })
    .select("id")
    .single();
  if (estErr || !est) return { error: estErr?.message || "Couldn't create the copy." };

  const { data: opts } = await supabase
    .from("estimate_options")
    .select("id, name, position")
    .eq("estimate_id", estimateId)
    .order("position", { ascending: true });
  for (const o of opts ?? []) {
    const { data: no } = await supabase
      .from("estimate_options")
      .insert({ estimate_id: est.id, name: o.name, position: o.position })
      .select("id")
      .single();
    if (!no) continue;
    const { data: lines } = await supabase
      .from("estimate_line_items")
      .select("*")
      .eq("option_id", o.id)
      .order("position", { ascending: true });
    const rows = (lines ?? []).map((l) => copyLineRow(l as Record<string, unknown>, no.id as string));
    if (rows.length) await supabase.from("estimate_line_items").insert(rows);
  }

  revalidatePath("/estimates");
  revalidatePath(`/customers/${customerId}`);
  return { error: null, estimateId: est.id as string };
}
