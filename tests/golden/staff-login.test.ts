import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  NO_PROFILE_MESSAGE,
  loginFailureMessage,
  phoneLookupValues,
  pickPhoneLogin,
  safeLoginDestination,
} from "@/lib/staff-login";

describe("staff sign-in", () => {
  it("never bounces a signed-in person off /login (the no-profile loop)", () => {
    const proxy = readFileSync("src/lib/supabase/proxy.ts", "utf8");
    expect(proxy).not.toMatch(/user && pathname === "\/login"/);
    const page = readFileSync("src/app/(auth)/login/page.tsx", "utf8");
    expect(page).toContain("NO_PROFILE_MESSAGE");
  });

  it("refuses a login with no profile instead of opening a page that loops", () => {
    const actions = readFileSync("src/app/(auth)/login/actions.ts", "utf8");
    expect(actions.match(/refuseWithoutProfile\(supabase, data\.user\.id\)/g)?.length).toBe(2);
    expect(NO_PROFILE_MESSAGE).toMatch(/no profile/);
  });

  it("says when a login is turned off or unconfirmed", () => {
    expect(loginFailureMessage({ message: "User is banned", code: "user_banned" })).toMatch(/turned off/);
    expect(loginFailureMessage({ message: "Email not confirmed" })).toMatch(/isn't confirmed/);
    expect(loginFailureMessage({ message: "Invalid login credentials" })).toMatch(/Incorrect email/);
    expect(loginFailureMessage({ message: "Invalid login credentials" }, "phone")).toMatch(/Incorrect phone/);
    expect(loginFailureMessage(null)).toMatch(/Incorrect email/);
  });

  it("finds a phone login whether it was saved with dashes or as digits", () => {
    const values = phoneLookupValues("(216) 555-1212");
    for (const stored of ["2165551212", "216-555-1212", "(216) 555-1212", "+12165551212", "12165551212"]) {
      expect(values).toContain(stored);
    }
    expect(pickPhoneLogin([{ email: "a@x.com", phone: "216-555-1212" }], "2165551212")).toEqual({
      email: "a@x.com",
    });
    expect(pickPhoneLogin([{ email: "a@x.com", phone: "2165551212" }], "+1 (216) 555-1212")).toEqual({
      email: "a@x.com",
    });
  });

  it("refuses a phone that belongs to two logins, and ignores other numbers", () => {
    expect(
      pickPhoneLogin(
        [
          { email: "a@x.com", phone: "2165551212" },
          { email: "b@x.com", phone: "216-555-1212" },
        ],
        "2165551212",
      ),
    ).toEqual({ error: expect.stringMatching(/more than one login/) });
    expect(pickPhoneLogin([{ email: "a@x.com", phone: "4405551212" }], "2165551212")).toBeNull();
    expect(pickPhoneLogin([{ email: null, phone: "2165551212" }], "2165551212")).toBeNull();
    expect(pickPhoneLogin([], "")).toBeNull();
  });

  it("only follows internal next paths", () => {
    expect(safeLoginDestination("/jobs/1")).toBe("/jobs/1");
    expect(safeLoginDestination("//evil.com")).toBe("/");
    expect(safeLoginDestination("https://evil.com")).toBe("/");
    expect(safeLoginDestination(undefined)).toBe("/");
  });
});
