"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Send, Mic, Check, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  askAssistant,
  runAssistantAction,
} from "@/app/(app)/assistant/actions";
import type { AssistantAction, AssistantChatTurn } from "@/lib/assistant-runtime";

const OFFICE_SUGGESTIONS = [
  "Who owes us money right now?",
  "Today's follow-ups and appointments",
  "Overdue invoices",
  "Add a lead: Jane Smith, 216-555-0100, Cleveland",
  "Find the Burson estimate",
  "Open Business Pulse",
];

const FIELD_SUGGESTIONS = [
  "What's on my next job? Read me the work order",
  "Text my next customer I'm on my way",
  "Mark my next job complete",
  "Reschedule my next job to Friday",
];

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
};

type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; action: AssistantAction | null }
  | { kind: "done"; message: string; url?: string }
  | { kind: "error"; text: string };

export function FloorKingAiChat({
  field = false,
  compact = false,
}: {
  field?: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<ChatItem[]>([]);
  const [pending, start] = useTransition();
  const [running, runStart] = useTransition();
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const suggestions = (field ? FIELD_SUGGESTIONS : OFFICE_SUGGESTIONS).slice(
    0,
    compact ? 4 : 6,
  );

  const historyForAsk = (): AssistantChatTurn[] => {
    const turns: AssistantChatTurn[] = [];
    for (const i of items) {
      if (i.kind === "user") turns.push({ role: "user", content: i.text });
      else if (i.kind === "assistant") turns.push({ role: "assistant", content: i.text });
    }
    return turns;
  };

  const ask = (text?: string) => {
    const question = (text ?? q).trim();
    if (!question || pending) return;
    const prior = historyForAsk();
    setQ("");
    setItems((prev) => [...prev, { kind: "user", text: question }]);
    start(async () => {
      const res = await askAssistant(question, prior);
      setItems((prev) => {
        if (res.error) return [...prev, { kind: "error", text: res.error! }];
        return [
          ...prev,
          { kind: "assistant", text: res.reply, action: res.action },
        ];
      });
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end" }));
    });
  };

  const confirmAction = (action: AssistantAction, index: number) => {
    if (running) return;
    runStart(async () => {
      const res = await runAssistantAction(action);
      if (!res.ok) {
        setItems((prev) => [...prev, { kind: "error", text: res.message }]);
        return;
      }
      if (action.type === "navigate" && res.url) {
        router.push(res.url);
        return;
      }
      setItems((prev) => {
        const next = [...prev];
        const cur = next[index];
        if (cur?.kind === "assistant") next[index] = { ...cur, action: null };
        next.push({ kind: "done", message: res.message, url: res.url });
        return next;
      });
      router.refresh();
    });
  };

  const toggleMic = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = e.results?.[0]?.[0]?.transcript ?? "";
      if (said) setQ((prev) => (prev ? `${prev} ${said}` : said));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {items.length === 0 && !pending ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Tell me what you need — look someone up, run a report, add a lead,
              draft an estimate, or open the right page. Changes wait for you to
              confirm.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => ask(s)}
                  className="rounded-full border px-3 py-1.5 text-xs hover:bg-muted"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {items.map((item, i) => (
          <div key={i} className="mb-3">
            {item.kind === "user" ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-sm">{item.text}</p>
            ) : null}
            {item.kind === "assistant" ? (
              <>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {item.text}
                </div>
                {item.action ? (
                  <div className="mt-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                    <div className="mb-2 text-sm font-medium">{item.action.label}</div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => confirmAction(item.action!, i)}
                        disabled={running}
                      >
                        <Check className="size-4" /> {running ? "Working…" : "Do it"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setItems((prev) => {
                            const next = [...prev];
                            const cur = next[i];
                            if (cur?.kind === "assistant") next[i] = { ...cur, action: null };
                            return next;
                          })
                        }
                        disabled={running}
                      >
                        Not now
                      </Button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
            {item.kind === "error" ? (
              <p className="text-sm text-destructive">{item.text}</p>
            ) : null}
            {item.kind === "done" ? (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
                <div className="flex items-center gap-2 font-medium text-emerald-700">
                  <Check className="size-4" /> {item.message}
                </div>
                {item.url ? (
                  <button
                    type="button"
                    onClick={() => router.push(item.url!)}
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    View <ArrowRight className="size-3" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}

        {pending ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Sparkles className="size-4 animate-pulse text-primary" /> Looking it up…
          </p>
        ) : null}
        <div ref={endRef} />
      </div>

      <div className="flex items-end gap-2 border-t p-3">
        <textarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask();
            }
          }}
          rows={1}
          placeholder="Ask or tell me to do something…"
          className="max-h-32 min-h-[2.5rem] flex-1 resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={toggleMic}
          aria-label="Dictate"
          className={cn(listening && "border-primary text-primary")}
        >
          <Mic className="size-5" />
        </Button>
        <Button type="button" size="icon" onClick={() => ask()} disabled={pending} aria-label="Send">
          <Send className="size-5" />
        </Button>
      </div>
    </div>
  );
}
