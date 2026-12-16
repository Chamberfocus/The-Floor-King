/**
 * Sign-in rules shared by the login page and its actions. Pure: no database,
 * so the golden tests can pin them.
 */
import { normalizePhoneDigits } from "@/lib/customer-duplicate";

/** Shown when the password is right but the login has no staff profile. */
export const NO_PROFILE_MESSAGE =
  "This login has no profile, so the app can't open it. Ask an admin to restore the account.";

/** Only internal paths; anything else lands on "/", which routes by role. */
export function safeLoginDestination(next: unknown): string {
  const value = typeof next === "string" ? next : "";
  return value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

/** What the person should read when Supabase rejects the sign-in. */
export function loginFailureMessage(
  error: { message?: string | null; code?: string | null } | null | undefined,
  via: "email" | "phone" = "email",
): string {
  const text = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
  if (text.includes("banned") || text.includes("user_banned")) {
    return "This login is turned off. Ask an admin to turn it back on in Team.";
  }
  if (text.includes("not confirmed") || text.includes("email_not_confirmed")) {
    return "This email isn't confirmed yet. Ask an admin to confirm it.";
  }
  return via === "phone"
    ? "Incorrect phone number or PIN. Please try again."
    : "Incorrect email or password. Please try again.";
}

/**
 * The same phone number written the ways it can be stored on a profile:
 * typed as-is, digits only, 216-555-1212, (216) 555-1212, with or without +1.
 * Used to look a phone login up; the caller still compares digits exactly.
 */
export function phoneLookupValues(raw: string): string[] {
  const digits = normalizePhoneDigits(raw);
  const values = new Set<string>();
  const add = (value: string) => {
    const trimmed = value.trim();
    if (trimmed) values.add(trimmed);
  };
  add(raw);
  add(digits);
  if (digits.length === 10) {
    const a = digits.slice(0, 3);
    const b = digits.slice(3, 6);
    const c = digits.slice(6);
    add(`${a}-${b}-${c}`);
    add(`${a}.${b}.${c}`);
    add(`${a} ${b} ${c}`);
    add(`(${a}) ${b}-${c}`);
    add(`(${a})${b}-${c}`);
    add(`1${digits}`);
    add(`+1${digits}`);
    add(`1-${a}-${b}-${c}`);
    add(`+1 ${a}-${b}-${c}`);
    add(`+1 (${a}) ${b}-${c}`);
  }
  return [...values];
}

/**
 * Pick the one login whose stored phone is this number. Two logins on the
 * same number is an error the admin must fix, not a coin toss.
 */
export function pickPhoneLogin(
  rows: { email: string | null; phone: string | null }[],
  typedPhone: string,
): { email: string } | { error: string } | null {
  const want = normalizePhoneDigits(typedPhone);
  if (!want) return null;
  const hits = rows.filter(
    (row) => !!row.email && normalizePhoneDigits(row.phone) === want,
  );
  if (hits.length > 1) {
    return { error: "That phone number is on more than one login. Ask an admin to fix it." };
  }
  return hits[0]?.email ? { email: hits[0].email } : null;
}
