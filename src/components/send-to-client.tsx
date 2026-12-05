"use client";

import { useRef, useState, type ReactNode } from "react";
import { Mail, MailX, MessageSquare } from "lucide-react";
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
 * A trigger that, before a client-facing action runs, asks whether the CLIENT
 * should get an email and/or text. Three outcomes: Send, Skip (do the action
 * but don't message), or Cancel. The action itself always still happens on
 * Send/Skip — only the message is gated.
 *
 * Two modes:
 *  • Form (default): place inside a `<form action={serverAction}>`. On Send it
 *    submits with the hidden `fieldName` = "yes"; on Skip = "no". Read that in
 *    the action to decide whether to email/text.
 *  • Callback: pass `onChoose(sendEmail)` to run a handler instead of submitting.
 */
export function SendToClient({
  clientName,
  email,
  phone,
  title,
  description,
  sendLabel = "Send email & text",
  skipLabel = "Skip messages",
  fieldName = "send_email",
  onChoose,
  disabled,
  children,
  variant,
  size,
  className,
}: {
  clientName?: string | null;
  /** The client's email — when empty, sending is disabled unless a phone is on file. */
  email?: string | null;
  phone?: string | null;
  title?: string;
  description?: ReactNode;
  sendLabel?: string;
  skipLabel?: string;
  fieldName?: string;
  /** Callback mode: run this instead of submitting a form. */
  onChoose?: (sendEmail: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const emailAddr = typeof email === "string" ? email.trim() : "";
  const phoneAddr = typeof phone === "string" ? phone.trim() : "";
  const contactUnknown = email === undefined && phone === undefined;
  const canSend = contactUnknown || Boolean(emailAddr || phoneAddr);

  const openDialog = () => {
    // In form mode, enforce native validation (required fields) before asking.
    if (!onChoose) {
      const form = triggerRef.current?.closest("form");
      if (form && !form.reportValidity()) return;
    }
    setOpen(true);
  };

  const choose = (sendEmail: boolean) => {
    setOpen(false);
    if (onChoose) {
      onChoose(sendEmail);
      return;
    }
    const form = triggerRef.current?.closest("form");
    if (fieldRef.current) fieldRef.current.value = sendEmail ? "yes" : "no";
    form?.requestSubmit();
  };

  const who = clientName?.split(" ")[0] || "the client";
  const heading = title ?? `Message ${who}?`;
  const channels = [emailAddr && "email", phoneAddr && "text"].filter(Boolean);
  const channelLine =
    channels.length === 2
      ? "email and text"
      : channels[0] === "text"
        ? "text"
        : "email";

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant={variant}
        size={size}
        className={className}
        disabled={disabled}
        onClick={openDialog}
      >
        {children}
      </Button>
      {!onChoose ? (
        <input ref={fieldRef} type="hidden" name={fieldName} defaultValue="yes" />
      ) : null}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{heading}</DialogTitle>
            <DialogDescription>
              {canSend ? (
                <>
                  {description ? <>{description} </> : null}
                  {emailAddr || phoneAddr ? (
                    <>
                      We&rsquo;ll {channelLine}
                      {emailAddr ? (
                        <>
                          {" "}
                          <span className="font-medium text-foreground">{emailAddr}</span>
                        </>
                      ) : null}
                      {emailAddr && phoneAddr ? " and " : null}
                      {phoneAddr ? (
                        <>
                          {" "}
                          <span className="font-medium text-foreground">{phoneAddr}</span>
                        </>
                      ) : null}
                      .
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {clientName ? `${clientName} has` : "This client has"} no email
                  or phone on file, so nothing will be sent. You can still continue.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="outline" onClick={() => choose(false)}>
              <MailX className="size-4" /> {skipLabel}
            </Button>
            {canSend ? (
              <Button type="button" onClick={() => choose(true)}>
                {phoneAddr && !emailAddr ? (
                  <MessageSquare className="size-4" />
                ) : (
                  <Mail className="size-4" />
                )}{" "}
                {sendLabel}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}