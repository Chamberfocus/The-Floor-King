"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { FloorKingAiChat } from "@/components/floor-king-ai";

/** Always-on Floor King AI — sparkle button on every staff page. */
export function FieldAssistant({ field = false }: { field?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  if (pathname === "/assistant") return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ask Floor King AI"
        className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-1 ring-black/5 transition active:scale-95 md:bottom-6 print:hidden"
      >
        <Sparkles className="size-6" />
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="flex max-h-[90svh] flex-col gap-0 overflow-hidden rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] sm:max-h-[85svh] md:inset-y-0 md:right-0 md:left-auto md:h-full md:max-h-none md:w-[28rem] md:max-w-[28rem] md:rounded-none md:border-l"
        >
          <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
            <SheetTitle className="flex items-center gap-2 text-base">
              <Sparkles className="size-4 text-primary" /> Floor King AI
            </SheetTitle>
            <Button variant="ghost" size="icon-sm" onClick={() => setOpen(false)} aria-label="Close">
              <X className="size-4" />
            </Button>
          </div>
          <FloorKingAiChat compact field={field} />
        </SheetContent>
      </Sheet>
    </>
  );
}
