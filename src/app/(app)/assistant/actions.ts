"use server";

import { revalidatePath } from "next/cache";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { aiToolLoop } from "@/lib/ai";
import { ROLE_LABELS } from "@/lib/types";
import { setJobStatus, enforceMaterialsReadyForSchedule } from "@/app/(app)/jobs/actions";
import {
  isScheduleRpcUnavailable,
  employeeScheduleError,
  scheduleRpcFailureMessage,
  SCHEDULE_UNAVAILABLE_MESSAGE,
} from "@/lib/scheduling-conflicts";
import { addActivity } from "@/app/(app)/customers/actions";
import { notifyOnTheWay } from "@/app/(app)/customers/[id]/onway-actions";
import { createDraftEstimateFromText } from "@/app/(app)/estimates/ai-actions";
import { listLeadSources } from "@/lib/data/lead-sources";
import { resolveOrCreateCustomer } from "@/lib/data/customer-resolve";
import {
  assistantSystemPrompt,
  assistantToolSpecs,
  pickAssistantLeadSource,
  sanitizeAction,
  type AssistantAction,
  type AssistantChatTurn,
} from "@/lib/assistant-runtime";
import { runAssistantLookup } from "@/lib/assistant-lookups";
import { lineSkipsAreaCartonMath } from "@/lib/estimate-calc";

export type { AssistantAction, AssistantChatTurn };

function ftIn(inches: number | null): string {
  const n = Number(inches) || 0;
  if (n <= 0) return "";
  const ft = Math.floor(n / 12);
  const inch = Math.round(n % 12);
  return inch > 0 ? `${ft}'${inch}"` : `${ft}'`;
}

/** Work-order line measure — same rule the live get_job lookup uses. */
function formatAssistantJobLineMeasure(li: {
  length_in: number | null;
  width_in: number | null;
  quantity: number | null;
  unit: string | null;
  sqft: number | null;
}): string {
  // Exclusive carpet-tile assistant leftover planted taped sq ft is not the order — mixed stretch-in + tile and unanswered carpet stay cuts. Wrap / count How many stays. Do not invent coverage. Do not invent a carpet-tile category. Do not infer exclusive tile from unit=box.
  // Hard-surface assistant leftover planted taped sq ft stays How many, not leftover taped sq ft as an order. Wrap / count How many stays. Do not invent coverage.
  const meas =
              li.length_in && li.width_in
                ? `${ftIn(li.length_in)} x ${ftIn(li.width_in)}`
                : li.quantity
                  ? `${li.quantity} ${li.unit ?? ""}`.trim()
                  : li.sqft && !lineSkipsAreaCartonMath(li)
                    ? `${li.sqft} sq ft`
                    : "";
  return meas;
}

void formatAssistantJobLineMeasure;

export interface AssistantReply {
  reply: string;
  action: AssistantAction | null;
  error: string | null;
}

/**
 * Floor King AI: looks up live CRM data with tools, then answers. Mutations are
 * only PROPOSED here — the user confirms, then runAssistantAction executes
 * through the same server actions / RLS as the rest of the app.
 */
export async function askAssistant(
  question: string,
  history: AssistantChatTurn[] = [],
): Promise<AssistantReply> {
  const q = (question ?? "").trim();
  if (q.length < 2) return { reply: "", action: null, error: "Ask a question first." };

  const profile = await getProfile();
  if (!profile || profile.role === "customer")
    return { reply: "", action: null, error: "Not available for this account." };

  const today = new Date();
  const todayStr = today.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const todayISO = today.toISOString().slice(0, 10);

  const safeHistory = (history ?? [])
    .filter(
      (t) =>
        (t.role === "user" || t.role === "assistant") &&
        typeof t.content === "string" &&
        t.content.trim().length > 0,
    )
    .slice(-8)
    .map((t) => ({ role: t.role, content: t.content.trim().slice(0, 4000) }));

  const proposed: { action: AssistantAction | null } = { action: null };
  const { text, error } = await aiToolLoop({
    temperature: 0.2,
    maxTokens: 1400,
    maxRounds: 6,
    system: assistantSystemPrompt(ROLE_LABELS[profile.role], todayStr, todayISO),
    tools: assistantToolSpecs(profile.role),
    history: safeHistory,
    user: q,
    runTool: async (name, input) => {
      if (name === "propose_action") {
        const action = sanitizeAction(input);
        if (!action) return "That action isn't valid. Check the ids and try again.";
        proposed.action = action;
        return `Queued for the user to confirm: ${action.label}. Do not claim it already happened.`;
      }
      return runAssistantLookup(name, input, profile.role);
    },
  });

  if (error) return { reply: "", action: null, error };
  return {
    reply: text || proposed.action?.label || "Done.",
    action: proposed.action,
    error: null,
  };
}

