"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Truck } from "lucide-react";
import { SendToClient } from "@/components/send-to-client";
import { notifyOnTheWay } from "./onway-actions";

export function OnTheWayButton({
  customerId,
  customerName,
  customerEmail,
  customerPhone,
}: {
  customerId: string;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
}) {
  const [pending, start] = useTransition();
  const run = (sendEmail: boolean) =>
    start(async () => {
      const r = await notifyOnTheWay(customerId, sendEmail);
      if (r.error) {
        toast.error(r.error);
      } else if (!sendEmail) {
        toast.success("Posted to their portal (no email/text)");
      } else if (r.notify.status === "success") {
        toast.success(
          r.eta
            ? `Customer notified — ETA ~${r.eta}`
            : "Customer notified you're on the way",
        );
      } else if (r.notify.status === "failed") {
        toast.error(
          `On-the-way posted, but notify failed: ${r.notify.error}`,
        );
      } else {
        toast.success(
          `Posted to their portal. Email/text was not sent: ${r.notify.reason}`,
        );
      }
    });
  return (
    <SendToClient
      variant="outline"
      size="lg"
      disabled={pending}
      clientName={customerName}
      email={customerEmail}
      phone={customerPhone}
      title="Let the customer know you're on the way?"
      description="Sends an ETA by email and text. Either way it's posted in their portal."
      sendLabel="Email & text"
      skipLabel="Portal only"
      onChoose={run}
    >
      <Truck className="size-4" /> {pending ? "Sending…" : "On our way"}
    </SendToClient>
  );
}
