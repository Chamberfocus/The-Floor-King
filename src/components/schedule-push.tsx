"use client";

import { useRef, useState, type ReactNode } from "react";
import { CalendarCheck } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { VariantProps } from "class-variance-authority";

type ButtonVariant = VariantProps<typeof buttonVariants>["variant"];
type ButtonSize = VariantProps<typeof buttonVariants>["size"];

/**
 * Booking confirmation that decides WHO gets notified — the customer and/or the
 * assigned installer/estimator. Two independent toggles, then Book/Cancel. The
 * booking itself always happens; the toggles only control notifications.
 *
 * Form mode only: place inside a `<form action={serverAction}>`. It writes hidden
 * `send_email` (customer) and `notify_assignee` (installer/estimator) as
 * "yes"/"no" for the action to read.
 */
export function SchedulePush({
  customerName,
  customerEmail,
  customerPhone,
  assigneeRole,
  title,
  description,
  confirmLabel = "Book",
  /** When the goods are not in, a blank override reason only requests the date. */
  holdUntilMaterial = false,
  children,
  variant,
  size,
  className,
  disabled,
}: {
  customerName?: string | null;
  /** null = customer has no email. Combined with phone to decide if notify is possible. */
  customerEmail?: string | null;
  customerPhone?: string | null;
  /** e.g. "installer" or "estimator" — labels the second toggle. */
  assigneeRole: string;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  /** Hide the notify toggles when this booking is only a request. */
  holdUntilMaterial?: boolean;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const custRef = useRef<HTMLInputElement>(null);
  const assigneeRef = useRef<HTMLInputElement>(null);

  const custAddr = typeof customerEmail === "string" ? customerEmail.trim() : "";
  const phoneAddr = typeof customerPhone === "string" ? customerPhone.trim() : "";
  const knownNoContact = customerEmail === null && customerPhone === null;
  const [emailCustomer, setEmailCustomer] = useState(true);
  const [notifyAssignee, setNotifyAssignee] = useState(true);
  const [requestOnly, setRequestOnly] = useState(false);

  const openDialog = () => {
    const form = triggerRef.current?.closest("form");
    if (form && !form.reportValidity()) return;
    const reason = (
      form?.querySelector<HTMLInputElement>('input[name="materials_override_reason"]')?.value ?? ""
    ).trim();
    const requesting = holdUntilMaterial && !reason;
    setRequestOnly(requesting);
    if (requesting) {
      setEmailCustomer(false);
      setNotifyAssignee(false);
    }
    setOpen(true);
  };

  const confirm = () => {
    if (pending) return;
    setPending(true);
    setOpen(false);
    const form = triggerRef.current?.closest("form");
    if (requestOnly) {
      if (custRef.current) custRef.current.value = "no";
      if (assigneeRef.current) assigneeRef.current.value = "no";
    } else {
      if (custRef.current)
        custRef.current.value = emailCustomer && !knownNoContact ? "yes" : "no";
      if (assigneeRef.current) assigneeRef.current.value = notifyAssignee ? "yes" : "no";
    }
    form?.requestSubmit();
  };

  const who = customerName?.split(" ")[0] || "the customer";

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant={variant}
        size={size}
        className={className}
        disabled={disabled || pending}
        onClick={openDialog}
      >
        {children}
      </Button>
      <input ref={custRef} type="hidden" name="send_email" defaultValue="yes" />
      <input ref={assigneeRef} type="hidden" name="notify_assignee" defaultValue="yes" />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>

          <div className="space-y-2.5 py-1">
            {requestOnly ? (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                The crew is held. The customer and the installer are not told this date is locked.
              </p>
            ) : null}
            {requestOnly ? null : (
            <>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Who should we notify?
            </p>

            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm ${
                knownNoContact ? "opacity-60" : "cursor-pointer"
              }`}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={emailCustomer && !knownNoContact}
                disabled={knownNoContact}
                onChange={(e) => setEmailCustomer(e.target.checked)}
              />
              <span>
                <span className="font-medium">Email &amp; text {who}</span>
                <span className="block text-xs text-muted-foreground">
                  {knownNoContact
                    ? "No email or phone on file — nothing will be sent."
                    : `Their confirmation with the arrival window${custAddr || phoneAddr ? ` → ${[custAddr, phoneAddr].filter(Boolean).join(" · ")}` : ""}.`}
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={notifyAssignee}
                onChange={(e) => setNotifyAssignee(e.target.checked)}
              />
              <span>
                <span className="font-medium">Notify the assigned {assigneeRole}</span>
                <span className="block text-xs text-muted-foreground">
                  Sends them the date, arrival window, and address for the job.
                </span>
              </span>
            </label>
            </>
            )}
          </div>

          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="button" onClick={confirm} disabled={pending}>
              <CalendarCheck className="size-4" /> {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
