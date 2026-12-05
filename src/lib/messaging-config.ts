/**
 * Whether email and text can actually send. SERVER-SAFE: never returns secrets.
 * One source of truth for Settings → Notifications and the send helpers.
 */
import { COMPANY_NAME } from "@/lib/nav";

export type SmsProviderName = "telnyx" | "twilio" | "none";

export interface MessagingConfig {
  emailReady: boolean;
  /** Display-only From header. Not a secret. */
  emailFrom: string;
  /** Resend sandbox From only delivers to the Resend account owner. */
  emailSandboxFrom: boolean;
  smsProvider: SmsProviderName;
  smsReady: boolean;
}

type EnvMap = Record<string, string | undefined>;

function present(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

export function readMessagingConfig(env: EnvMap = process.env): MessagingConfig {
  const emailFrom =
    env.NOTIFY_FROM_EMAIL?.trim() || `${COMPANY_NAME} <onboarding@resend.dev>`;
  const telnyxReady = present(env.TELNYX_API_KEY) && present(env.TELNYX_FROM);
  const twilioAuth =
    (present(env.TWILIO_API_KEY_SID) && present(env.TWILIO_API_KEY_SECRET)) ||
    present(env.TWILIO_AUTH_TOKEN);
  const twilioReady =
    present(env.TWILIO_ACCOUNT_SID) && present(env.TWILIO_FROM) && twilioAuth;
  const smsProvider: SmsProviderName = telnyxReady
    ? "telnyx"
    : twilioReady
      ? "twilio"
      : "none";
  return {
    emailReady: present(env.RESEND_API_KEY),
    emailFrom,
    emailSandboxFrom: /onboarding@resend\.dev/i.test(emailFrom),
    smsProvider,
    smsReady: smsProvider !== "none",
  };
}
