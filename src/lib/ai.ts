// Small server-side helper for one-shot text generation via the Anthropic API.
// Reuses ANTHROPIC_API_KEY. Returns a clear error instead of throwing.

interface AiBlock {
  type: string;
  text?: string;
}

export async function aiText(opts: {
  prompt: string;
  system?: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<{ text: string; error: string | null }> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { text: "", error: "AI isn't set up (ANTHROPIC_API_KEY)." };

  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
        max_tokens: opts.maxTokens ?? 700,
        ...(opts.temperature != null ? { temperature: opts.temperature } : {}),
        ...(opts.system ? { system: opts.system } : {}),
        messages: [{ role: "user", content: opts.prompt }],
      }),
    });
  } catch {
    return { text: "", error: "Couldn't reach the AI service." };
  }

  if (!res.ok) {
    let reason = `AI error (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) reason = `AI error: ${body.error.message}`;
    } catch {
      /* ignore */
    }
    return { text: "", error: reason };
  }

  try {
    const json = (await res.json()) as { content?: AiBlock[] };
    const text =
      json.content?.find((b) => b.type === "text")?.text?.trim() ?? "";
    return { text, error: text ? null : "AI returned nothing." };
  } catch {
    return { text: "", error: "Couldn't read the AI response." };
  }
}

export type AiToolSpec = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
};

type ToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  input?: Record<string, unknown>;
};

type AssistantContent = Array<
  | { type: "text"; text?: string }
  | ToolUseBlock
>;

/**
 * Multi-round Anthropic tool loop. Lookups run immediately; the model can
 * search the live CRM before it answers. Failures return a clear error instead
 * of throwing.
 */
export async function aiToolLoop(opts: {
  system: string;
  tools: AiToolSpec[];
  user: string;
  history?: { role: "user" | "assistant"; content: string }[];
  runTool: (name: string, input: Record<string, unknown>) => Promise<string>;
  maxRounds?: number;
  maxTokens?: number;
  temperature?: number;
}): Promise<{ text: string; error: string | null }> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { text: "", error: "AI isn't set up (ANTHROPIC_API_KEY)." };

  const messages: { role: "user" | "assistant"; content: unknown }[] = [];
  for (const turn of (opts.history ?? []).slice(-8)) {
    const text = turn.content.trim();
    if (!text) continue;
    messages.push({ role: turn.role, content: text });
  }
  messages.push({ role: "user", content: opts.user });

  const maxRounds = opts.maxRounds ?? 6;
  let lastText = "";
  let rateLimitRetries = 0;

  for (let round = 0; round < maxRounds; round++) {
    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
          max_tokens: opts.maxTokens ?? 1400,
          ...(opts.temperature != null ? { temperature: opts.temperature } : {}),
          system: opts.system,
          tools: opts.tools,
          messages,
        }),
      });
    } catch {
      return { text: "", error: "Couldn't reach the AI service." };
    }

    if (!res.ok) {
      if ((res.status === 429 || res.status === 529) && rateLimitRetries < 2) {
        rateLimitRetries += 1;
        await new Promise((r) => setTimeout(r, 800 * rateLimitRetries));
        round -= 1;
        continue;
      }
      let reason = `AI error (${res.status}).`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body.error?.message) reason = `AI error: ${body.error.message}`;
      } catch {
        /* ignore */
      }
      return { text: "", error: reason };
    }

    let json: { content?: AssistantContent; stop_reason?: string };
    try {
      json = (await res.json()) as { content?: AssistantContent; stop_reason?: string };
    } catch {
      return { text: "", error: "Couldn't read the AI response." };
    }

    const content = json.content ?? [];
    lastText = content
      .filter((b): b is { type: "text"; text?: string } => b.type === "text")
      .map((b) => (b.text ?? "").trim())
      .filter(Boolean)
      .join("\n\n");

    const uses = content.filter((b): b is ToolUseBlock => b.type === "tool_use");
    if (!uses.length) {
      return { text: lastText, error: lastText ? null : "AI returned nothing." };
    }

    messages.push({ role: "assistant", content });
    const results = [];
    for (const use of uses) {
      let out = "";
      try {
        out = await opts.runTool(use.name, use.input ?? {});
      } catch {
        out = "That lookup failed. Try a different search.";
      }
      results.push({
        type: "tool_result",
        tool_use_id: use.id,
        content: out.slice(0, 8000),
      });
    }
    messages.push({ role: "user", content: results });
  }

  return { text: lastText, error: lastText ? null : "AI ran out of steps. Ask again more specifically." };
}
