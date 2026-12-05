import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, BellRing, Mail, MessageSquare, Users, User } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { requireProfile } from "@/lib/auth";
import { getBusinessSettings } from "@/lib/data/business-settings";
import { readMessagingConfig } from "@/lib/messaging-config";
import { setNotifyFlag } from "./actions";
import { SendTestForm } from "./send-test-form";

export const metadata: Metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

function StatusChip({ ready }: { ready: boolean }) {
  return (
    <span
      className={
        ready
          ? "rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
          : "rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
      }
    >
      {ready ? "Ready" : "Needs keys"}
    </span>
  );
}

function Toggle({
  field,
  on,
  onLabel,
  offLabel,
}: {
  field: string;
  on: boolean;
  onLabel: string;
  offLabel: string;
}) {
  return (
    <form action={setNotifyFlag}>
      <input type="hidden" name="field" value={field} />
      <input type="hidden" name="on" value={on ? "false" : "true"} />
      <Button type="submit" size="sm" variant={on ? "default" : "outline"}>
        {on ? onLabel : offLabel}
      </Button>
    </form>
  );
}

export default async function NotificationsSettingsPage() {
  const me = await requireProfile();
  if (me.role !== "admin") redirect("/");
  const s = await getBusinessSettings();
  const msg = readMessagingConfig();
  const smsLabel =
    msg.smsProvider === "telnyx"
      ? "Telnyx"
      : msg.smsProvider === "twilio"
        ? "Twilio"
        : null;

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        href="/settings"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to settings
      </Link>
      <PageHeader
        title="Notifications"
        description="Turn email and text on, then send a test to yourself. Customer messages stay off until that switch is On."
      />

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <Mail className="size-4 text-primary" /> Email
            </span>
            <StatusChip ready={msg.emailReady} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {msg.emailReady ? (
            <p className="text-sm text-muted-foreground">
              Resend is configured. Sending as{" "}
              <span className="font-medium text-foreground">{msg.emailFrom}</span>
              {msg.emailSandboxFrom
                ? ". That sandbox From only delivers to the Resend account owner until you verify clevelandfloorking.com and set NOTIFY_FROM_EMAIL in Vercel."
                : "."}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Add <code className="text-foreground">RESEND_API_KEY</code> (and a
              verified <code className="text-foreground">NOTIFY_FROM_EMAIL</code>)
              in Vercel environment variables.
            </p>
          )}
          <SendTestForm
            kind="email"
            disabled={!msg.emailReady}
            missingHint="Email cannot send until RESEND_API_KEY is set in Vercel."
          />
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <MessageSquare className="size-4 text-primary" /> Text messages
            </span>
            <StatusChip ready={msg.smsReady} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {msg.smsReady ? (
            <p className="text-sm text-muted-foreground">
              Texts send through {smsLabel}. Test goes to the phone on your team
              profile.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Add Telnyx keys in Vercel (<code className="text-foreground">TELNYX_API_KEY</code>{" "}
              and <code className="text-foreground">TELNYX_FROM</code>), or Twilio
              (<code className="text-foreground">TWILIO_ACCOUNT_SID</code>,{" "}
              <code className="text-foreground">TWILIO_FROM</code>, and{" "}
              <code className="text-foreground">TWILIO_AUTH_TOKEN</code>).
            </p>
          )}
          <SendTestForm
            kind="sms"
            disabled={!msg.smsReady}
            missingHint="Texts cannot send until Telnyx or Twilio keys are set in Vercel."
          />
          {!me.phone ? (
            <p className="text-xs text-muted-foreground">
              Your login has no phone yet — add one in Settings → Team before
              testing a text.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="size-4 text-primary" /> Staff, installers, sales &amp; warehouse
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-sm text-muted-foreground">
            Texts &amp; emails to your <strong>team</strong> — installer schedule
            changes, job assignments, warehouse hand-offs, time-off approvals, and
            daily/owner reports.
          </p>
          <Toggle
            field="notify_staff"
            on={s.notify_staff}
            onLabel="On"
            offLabel="Off — turn on"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <User className="size-4 text-primary" /> Customers
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-sm text-muted-foreground">
            Texts &amp; emails to <strong>customers</strong> — appointment and
            install confirmations, &ldquo;on the way,&rdquo; estimates, invoices,
            and portal messages. Turn this <strong>on</strong> to start sending.
          </p>
          <Toggle
            field="notify_customers"
            on={s.notify_customers}
            onLabel="On"
            offLabel="Off — turn on"
          />
        </CardContent>
      </Card>

      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <BellRing className="size-3.5" /> Test messages go to your login. Staff
        notifications must be on for those tests to send.
      </p>
    </div>
  );
}