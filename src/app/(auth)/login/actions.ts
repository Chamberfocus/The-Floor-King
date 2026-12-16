"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  NO_PROFILE_MESSAGE,
  loginFailureMessage,
  phoneLookupValues,
  pickPhoneLogin,
  safeLoginDestination,
} from "@/lib/staff-login";

export interface LoginState {
  error: string | null;
}

// Only internal redirects (no open redirect via `next`). "/" routes each role
// to its own home, so login lands where the role belongs.
const safeNext = safeLoginDestination;

/**
 * The password was right, but the app runs on the profile row. Without one,
 * "/" sends them to /login, which used to send them back to "/" forever.
 * Sign them out and say why instead.
 */
async function refuseWithoutProfile(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<LoginState | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (!error && data) return null;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Already gone.
  }
  return { error: NO_PROFILE_MESSAGE };
}

export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));

  if (!email || !password) {
    return { error: "Enter your email and password." };
  }

  const supabase = await createClient();
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // No session to replace.
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    return { error: loginFailureMessage(error, "email") };
  }
  const refused = await refuseWithoutProfile(supabase, data.user.id);
  if (refused) return refused;

  revalidatePath("/", "layout");
  redirect(next);
}

/** Sign in with phone number + PIN (for field/office staff without email). */
export async function loginWithPhone(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const phone = String(formData.get("phone") ?? "").trim();
  const pin = String(formData.get("pin") ?? "");
  const next = safeNext(formData.get("next"));

  if (!phone || !pin) return { error: "Enter your phone number and PIN." };

  // Look up the login's email by phone (service role), then sign in normally.
  // A profile may store 2165551212 or 216-555-1212; both are the same number.
  let email: string | null = null;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("profiles")
      .select("email, phone")
      .in("phone", phoneLookupValues(phone));
    if (error) return { error: "Phone sign-in isn't available right now." };
    const picked = pickPhoneLogin(
      (data ?? []) as { email: string | null; phone: string | null }[],
      phone,
    );
    if (picked && "error" in picked) return { error: picked.error };
    email = picked?.email ?? null;
  } catch {
    return { error: "Phone sign-in isn't available right now." };
  }
  if (!email) return { error: "No login found for that phone number." };

  const supabase = await createClient();
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // No session to replace.
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: pin,
  });
  if (error || !data.user) return { error: loginFailureMessage(error, "phone") };
  const refused = await refuseWithoutProfile(supabase, data.user.id);
  if (refused) return refused;

  revalidatePath("/", "layout");
  redirect(next);
}
