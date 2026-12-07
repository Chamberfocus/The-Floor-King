"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Opens the browser print dialog. Download PDF is a separate button
 * (`DownloadPrintButton`) so print and file-save are not the same action.
 */
export function PrintButton({
  label = "Print",
  variant = "outline",
  size = "default",
  className,
}: {
  label?: string;
  variant?: "outline" | "default" | "ghost" | "secondary";
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={() => window.print()}
    >
      <Printer className="size-4" /> {label}
    </Button>
  );
}
