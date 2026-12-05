"use client";

import { useState, useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import {
  ArrowLeftRight,
  UserCog,
  CalendarClock,
  Hammer,
  Scale,
  Zap,
} from "lucide-react";
import { stageIsLost, type WorkflowStageOutcome } from "@/lib/customer-lifecycle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SearchPicker } from "@/components/ui/search-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatDate, formatWallDateTime, to12 } from "@/lib/format";
import type { ArrivalWindow } from "@/lib/format";
import { QUICK_ACTION_ORDER, type QuickAction } from "@/lib/preferences";
import type { CloseoutTarget } from "@/lib/job-flow";
import { advanceWorkflow, reassignCustomer, type ReassignState } from "../actions";
import { bookInstall } from "@/app/(app)/jobs/actions";
import { EstimateScheduler } from "./estimate-scheduler";
import { CustomerSwitcher } from "./customer-switcher";

type View = "stage" | "assignee" | "estimate" | "install";

type Job = {
  id: string;
  date: string | null;
  endDate: string | null;
  window: string | null;
  installerId: string | null;
  installerName: string | null;
};

const LOST_REASONS = [
  "Price too high",
  "Went with competitor",
  "Changed their mind",
  "Couldn't reach them",
  "Bad timing",
];

function windowLabel(win: string | null): string | null {
  if (!win) return null;
  const [start, end] = win.split("-").map((s) => s.trim());
  if (!start || !end) return null;
  return `${to12(start)}–${to12(end)}`;
}

/**
 * Always-visible bar of the actions staff run most from a customer's file —
 * change stage, reassign the owner, and set/reschedule the estimate & install
 * dates — without digging into tabs or sub-pages. People-pickers are scoped to
 * the right roles for each task (sales for estimates, crew for installs).
 */
