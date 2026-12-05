"use server";

import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { sendEmail, emailLayout } from "@/lib/notify";
import { sendSms } from "@/lib/sms";
import { describeMessageSend } from "@/lib/message-send";

const FIELDS = ["notify_staff", "notify_customers"] as const;

export async function setNotifyFlag(formData: FormData): Promise<void> {
  await assertRole(["admin"]);
  const field = String(formData.get("field") ?? "");
  const on = formData.get("on") === "true";
  if (!(FIELDS as readonly string[]).includes(field)) return;
  const supabase = await createClient();
  await supabase.from("business_settings").update({ [field]: on }).eq("id", "default");
  revalidatePath("/settings/notifications");
}

export type TestMessageState = {
  ok: boolean;
  detail: string;
  at: number;
};

export async function sendTestMessage(
  _prev: TestMessageState,
  formData: FormData,
): Promise<TestMessageState> {
  const me = await assertRole(["admin"]);
  const kind = String(formData.get("kind") ?? "");
  const at = Date.now();
  if (kind === "email") {
    if (!me.email?.trim()) {
      return { ok: false, detail: "Your login has no email address.", at };
    }
    const r = await sendEmail({
      to: me.email,
      subject: "Floor King test email",
      html: emailLayout(
        "Test email",
        "<p>Email is working. This was sent from Settings → Notifications.</p>",
      ),
    });
    return { ok: r.status === "success", detail: describeMessageSend(r), at };
  }
  if (kind === "sms") {
    if (!me.phone?.trim()) {
      return {
        ok: false,
        detail: "Add a phone number on your team profile first.",
        at,
      };
    }
    const r = await sendSms(
      me.phone,
      "Floor King test text — sent from Settings → Notifications.",
    );
    return { ok: r.status === "success", detail: describeMessageSend(r), at };
  }
  return { ok: false, detail: "Unknown test.", at };
}
