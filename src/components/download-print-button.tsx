"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadPrintDoc } from "@/lib/download-print-doc";

/** Saves the on-page `[data-print-root]` document as a PDF — separate from Print. */
export function DownloadPrintButton({
  fileName,
  label = "Download PDF",
  variant = "outline",
  size = "default",
  className,
}: {
  fileName: string;
  label?: string;
  variant?: "outline" | "default" | "ghost" | "secondary";
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void downloadPrintDoc({ fileName })
          .catch((err: unknown) => {
            toast.error(
              err instanceof Error ? err.message : "Couldn't download the PDF.",
            );
          })
          .finally(() => setBusy(false));
      }}
    >
      <Download className="size-4" /> {busy ? "Preparing PDF…" : label}
    </Button>
  );
}
