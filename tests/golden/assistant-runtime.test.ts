import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assistantToolSpecs,
  isAllowedAssistantNav,
  pickAssistantLeadSource,
  sanitizeAction,
} from "@/lib/assistant-runtime";

describe("sanitizeAction", () => {
  it("accepts a create_customer action", () => {
    expect(
      sanitizeAction({
        type: "create_customer",
        fullName: "Jane Smith",
        phone: "216-555-0100",
        city: "Cleveland",
        label: "Add Jane Smith",
      }),
    ).toMatchObject({
      type: "create_customer",
      fullName: "Jane Smith",
      phone: "216-555-0100",
      city: "Cleveland",
    });
  });

  it("rejects a customer with no name", () => {
    expect(
      sanitizeAction({ type: "create_customer", fullName: " ", label: "x" }),
    ).toBeNull();
  });

  it("rejects a navigate outside the app", () => {
    expect(
      sanitizeAction({ type: "navigate", url: "https://evil.example", label: "x" }),
    ).toBeNull();
    expect(
      sanitizeAction({ type: "navigate", url: "/accounting", label: "Open books" }),
    ).toBeNull();
  });

  it("allows assistant and report pages", () => {
    expect(
      sanitizeAction({ type: "navigate", url: "/assistant", label: "AI" }),
    ).toMatchObject({ url: "/assistant" });
    expect(
      sanitizeAction({
        type: "navigate",
        url: "/reports/statements",
        label: "Statements",
      }),
    ).toMatchObject({ url: "/reports/statements" });
  });
});

describe("isAllowedAssistantNav", () => {
  it("blocks protocol-relative URLs", () => {
    expect(isAllowedAssistantNav("//evil.example")).toBe(false);
  });
});

describe("pickAssistantLeadSource", () => {
  it("prefers walk-in / other over a random source", () => {
    const pick = pickAssistantLeadSource([
      { label: "Google", key: "google", active: true },
      { label: "Walk-in", key: "walk_in", active: true },
    ]);
    expect(pick?.key).toBe("walk_in");
  });

  it("prefers a source that does not need a sub-detail", () => {
    const pick = pickAssistantLeadSource([
      { label: "Walk-in", key: "walk_in", active: true, detail_required: true },
      { label: "Other", key: "other", active: true, detail_required: false },
    ]);
    expect(pick?.key).toBe("other");
  });
});

describe("assistantToolSpecs", () => {
  it("gives office money reports and create_customer", () => {
    const names = assistantToolSpecs("admin").map((t) => t.name);
    expect(names).toContain("run_report");
    expect(names).toContain("search_invoices");
    const propose = assistantToolSpecs("admin").find((t) => t.name === "propose_action");
    const enumValues = (
      propose?.input_schema as { properties: { type: { enum: string[] } } }
    ).properties.type.enum;
    expect(enumValues).toContain("create_customer");
  });

  it("hides invoice search from crew", () => {
    const names = assistantToolSpecs("crew").map((t) => t.name);
    expect(names).not.toContain("search_invoices");
  });
});

describe("server action module", () => {
  it("does not re-export types (Next would emit a missing runtime binding)", () => {
    const src = readFileSync("src/app/(app)/assistant/actions.ts", "utf8");
    expect(src).not.toMatch(/export type \{/);
    expect(src).toMatch(/import type \{ AssistantAction, AssistantChatTurn \}/);
    expect(src).toContain('from "@/lib/assistant-runtime"');
    const customersImport = readFileSync(
      "src/app/(app)/customers/import-actions.ts",
      "utf8",
    );
    expect(customersImport).not.toMatch(/export type \{/);
  });
});
