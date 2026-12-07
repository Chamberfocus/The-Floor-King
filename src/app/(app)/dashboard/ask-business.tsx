"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { FloorKingAiChat } from "@/components/floor-king-ai";

export function AskBusiness() {
  return (
    <Card className="mb-6 border-primary/30">
      <CardContent className="pt-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Sparkles className="size-4" />
            </span>
            <p className="font-semibold">Floor King AI</p>
          </div>
          <Link
            href="/assistant"
            className="text-xs font-medium text-primary hover:underline"
          >
            Open full page
          </Link>
        </div>
        <div className="flex h-[28rem] flex-col overflow-hidden rounded-lg border">
          <FloorKingAiChat />
        </div>
      </CardContent>
    </Card>
  );
}