export function QuickActions({
  customerId,
  customerName,
  customerEmail,
  customerPhone,
  stages,
  currentStageId,
  currentStageName,
  currentOwnerId,
  currentOwnerName,
  ownerDutyLabel,
  reassignOptions,
  repOptions,
  installOptions,
  estimate,
  job,
  arrivalWindows,
  assignedRepId = null,
  closeout = null,
  canCloseOut = false,
  actions = QUICK_ACTION_ORDER,
  showSwitcher = true,
  showValues = true,
  compact = false,
  plainLabels = false,
  redirectTo,
  installScheduler = null,
  openOnLoad = null,
}: {
  customerId: string;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  stages: { id: string; name: string; outcome?: WorkflowStageOutcome | null }[];
  currentStageId: string | null;
  currentStageName: string | null;
  currentOwnerId: string | null;
  currentOwnerName: string | null;
  ownerDutyLabel: string | null;
  reassignOptions: { id: string; name: string; title: string | null }[];
  repOptions: { id: string; name: string }[];
  installOptions: { id: string; name: string }[];
  estimate: { startsAt: string; rep: string | null } | null;
  job: Job | null;
  arrivalWindows: ArrivalWindow[];
  /** The client's assigned salesperson — pre-selects the estimate rep. */
  assignedRepId?: string | null;
  /** Which job the close-out action opens, and whether it's already done.
   *  Null when there's nothing to close out (no job, or only cancelled ones). */
  closeout?: CloseoutTarget | null;
  /** Whether this viewer may close a job out. The close-out page itself
   *  requires admin/office/sales_manager, so showing the button to a crew
   *  member would only hand them a permission error. */
  canCloseOut?: boolean;
  /** Which actions to show, in order (personal preference). */
  actions?: QuickAction[];
  /** Show the "jump to another customer" search (off inside a list row). */
  showSwitcher?: boolean;
  /** Show the current value beside each action (e.g. "Stage · Sold"). Off on the
   *  customer file, where each value has its own home elsewhere on the page. */
  showValues?: boolean;
  /** Compact mode for embedding in a list row (no card chrome / label). */
  compact?: boolean;
  /** Customer-file wording: say what the button does, and show the current
   *  visit or owner beside it so a phone call does not start with a hunt. */
  plainLabels?: boolean;
  /** Where to navigate after an action (list rows pass their URL to stay put). */
  redirectTo?: string;
  /** The smart install scheduler (suggested crews + estimate), rendered server-
   *  side and shown inside the Install dialog. Null when there's no job yet. */
  installScheduler?: React.ReactNode;
  /** Open one of these dialogs as soon as the page loads. The checklist links
   *  here with "?schedule=estimate" so its step opens the scheduler itself. */
  openOnLoad?: View | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("stage");
  const [toStage, setToStage] = useState(currentStageId ?? stages[0]?.id ?? "");
  const [toUser, setToUser] = useState(currentOwnerId ?? "");
  const [reason, setReason] = useState("");

  // Reassign owner runs through useActionState so a FAILED save shows a real
  // error instead of a fake "success" toast.
  const [reassignState, reassignAction, reassignPending] = useActionState(
    reassignCustomer,
    { error: null } as ReassignState,
  );
  useEffect(() => {
    if (reassignState.ok) {
      toast.success("Owner updated");
      setOpen(false);
      if (reassignState.redirectTo) router.push(reassignState.redirectTo);
      else router.refresh();
    }
  }, [reassignState, router]);

  const launch = (v: View) => {
    setView(v);
    if (v === "stage") setToStage(currentStageId ?? stages[0]?.id ?? "");
    if (v === "assignee") setToUser(currentOwnerId ?? "");
    setReason("");
    setOpen(true);
  };

  /**
   * Deep-link straight into a dialog. Install scheduling still opens here.
   * The estimate visit opens in ScheduleVisitDialog, outside this panel, so a
   * closed "Handle this customer" section cannot hide it.
   *
   * The query stays until the dialog is closed. Stripping it on open reloaded
   * the page and shut the dialog before it could be used.
   */
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!openOnLoad || deepLinked.current) return;
    deepLinked.current = true;
    setView(openOnLoad);
    setReason("");
    setOpen(true);
  }, [openOnLoad]);

  const closeDialog = (next: boolean) => {
    setOpen(next);
    if (next || !openOnLoad) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("schedule")) return;
    url.searchParams.delete("schedule");
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  };

  const targetStage = stages.find((s) => s.id === toStage);
  const isLost = stageIsLost(targetStage);

  const installWindow = windowLabel(job?.window ?? null);

  // Hidden when the viewer has turned every quick action off — unless a deep
  // link is asking for a dialog, which would otherwise open onto nothing.
  if (compact && actions.length === 0 && !openOnLoad) return null;

  const touch = plainLabels ? "min-h-11" : undefined;
  const actionButton = (a: QuickAction) => {
    if (a === "stage")
      return (
        <Button
          key="stage"
          variant="outline"
          size="sm"
          className={touch}
          onClick={() => launch("stage")}
        >
          <ArrowLeftRight className="size-3.5" /> {plainLabels ? "Change stage" : "Stage"}
          {plainLabels && currentStageName ? (
            <span className="max-w-[9rem] truncate font-normal text-muted-foreground">
              · {currentStageName}
            </span>
          ) : showValues && currentStageName ? (
            <span className="ml-1 max-w-[8rem] truncate text-muted-foreground">
              · {currentStageName}
            </span>
          ) : null}
        </Button>
      );
    if (a === "assignee")
      return (
        <Button
          key="assignee"
          variant="outline"
          size="sm"
          className={touch}
          onClick={() => launch("assignee")}
        >
          <UserCog className="size-3.5" /> {plainLabels ? "Change owner" : "Assignee"}
          {plainLabels ? (
            <span className="max-w-[9rem] truncate font-normal text-muted-foreground">
              · {currentOwnerName ?? "Unassigned"}
            </span>
          ) : showValues ? (
            <span className="ml-1 max-w-[8rem] truncate text-muted-foreground">
              · {currentOwnerName ?? "Unassigned"}
            </span>
          ) : null}
        </Button>
      );
    if (a === "estimate")
      return (
        <Button
          key="estimate"
          variant="outline"
          size="sm"
          className={touch}
          onClick={() => launch("estimate")}
        >
          <CalendarClock className="size-3.5" /> {plainLabels ? "Schedule estimate" : "Estimate"}
          {plainLabels && estimate ? (
            <span className="font-normal text-muted-foreground">
              · {formatDate(estimate.startsAt)}
            </span>
          ) : showValues ? (
            <span className="ml-1 text-muted-foreground">
              · {estimate ? formatDate(estimate.startsAt) : "Set"}
            </span>
          ) : null}
        </Button>
      );
    if (a === "install")
      return (
        <Button
          key="install"
          variant="outline"
          size="sm"
          className={touch}
          onClick={() => launch("install")}
        >
          <Hammer className="size-3.5" /> {plainLabels ? "Schedule install" : "Install"}
          {plainLabels && job?.date ? (
            <span className="font-normal text-muted-foreground">
              · {formatDate(job.date)}
            </span>
          ) : showValues ? (
            <span className="ml-1 text-muted-foreground">
              · {job?.date ? formatDate(job.date) : "Set"}
            </span>
          ) : null}
        </Button>
      );
    // Close-out is a full screen (three cost boxes plus a row per problem), so
    // it navigates instead of opening a dialog — there's no honest way to fit
    // it inside a list row. Hidden entirely when there's nothing to close out,
    // rather than shown as a dead button.
    if (a === "closeout") {
      if (!canCloseOut || !closeout) return null;
      return (
        <Button
          key="closeout"
          variant="outline"
          size="sm"
          className={touch}
          render={
            <Link
              href={`/jobs/${closeout.jobId}/closeout${
                redirectTo ? `?back=${encodeURIComponent(redirectTo)}` : ""
              }`}
            />
          }
        >
          <Scale className="size-3.5" /> Close out
          {showValues ? (
            <span className="ml-1 text-muted-foreground">
              · {closeout.closedOut ? "Done" : closeout.ready ? "Ready" : "Early"}
            </span>
          ) : null}
        </Button>
      );
    }
    return null;
  };

  return (
    <div className={cn(!compact && "mb-6 rounded-lg border bg-card p-3")}>
      <div className="flex flex-wrap items-center gap-2">
        {!compact ? (
          <span className="mr-1 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Zap className="size-4 text-primary" /> Quick actions
          </span>
        ) : null}

        {actions.map((a) => actionButton(a))}

        {showSwitcher && !compact ? (
          <div className="ml-auto">
            <CustomerSwitcher currentId={customerId} />
          </div>
        ) : null}
      </div>

      <Dialog open={open} onOpenChange={closeDialog}>
        <DialogContent
          className={cn(
            "sm:max-w-lg",
            view === "install" && installScheduler && "sm:max-w-2xl",
          )}
        >
          {view === "stage" ? (
            <>
              <DialogHeader>
                <DialogTitle>Change stage</DialogTitle>
                <DialogDescription>
                  Move this customer to another workflow stage. The owner stays
                  the same — use Assignee to hand it off.
                </DialogDescription>
              </DialogHeader>
              <form action={advanceWorkflow} className="space-y-3">
                <input type="hidden" name="id" value={customerId} />
                <input type="hidden" name="to_stage" value={toStage} />
                <input type="hidden" name="to_user" value={currentOwnerId ?? ""} />
                <input type="hidden" name="note" value={isLost ? reason : ""} />
                {redirectTo ? (
                  <input type="hidden" name="redirect_to" value={redirectTo} />
                ) : null}
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Stage
                  </label>
                  <SearchPicker
                    className="w-full"
                    value={toStage}
                    onChange={setToStage}
                    options={stages.map((s) => ({ value: s.id, label: s.name }))}
                  />
                </div>
                {isLost ? (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-destructive">
                      Why was this lost? (shows in the Win/Loss report)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {LOST_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setReason(r)}
                          className={cn(
                            "rounded-md border px-2.5 py-1 text-xs",
                            reason === r
                              ? "border-primary bg-primary/5"
                              : "hover:bg-muted",
                          )}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <Input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Reason (or pick one above)"
                      className="h-8"
                    />
                  </div>
                ) : null}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => closeDialog(false)}
                  >
                    Cancel
                  </Button>
                  <SubmitButton size="sm" pendingText="Moving…" confirm="Stage updated">
                    Save
                  </SubmitButton>
                </div>
              </form>
            </>
          ) : view === "assignee" ? (
            <>
              <DialogHeader>
                <DialogTitle>Reassign owner</DialogTitle>
                <DialogDescription>
                  {ownerDutyLabel
                    ? `Only ${ownerDutyLabel.toLowerCase()}s are shown for this stage.`
                    : "Hand this customer to another team member."}
                </DialogDescription>
              </DialogHeader>
              <form action={reassignAction} className="space-y-3">
                <input type="hidden" name="id" value={customerId} />
                <input type="hidden" name="to_user" value={toUser} />
                {redirectTo ? (
                  <input type="hidden" name="redirect_to" value={redirectTo} />
                ) : null}
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Assign to
                  </label>
                  <SearchPicker
                    className="w-full"
                    value={toUser}
                    onChange={setToUser}
                    placeholder="— Unassigned —"
                    allowClear
                    options={reassignOptions.map((m) => ({
                      value: m.id,
                      label: m.name,
                      hint: m.title ?? undefined,
                    }))}
                  />
                  {reassignOptions.length === 0 ? (
                    <p className="mt-1 text-xs text-amber-600">
                      No matching team members — add them in Settings → Team.
                    </p>
                  ) : null}
                </div>
                {reassignState.error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {reassignState.error}
                  </p>
                ) : null}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => closeDialog(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={reassignPending}>
                    {reassignPending ? "Saving…" : "Save"}
                  </Button>
                </div>
              </form>
            </>
          ) : view === "estimate" ? (
            <>
              <DialogHeader>
                <DialogTitle>Estimate appointment</DialogTitle>
                <DialogDescription>
                  {estimate
                    ? `Booked ${formatWallDateTime(estimate.startsAt)}${
                        estimate.rep ? ` with ${estimate.rep}` : ""
                      }. Pick a new time to reschedule.`
                    : "Find a smart time or book manually. Only salespeople are offered."}
                </DialogDescription>
              </DialogHeader>
              <EstimateScheduler
                customerId={customerId}
                customerName={customerName}
                customerEmail={customerEmail}
                customerPhone={customerPhone}
                reps={repOptions}
                defaultRep={assignedRepId}
                redirectTo={redirectTo}
              />
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Schedule the install</DialogTitle>
                <DialogDescription>
                  {installScheduler
                    ? "Book a suggested crew & date, or set it manually below."
                    : job
                      ? "Set or change the install date and crew. Only installers are offered."
                      : "No job yet."}
                </DialogDescription>
              </DialogHeader>
              {installScheduler ? (
                installScheduler
              ) : job ? (
                <form action={bookInstall} className="space-y-3">
                  <input type="hidden" name="job_id" value={job.id} />
                  {redirectTo ? (
                    <input type="hidden" name="redirect_to" value={redirectTo} />
                  ) : null}
                  {job.date ? (
                    <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      Currently{" "}
                      <span className="font-medium text-foreground">
                        {formatDate(job.date)}
                        {job.endDate && job.endDate !== job.date
                          ? ` – ${formatDate(job.endDate)}`
                          : ""}
                      </span>
                      {installWindow ? ` · ${installWindow}` : ""}
                      {job.installerName ? ` · ${job.installerName}` : ""}
                    </p>
                  ) : null}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        Start date
                      </label>
                      <DateField
                        name="start"
                        required
                        defaultValue={job.date ?? ""}
                        className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        End date{" "}
                        <span className="text-muted-foreground/70">(optional)</span>
                      </label>
                      <DateField
                        name="end"
                        defaultValue={job.endDate ?? ""}
                        className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">
                      Installer
                    </label>
                    <SearchPicker
                      name="installer_id"
                      className="w-full"
                      defaultValue={job.installerId ?? ""}
                      placeholder="— Choose installer —"
                      allowClear
                      options={installOptions.map((m) => ({
                        value: m.id,
                        label: m.name,
                      }))}
                    />
                    {installOptions.length === 0 ? (
                      <p className="mt-1 text-xs text-amber-600">
                        No installers yet — add crew in Settings → Team.
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">
                      Arrival window
                    </label>
                    <select
                      name="arrival_window"
                      defaultValue={job.window ?? ""}
                      className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                    >
                      <option value="">No window</option>
                      {arrivalWindows.map((w) => (
                        <option
                          key={`${w.start}-${w.end}`}
                          value={`${w.start}-${w.end}`}
                        >
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => closeDialog(false)}
                    >
                      Cancel
                    </Button>
                    <SubmitButton
                      size="sm"
                      pendingText="Saving…"
                      confirm="Install date set"
                    >
                      Save install date
                    </SubmitButton>
                  </div>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">
                  There&apos;s no job to schedule yet. Create the job first (from
                  the approved estimate in the{" "}
                  <Link
                    href="#jobs"
                    className="text-primary hover:underline"
                    onClick={() => closeDialog(false)}
                  >
                    Jobs
                  </Link>{" "}
                  panel), then set the install date here.
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
