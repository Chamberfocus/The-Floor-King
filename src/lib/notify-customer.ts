/**
 * Fan-out a customer-facing email and/or text. The gate inside sendEmail/sendSms
 * still decides whether each actually goes out.
 */
import { sendEmail } from "@/lib/notify";
import { sendSms } from "@/lib/sms";
import { combineMessageSends, type MessageSendResult } from "@/lib/message-send";

export async function sendCustomerEmailAndSms(opts: {
  email?: string | null;
  phone?: string | null;
  subject: string;
  html: string;
  sms: string;
  tags?: { name: string; value: string }[];
}): Promise<MessageSendResult> {
  const email = opts.email?.trim() || "";
  const phone = opts.phone?.trim() || "";
  if (!email && !phone) {
    return { status: "not_attempted", reason: "No email or phone on file." };
  }
  const sends: MessageSendResult[] = [];
  if (email) {
    sends.push(
      await sendEmail({
        to: email,
        subject: opts.subject,
        html: opts.html,
        tags: opts.tags,
      }),
    );
  }
  if (phone) {
    sends.push(await sendSms(phone, opts.sms));
  }
  return combineMessageSends(sends);
}
