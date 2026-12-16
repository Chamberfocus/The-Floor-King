import { assignmentSetsSalesperson } from "@/lib/lead-intake";

/**
 * Booking an estimate visit with a salesperson makes them the customer's
 * salesperson when the file has none yet. The visit and the customer page then
 * name the same person instead of the page reading "Unassigned".
 *
 * Never replaces a salesperson already on the file, and never makes a
 * non-selling role (installer, warehouse, scheduler) the salesperson.
 * Best-effort: the visit is already booked, so a failure here is not fatal.
 */
export async function claimSalespersonIfUnassigned(
  // The server client is loosely typed across actions.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  customerId: string | null | undefined,
  salespersonId: string | null | undefined,
): Promise<void> {
  if (!customerId || !salespersonId) return;
  try {
    const { data: cust } = await supabase
      .from("customers")
      .select("assigned_to")
      .eq("id", customerId)
      .maybeSingle();
    if (!cust || cust.assigned_to) return;
    const { data: rep } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", salespersonId)
      .maybeSingle();
    if (
      !assignmentSetsSalesperson({
        assigneeRole: (rep?.role as string | null) ?? null,
        currentSalespersonId: null,
      })
    ) {
      return;
    }
    await supabase
      .from("customers")
      .update({ assigned_to: salespersonId })
      .eq("id", customerId)
      .is("assigned_to", null);
  } catch {
    /* the visit is booked; the salesperson can still be set from the customer */
  }
}
