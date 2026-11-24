// The Web Bot on each man's Two Hats home page. Same data and tools as the phone line, written
// for reading. Only the dashboard worker holds the token, and it sends the man's own caller ID
// from his signed-in session, never from the browser.
import type { Env } from "../env.ts";
import { normalizePhone } from "../directory.ts";
import { sanitizePlan } from "../mail.ts";
import { createPastoralData } from "./data.ts";
import { logEvent } from "./log.ts";
import { agentSystemPrompt } from "./prompt.ts";
import { anthropic, textOf } from "./sms.ts";
import { AGENT_TOOL_SCHEMAS, runTool } from "./tools.ts";
import type { CallerRecord, PastoralData } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 32 * 1024;
const MAX_TURNS = 12;
const MAX_CHARS = 1_500;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!;
  return diff === 0;
}

/** The last few turns, alternating and starting with the man, each clipped. */
export function cleanTurns(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const item of raw.slice(-MAX_TURNS)) {
    if (!item || typeof item !== "object") continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim()) continue;
    const text = content.trim().slice(0, MAX_CHARS);
    if (turns.length && turns[turns.length - 1]!.role === role) turns[turns.length - 1] = { role, content: text };
    else turns.push({ role, content: text });
  }
  while (turns.length && turns[0]!.role !== "user") turns.shift();
  return turns.length && turns[turns.length - 1]!.role === "user" ? turns : [];
}

export const WEB_LINE =
  "This conversation is the Two Hats web chat on the signed-in man's own home page. He is on the church's team, so he has elder clearance. Answer in plain text: a few short sentences, or a short plain list when that is clearer. No markdown headings, no bold. For a long study, meeting prep, or anything better on paper, offer to call email_report so it lands in his inbox. Never say you pray or will pray, and never add a blessing.";

export async function answerWeb(env: Env, caller: CallerRecord, turns: ChatTurn[], data: PastoralData, fetchImpl: typeof fetch): Promise<string> {
  const system = `${agentSystemPrompt(caller, true, "sms")}\n\n${WEB_LINE}`;
  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = turns.map((t) => ({ role: t.role, content: t.content }));
  for (let round = 0; round < 4; round += 1) {
    const result = await anthropic(env, { max_tokens: 900, system, tools: AGENT_TOOL_SCHEMAS, messages }, fetchImpl);
    const uses = (result.content ?? []).filter((part) => part.type === "tool_use");
    if (!uses.length || result.stop_reason !== "tool_use") return sanitizePlan(textOf(result.content) || "I couldn't find an answer to that.");
    messages.push({ role: "assistant", content: result.content });
    const results = [];
    for (const use of uses) {
      const output = await runTool(String(use.name), (use.input as Record<string, unknown>) ?? {}, { env, caller, pinOk: true, data, fetchImpl, channel: "sms" });
      results.push({ type: "tool_result", tool_use_id: use.id, content: output });
    }
    messages.push({ role: "user", content: results });
  }
  return "I couldn't finish that one. Try asking it a shorter way.";
}

export interface WebChatDeps {
  data?: PastoralData;
  fetchImpl?: typeof fetch;
  answer?: typeof answerWeb;
}

export async function handleWebChat(request: Request, env: Env, deps: WebChatDeps = {}): Promise<Response> {
  const token = env.ANNOUNCE_TOKEN?.trim();
  if (!token) return json({ error: "not_configured" }, 503);
  const auth = request.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!given || !(await sameSecret(given, token))) {
    logEvent("webchat_rejected");
    return json({ error: "forbidden" }, 403);
  }
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return json({ error: "too_large" }, 413);
  let input: { church_id?: unknown; phone?: unknown; messages?: unknown };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const churchId = typeof input.church_id === "string" ? input.church_id : "";
  const phone = typeof input.phone === "string" ? normalizePhone(input.phone) : null;
  if (!UUID.test(churchId) || !phone) return json({ error: "bad_caller" }, 400);
  const turns = cleanTurns(input.messages);
  if (!turns.length) return json({ error: "no_question" }, 400);
  const fetchImpl = deps.fetchImpl ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  const data = deps.data ?? createPastoralData(env, fetchImpl);
  const caller = await data.findCaller(phone).catch(() => null);
  // The man must still be on this church's line.
  if (!caller?.known || caller.churchId !== churchId) return json({ error: "not_on_line" }, 403);
  try {
    const reply = await (deps.answer ?? answerWeb)(env, caller, turns, data, fetchImpl);
    logEvent("webchat_answered", { turns: turns.length });
    return json({ reply });
  } catch (error) {
    logEvent("webchat_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
    return json({ error: "failed" }, 502);
  }
}
