"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Trash2, Save, Printer, Download, Sparkles, Bookmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SegmentedField } from "@/components/ui/segmented-field";
import { cn } from "@/lib/utils";
import type { CustomerScope } from "@/lib/customer-scope";
import { formatMoney, docRef } from "@/lib/format";
import { customerDocFileName } from "@/lib/customer-document";
import { downloadPrintDoc } from "@/lib/download-print-doc";
import { InvoicePrintDoc } from "./invoice-print";
import {
  itemAmount,
  invoiceTotals,
  type SaveInvoiceInput,
} from "@/lib/invoice-calc";
import { effectiveInvoiceBalance } from "@/lib/credit-ar";
import {
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_ORDER,
  ESTIMATE_PRESENTATION_LABELS,
  type Invoice,
  type InvoiceStatus,
  type EstimatePresentation,
  type Customer,
  type OrgSettings,
} from "@/lib/types";
import { saveInvoice } from "./actions";
import { writeScopeDescription } from "@/app/(app)/estimates/ai-actions";

interface ItemState {
  key: string;
  description: string;
  quantity: string;
  unit: string;
  rate: string;
}

const inputSm =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function InvoiceBuilder({
  invoice,
  amountPaid,
  amountCredited = 0,
  amountDeposited = 0,
  amountWrittenOff = 0,
  customer,
  org,
  scope,
  narrative,
  preview = false,
}: {
  invoice: Invoice;
  amountPaid: number;
  /** Active credit applications — same canonical remaining as Payments card. */
  amountCredited?: number;
  amountDeposited?: number;
  amountWrittenOff?: number;
  customer: Customer | null;
  org: OrgSettings;
  preview?: boolean;
  /** Full customer scope from the linked estimate/job (the printed copy shows
   *  this instead of quantities and unit prices). Null when nothing is linked. */
  scope?: CustomerScope | null;
  narrative?: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const keyCounter = useRef(0);
  const newKey = () => `it${keyCounter.current++}`;

  const emptyItem = (): ItemState => ({
    key: newKey(),
    description: "",
    quantity: "",
    unit: "sqft",
    rate: "",
  });

  const [number, setNumber] = useState(invoice.number ?? "");
  const [status, setStatus] = useState<InvoiceStatus>(invoice.status);
  const [presentation, setPresentation] = useState<EstimatePresentation>(
    invoice.presentation ?? "detailed",
  );
  const [issueDate, setIssueDate] = useState(invoice.issue_date ?? "");
  const [dueDate, setDueDate] = useState(invoice.due_date ?? "");
  const [taxRate, setTaxRate] = useState(String(invoice.tax_rate ?? 0));
  const [notes, setNotes] = useState(invoice.notes ?? "");
  const [terms, setTerms] = useState(invoice.terms ?? "");
  const [items, setItems] = useState<ItemState[]>(() => {
    const initial = (invoice.items ?? []).map((it) => ({
      key: newKey(),
      description: it.description ?? "",
      quantity: it.quantity?.toString() ?? "",
      unit: it.unit ?? "sqft",
      rate: it.rate?.toString() ?? "",
    }));
    return initial.length ? initial : [emptyItem()];
  });

  const [aiBusy, setAiBusy] = useState(false);
  const aiDescribe = async () => {
    const lines = items
      .filter((it) => it.description.trim())
      .map((it) => ({
        description: it.description,
        quantity: Number(it.quantity) || null,
        unit: it.unit,
      }));
    if (!lines.length) {
      toast.error("Add line items first.");
      return;
    }
    setAiBusy(true);
    const res = await writeScopeDescription({ kind: "invoice", lines });
    setAiBusy(false);
    if (res.error) toast.error(res.error);
    else {
      setNotes(res.text.trim());
      toast.success("Description written — review & edit as needed");
    }
  };

  const updateItem = (i: number, patch: Partial<ItemState>) =>
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const addItem = () => setItems((prev) => [...prev, emptyItem()]);
  const removeItem = (i: number) =>
    setItems((prev) => prev.filter((_, j) => j !== i));

  const lineTotals = invoiceTotals(
    items.map((it) => ({ quantity: it.quantity, rate: it.rate })),
    taxRate,
    0,
  );
  const totals = {
    ...lineTotals,
    paid: amountPaid,
    credited: amountCredited,
    deposited: amountDeposited,
    writtenOff: amountWrittenOff,
    balance: effectiveInvoiceBalance({
      items: items.map((it) => ({ quantity: it.quantity, rate: it.rate })),
      taxRate,
      amountPaid,
      appliedCredits: amountCredited,
      appliedDeposits: amountDeposited,
      appliedWriteOffs: amountWrittenOff,
    }).amountDue,
  };

  const buildInput = (): SaveInvoiceInput => ({
    number,
    status,
    presentation,
    issue_date: issueDate || null,
    due_date: dueDate || null,
    tax_rate: taxRate,
    notes,
    terms,
    items: items.map((it) => ({
      description: it.description,
      quantity: it.quantity || null,
      unit: it.unit,
      rate: it.rate || null,
    })),
  });

  const save = (opts: { stash?: boolean } = {}) =>
    new Promise<void>((resolve) => {
      startTransition(async () => {
        try {
          const res = await saveInvoice(invoice.id, buildInput());
          if (res.error) {
            toast.error(res.error);
            return;
          }
          toast.success(opts.stash ? "Saved for later" : "Invoice saved");
          // "Save for later" stashes to /saved; a plain save returns to the
          // customer's dashboard (the job's spine) — only on a successful save.
          if (opts.stash) router.push("/saved");
          else if (invoice.customer_id) router.push(`/customers/${invoice.customer_id}`);
          else router.refresh();
        } finally {
          resolve();
        }
      });
    });

  const invoiceFileName = customerDocFileName(
    "invoice",
    number || docRef("INV", invoice.id),
    customer?.full_name,
  );

  // Save first so the record matches the printout, then open the print dialog.
  const saveThenPrint = () =>
    startTransition(async () => {
      const res = await saveInvoice(invoice.id, buildInput());
      if (res.error) {
        toast.error(res.error);
        return;
      }
      window.print();
    });

  const saveThenDownload = () =>
    startTransition(async () => {
      const res = await saveInvoice(invoice.id, buildInput());
      if (res.error) {
        toast.error(res.error);
        return;
      }
      try {
        await downloadPrintDoc({ fileName: invoiceFileName });
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Couldn't download the PDF.",
        );
      }
    });

  return (
    <>
    <InvoicePrintDoc
      org={org}
      customer={customer}
      number={number || docRef("INV", invoice.id)}
      issueDate={issueDate}
      dueDate={dueDate}
      presentation={presentation}
      notes={notes}
      terms={terms}
      items={items.map((it) => ({
        description: it.description,
        amount: itemAmount(it),
      }))}
      totals={totals}
      scope={scope ?? null}
      narrative={narrative ?? null}
      preview={preview}
    />
    <div className={cn("pb-44 md:pb-24 print:hidden", preview && "hidden")}>
      <Card className="mb-6">
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="number">Invoice #</Label>
            <Input
              id="number"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Status</Label>
            <SegmentedField
              value={status}
              onChange={(v) => setStatus(v as InvoiceStatus)}
              options={INVOICE_STATUS_ORDER.map((s) => ({
                value: s,
                label: INVOICE_STATUS_LABELS[s],
              }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tax">Tax rate %</Label>
            <Input
              id="tax"
              type="number"
              step="0.01"
              min="0"
              value={taxRate}
              onChange={(e) => setTaxRate(e.target.value)}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Customer sees</Label>
            <SegmentedField
              value={presentation}
              onChange={(v) => setPresentation(v as EstimatePresentation)}
              options={(Object.keys(ESTIMATE_PRESENTATION_LABELS) as EstimatePresentation[]).map(
                (p) => ({ value: p, label: ESTIMATE_PRESENTATION_LABELS[p] }),
              )}
            />
            <p className="text-xs text-muted-foreground">
              Lump sum prints one total (a “ball of wax”); Itemized prints the
              lines. You always keep the line items for your records.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="issue">Issue date</Label>
            <DateField
              id="issue"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="due">Due date</Label>
            <DateField
              id="due"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-base">Line items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.map((it, i) => (
            <div key={it.key} className="rounded-md border p-3">
              <Input
                value={it.description}
                onChange={(e) => updateItem(i, { description: e.target.value })}
                placeholder="Description"
              />
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Qty
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={it.quantity}
                    onChange={(e) => updateItem(i, { quantity: e.target.value })}
                    className={cn(inputSm, "w-24")}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Unit
                  </label>
                  <input
                    value={it.unit}
                    onChange={(e) => updateItem(i, { unit: e.target.value })}
                    className={cn(inputSm, "w-20")}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Rate
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                      $
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      value={it.rate}
                      onChange={(e) => updateItem(i, { rate: e.target.value })}
                      className={cn(inputSm, "w-28 pl-5")}
                    />
                  </div>
                </div>
                <div className="ml-auto text-right">
                  <div className="text-xs text-muted-foreground">Amount</div>
                  <div className="font-semibold">
                    {formatMoney(
                      itemAmount({ quantity: it.quantity, rate: it.rate }),
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove item"
                  onClick={() => removeItem(i)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={addItem}>
            <Plus className="size-3.5" /> Add item
          </Button>

          <div className="ml-auto w-full max-w-xs space-y-1 border-t pt-3 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span>{formatMoney(totals.subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Tax ({taxRate || 0}%)</span>
              <span>{formatMoney(totals.tax)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{formatMoney(totals.total)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Paid</span>
              <span>{formatMoney(totals.paid)}</span>
            </div>
            {totals.credited > 0 ? (
              <div className="flex justify-between text-muted-foreground">
                <span>Credits applied</span>
                <span>{formatMoney(totals.credited)}</span>
              </div>
            ) : null}
            {totals.deposited > 0 ? (
              <div className="flex justify-between text-muted-foreground">
                <span>Deposits applied</span>
                <span>{formatMoney(totals.deposited)}</span>
              </div>
            ) : null}
            {totals.writtenOff > 0 ? (
              <div className="flex justify-between text-muted-foreground">
                <span>Write-offs</span>
                <span>{formatMoney(totals.writtenOff)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-base font-semibold">
              <span>Balance due</span>
              <span>{formatMoney(totals.balance)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="notes">Notes (shown to customer)</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={aiDescribe}
                disabled={aiBusy}
              >
                <Sparkles className="size-3.5" /> {aiBusy ? "Writing…" : "AI describe"}
              </Button>
            </div>
            <textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="terms">Payment terms</Label>
            <textarea
              id="terms"
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              rows={3}
              placeholder="e.g. Due on receipt. Pay by card, check, or financing."
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        </CardContent>
      </Card>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t bg-background/95 p-3 backdrop-blur md:bottom-0 md:pl-64">
        <div className="mx-auto flex max-w-4xl items-center justify-end gap-2 px-1">
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={saveThenPrint}
          >
            <Printer className="size-4" /> Save &amp; print
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={saveThenDownload}
          >
            <Download className="size-4" /> Save &amp; download
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={isPending}
            onClick={() => save({ stash: true })}
          >
            <Bookmark className="size-4" /> Save for later
          </Button>
          {status === "void" && invoice.status !== "void" ? (
            <ConfirmButton
              disabled={isPending}
              onConfirm={() => save()}
              title="Void this invoice?"
              description="Voiding cancels the invoice and stops its balance from counting. This is hard to reverse."
              confirmLabel="Void invoice"
              destructive
            >
              <Save className="size-4" /> {isPending ? "Saving…" : "Save invoice"}
            </ConfirmButton>
          ) : (
            <Button type="button" disabled={isPending} onClick={() => save()}>
              <Save className="size-4" /> {isPending ? "Saving…" : "Save invoice"}
            </Button>
          )}
        </div>
      </div>
    </div>
    </>
  );
}
