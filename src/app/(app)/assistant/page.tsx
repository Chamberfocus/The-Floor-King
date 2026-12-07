import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Sparkles } from "lucide-react";
import { requireProfile } from "@/lib/auth";
import { FloorKingAiChat } from "@/components/floor-king-ai";

export const metadata: Metadata = { title: "AI" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AssistantPage() {
  const profile = await requireProfile();
  if (profile.role === "customer") redirect("/portal");
  const field = profile.role === "crew" || profile.role === "warehouse";

  return (
    <div className="mx-auto flex min-h-[70svh] max-w-3xl flex-col">
      <div className="mb-4 flex items-center gap-2">
        <Sparkles className="size-5 text-primary" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Floor King AI</h1>
          <p className="text-sm text-muted-foreground">
            Ask for a report, look someone up, add a lead, or tell it what to
            do. It uses the live CRM — nothing is saved until you confirm.
          </p>
        </div>
      </div>
      <div className="flex min-h-[60svh] flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        <FloorKingAiChat field={field} />
      </div>
    </div>
  );
}
