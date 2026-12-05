"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { sendTestMessage, type TestMessageState } from "./actions";

const initial: TestMessageState = { ok: false, detail: "", at: 0 };

export function SendTestForm({
  kind,
  disabled,
  missingHint,
}: {
  kind: "email" | "sms";
  disabled?: boolean;
  missingHint?: string;
}) {
  const [state, action, pending] = useActionState(sendTestMessage, initial);

  useEffect(() => {
    if (!state.at) return;
    if (state.ok) {
      toast.success(kind === "email" ? "Test email sent to you." : "Test text sent to you.");
    } else {
      toast.error(state.detail);
    }
  }, [state, kind]);

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="kind" value={kind} />
      <Button type="submit" size="sm" variant="outline" disabled={disabled || pending}>
        {pending
          ? "Sending…"
          : kind === "email"
            ? "Send test email to me"
            : "Send test text to me"}
      </Button>
      {disabled && missingHint ? (
        <p className="text-xs text-amber-700 dark:text-amber-500">{missingHint}</p>
      ) : null}
    </form>
  );
}