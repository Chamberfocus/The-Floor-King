"use client";

import { PrintButton } from "@/components/print-button";
import { DownloadPrintButton } from "@/components/download-print-button";

/** Print (browser dialog) and Download PDF as two separate actions. */
export function DocumentActions({
  fileName,
  size = "default",
}: {
  fileName: string;
  size?: "sm" | "default" | "lg";
}) {
  return (
    <>
      <PrintButton label="Print" size={size} />
      <DownloadPrintButton fileName={fileName} size={size} />
    </>
  );
}
