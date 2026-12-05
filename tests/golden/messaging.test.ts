import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMessagingConfig } from "@/lib/messaging-config";

const ROOT = join(import.meta.dirname, "../..");
function read(path: string) {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("messaging config (env, no secrets)", () => {
  it("email is ready only with RESEND_API_KEY", () => {
    expect(readMessagingConfig({}).emailReady).toBe(false);
    const ready = readMessagingConfig({ RESEND_API_KEY: "re_test" });
    expect(ready.emailReady).toBe(true);
    expect(ready.emailSandboxFrom).toBe(true);
  });

  it("custom From is not the Resend sandbox", () => {
    const cfg = readMessagingConfig({
      RESEND_API_KEY: "re_test",
      NOTIFY_FROM_EMAIL: "Cleveland Floor King <quotes@clevelandfloorking.com>",
    });
    expect(cfg.emailSandboxFrom).toBe(false);
    expect(cfg.emailFrom).toContain("quotes@clevelandfloorking.com");
  });

  it("Telnyx wins over Twilio when both are set", () => {
    const cfg = readMessagingConfig({
      TELNYX_API_KEY: "KEY",
      TELNYX_FROM: "+12165550100",
      TWILIO_ACCOUNT_SID: "AC",
      TWILIO_FROM: "+12165550101",
      TWILIO_AUTH_TOKEN: "tok",
    });
    expect(cfg.smsReady).toBe(true);
    expect(cfg.smsProvider).toBe("telnyx");
  });

  it("Twilio needs SID, From, and auth", () => {
    expect(
      readMessagingConfig({
        TWILIO_ACCOUNT_SID: "AC",
        TWILIO_FROM: "+1",
      }).smsReady,
    ).toBe(false);
    expect(
      readMessagingConfig({
        TWILIO_ACCOUNT_SID: "AC",
        TWILIO_FROM: "+1",
        TWILIO_AUTH_TOKEN: "tok",
      }).smsProvider,
    ).toBe("twilio");
  });
});

describe("customer notify activation", () => {
  it("0185 turns customer messages on and does not enable posting", () => {
    const sql = read("supabase/migrations/0185_activate_customer_notify.sql");
    expect(sql).toContain("notify_customers = true");
    expect(sql).toContain("notify_staff = true");
    expect(sql).toContain("Do NOT set posting_enabled");
    expect(sql).not.toMatch(/posting_enabled\s*=\s*true/);
  });

  it("Settings → Notifications is the activation desk", () => {
    const page = read("src/app/(app)/settings/notifications/page.tsx");
    expect(page).toContain("SendTestForm");
    expect(page).toContain("TELNYX_API_KEY");
    expect(page).toContain("RESEND_API_KEY");
    expect(page).not.toContain("Off (recommended for now)");
    expect(page).toContain("Turn this");
    const form = read("src/app/(app)/settings/notifications/send-test-form.tsx");
    expect(form).toContain("Send test email to me");
    expect(form).toContain("Send test text to me");
    const actions = read("src/app/(app)/settings/notifications/actions.ts");
    expect(actions).toContain("sendTestMessage");
    expect(actions).toContain("sendSms");
  });

  it("estimate and invoice send fan out email and SMS", () => {
    const estimates = read("src/app/(app)/estimates/actions.ts");
    expect(estimates).toContain("sendCustomerEmailAndSms");
    expect(estimates).toContain("full_name, email, phone");
    const invoices = read("src/app/(app)/invoices/actions.ts");
    expect(invoices).toContain("sendCustomerEmailAndSms");
    expect(invoices).toContain("full_name, email, phone");
    const chat = read("src/app/(app)/customers/[id]/message-actions.ts");
    expect(chat).toContain("sendCustomerEmailAndSms");
  });

  it("SendToClient accepts phone as well as email", () => {
    const src = read("src/components/send-to-client.tsx");
    expect(src).toContain("phone?: string | null");
    expect(src).toContain("or phone on file");
    const estimatePage = read("src/app/(app)/estimates/[id]/page.tsx");
    expect(estimatePage).toMatch(/phone=\{customer\?\.phone/);
  });

  it("send helpers read the shared config", () => {
    expect(read("src/lib/notify.ts")).toContain("readMessagingConfig");
    expect(read("src/lib/sms.ts")).toContain("readMessagingConfig");
    expect(read("src/lib/notify-customer.ts")).toContain("combineMessageSends");
  });
});