/**
 * Execute a confirmed action. Re-validates everything and runs through the
 * existing, tested server actions / RLS-scoped client — so the assistant can
 * never do more than the signed-in user could do by hand.
 */
export async function runAssistantAction(
  action: AssistantAction,
): Promise<{ ok: boolean; message: string; url?: string }> {
  const profile = await getProfile();
  if (!profile || profile.role === "customer")
    return { ok: false, message: "Not allowed." };

  const safe = sanitizeAction(action);
  if (!safe) return { ok: false, message: "That action wasn't understood." };

  const supabase = await createClient();

  switch (safe.type) {
    case "complete_job":
    case "set_job_status": {
      const status = safe.type === "complete_job" ? "completed" : safe.status;
      const { data: job } = await supabase
        .from("jobs")
        .select("id, customer:customers(full_name)")
        .eq("id", safe.jobId)
        .maybeSingle();
      if (!job) return { ok: false, message: "I couldn't find that job (or you don't have access)." };
      const fd = new FormData();
      fd.set("id", safe.jobId);
      fd.set("status", status);
      await setJobStatus(fd); // reuses the workflow-advance + revalidation
      const who =
        (job.customer as unknown as { full_name?: string } | null)?.full_name ?? "the job";
      return { ok: true, message: `Marked ${who}'s job ${status.replace("_", " ")}.`, url: `/jobs/${safe.jobId}` };
    }
    case "reschedule_job": {
      const { data: job } = await supabase
        .from("jobs")
        .select("id, status, assigned_to, assigned_crew_id, customer:customers(full_name)")
        .eq("id", safe.jobId)
        .maybeSingle();
      if (!job) return { ok: false, message: "I couldn't find that job (or you don't have access)." };
      const mat = await enforceMaterialsReadyForSchedule({
        jobId: safe.jobId,
        db: supabase,
        userId: profile.id,
        overrideReason: null,
        scheduledDate: safe.date,
      });
      if (!mat.ok) {
        return { ok: false, message: mat.error };
      }
      const { data: schedRes, error: schedErr } = await supabase.rpc(
        "schedule_job_install_safe",
        {
          p_job_id: safe.jobId,
          p_scheduled_date: safe.date,
          p_scheduled_end: safe.date,
          p_assigned_to: (job.assigned_to as string | null) ?? null,
          p_assigned_crew_id: (job.assigned_crew_id as string | null) ?? null,
          p_set_arrival_window: false,
          p_open_for_claim: false,
        },
      );
      if (schedErr) {
        if (isScheduleRpcUnavailable(schedErr)) {
          console.error("[schedule] schedule_job_install_safe unavailable", {
            op: "reschedule_job",
            jobId: safe.jobId,
            code: schedErr.code ?? null,
            message: schedErr.message,
          });
          return { ok: false, message: SCHEDULE_UNAVAILABLE_MESSAGE };
        }
        return {
          ok: false,
          message: "That date could not be booked. Pick another date.",
        };
      }
      const body = schedRes as { ok?: boolean; error?: string; code?: string } | null;
      if (body && body.ok === false) {
        if (body.code === "SCHEDULE_CUSTOMER_ARCHIVED" || body.code === "SCHEDULE_CANCELLED") {
          return { ok: false, message: scheduleRpcFailureMessage(body, "That date could not be booked.") };
        }
        return {
          ok: false,
          message:
            body.code === "SCHEDULE_CONFLICT"
              ? "That installer or crew is already booked on overlapping dates."
              : employeeScheduleError(body.error || "That date could not be booked."),
        };
      }
      revalidatePath(`/jobs/${safe.jobId}`);
      revalidatePath("/jobs");
      revalidatePath("/calendar");
      revalidatePath("/client-status");
      revalidatePath("/dashboard");
      const when = new Date(safe.date + "T00:00:00").toLocaleDateString("en-US", {
        weekday: "short", month: "short", day: "numeric",
      });
      const who =
        (job.customer as unknown as { full_name?: string } | null)?.full_name ?? "the job";
      return { ok: true, message: `Moved ${who}'s job to ${when}.`, url: `/jobs/${safe.jobId}` };
    }
    case "add_note": {
      const { data: c } = await supabase
        .from("customers")
        .select("id, full_name")
        .eq("id", safe.customerId)
        .maybeSingle();
      if (!c) return { ok: false, message: "I couldn't find that customer (or you don't have access)." };
      const fd = new FormData();
      fd.set("customer_id", safe.customerId);
      fd.set("body", safe.note);
      fd.set("type", "note");
      const res = await addActivity({ error: null }, fd);
      if (res.error) return { ok: false, message: res.error };
      return { ok: true, message: `Logged a note on ${c.full_name}.`, url: `/customers/${safe.customerId}` };
    }
    case "set_followup": {
      const { data: c } = await supabase
        .from("customers")
        .select("id, full_name")
        .eq("id", safe.customerId)
        .maybeSingle();
      if (!c) return { ok: false, message: "I couldn't find that customer (or you don't have access)." };
      const { error } = await supabase
        .from("customers")
        .update({ next_action_due: safe.date })
        .eq("id", safe.customerId);
      if (error) return { ok: false, message: error.message };
      revalidatePath(`/customers/${safe.customerId}`);
      revalidatePath("/client-status");
      const when = new Date(safe.date + "T00:00:00").toLocaleDateString("en-US", {
        weekday: "short", month: "short", day: "numeric",
      });
      return { ok: true, message: `Set a follow-up with ${c.full_name} for ${when}.`, url: `/customers/${safe.customerId}` };
    }
    case "on_my_way": {
      const { data: c } = await supabase
        .from("customers")
        .select("id, full_name, phone, email")
        .eq("id", safe.customerId)
        .maybeSingle();
      if (!c) return { ok: false, message: "I couldn't find that customer (or you don't have access)." };
      const res = await notifyOnTheWay(safe.customerId);
      if (res.error) return { ok: false, message: res.error };
      const how = c.phone ? "texted" : c.email ? "emailed" : "notified";
      return {
        ok: true,
        message: `On-my-way ${how} to ${c.full_name}${res.eta && res.eta !== "sent" ? ` — ETA about ${res.eta}` : ""}.`,
        url: `/customers/${safe.customerId}`,
      };
    }
    case "create_estimate": {
      const { data: c } = await supabase
        .from("customers")
        .select("id, full_name")
        .eq("id", safe.customerId)
        .maybeSingle();
      if (!c) return { ok: false, message: "I couldn't find that customer (or you don't have access)." };
      const res = await createDraftEstimateFromText(safe.customerId, safe.description);
      if (res.error || !res.estimateId)
        return { ok: false, message: res.error || "Couldn't build the estimate." };
      return {
        ok: true,
        message: `Drafted an estimate for ${c.full_name} — open it to review the pricing.`,
        url: `/estimates/${res.estimateId}/edit`,
      };
    }
    case "create_customer": {
      if (!["admin", "office", "sales_manager", "salesman", "scheduler"].includes(profile.role)) {
        return { ok: false, message: "This login can't add customers." };
      }
      const sources = await listLeadSources({ activeOnly: true });
      const source = pickAssistantLeadSource(sources);
      if (!source) {
        return {
          ok: false,
          message: "Add a lead source in Settings first, then I can create the customer.",
        };
      }
      const detail =
        source.detail_required && source.details?.length ? source.details[0] : null;
      const resolved = await resolveOrCreateCustomer({
        input: {
          fullName: safe.fullName,
          email: safe.email || null,
          phone: safe.phone || null,
          address: safe.street || null,
          city: safe.city || null,
          state: safe.state || null,
          zip: safe.zip || null,
        },
        insert: {
          full_name: safe.fullName,
          email: safe.email || null,
          phone: safe.phone || null,
          street: safe.street || null,
          city: safe.city || null,
          state: safe.state || null,
          zip: safe.zip || null,
          notes: safe.note || null,
          source_id: source.id,
          source_detail_id: detail?.id ?? null,
          source: source.key,
          stage: "new",
          created_by: profile.id,
          assigned_to: profile.id,
        },
      });
      if (resolved.action === "needs_choice") {
        const names = resolved.matches
          .slice(0, 5)
          .map((m) => `${m.full_name} (/customers/${m.id})`)
          .join("; ");
        return {
          ok: false,
          message: `That looks like an existing customer: ${names}. Open them instead of creating a duplicate.`,
        };
      }
      if (resolved.action === "error") return { ok: false, message: resolved.error };
      const id = resolved.customerId;
      if (safe.note && resolved.action === "created") {
        const fd = new FormData();
        fd.set("customer_id", id);
        fd.set("body", safe.note);
        fd.set("type", "note");
        await addActivity({ error: null }, fd);
      }
      revalidatePath("/customers");
      revalidatePath("/client-status");
      return {
        ok: true,
        message:
          resolved.action === "use_existing"
            ? `Opened the existing file for ${safe.fullName}.`
            : `Added ${safe.fullName} to Customers.`,
        url: `/customers/${id}`,
      };
    }
    case "navigate":
      return { ok: true, message: "Opening…", url: safe.url };
  }
}
