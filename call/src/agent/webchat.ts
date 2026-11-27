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
import { AGENT_TOOL_SCHEMAS, DEMO_WEB_TOOL_SCHEMAS, runTool } from "./tools.ts";
import { HANDBOOK_TOOL, handbookAllowed, handbookTool } from "./handbook.ts";
import { DEMO_CHURCH_NAME, demoLineChurchId } from "./demo.ts";
import type { CallerRecord, PastoralData } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Loosened Nov 27 (Chris): long Bible studies and church-admin conversations. Daily cost guards
// live on the dashboard worker (per man per hour and per day).
const MAX_BODY = 512 * 1024;
export const MAX_TURNS = 40;
export const MAX_CHARS = 8_000;
export const WEB_MAX_TOKENS = 4_000;
const WEB_ROUNDS = 6;
const WEB_MODEL_TIMEOUT_MS = 120_000;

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

export const WEB_LINE = [
  "This conversation is the Two Hats web chat on the signed-in man's own home page. He is on the church's team, so he has elder clearance.",
  "This is a reading chat, not a phone call. Any earlier rule to keep answers to one or two short sentences, or to keep a Scripture quote to one sentence, does not apply here.",
  "Match the length to the question: a quick fact gets a sentence or two; a Bible study, a doctrine question, a passage walk-through, or church-admin planning can run several paragraphs with plain numbered or dashed lists. Quote Scripture in the ESV, and give the reference only when you are not sure of the ESV wording.",
  "Write plain text. No markdown headings, no bold, no tables. Do not use an em dash.",
  "Keep the thread of the conversation: he may build on earlier questions over many turns.",
  "For anything he wants to keep on paper, offer to call email_report so it lands in his inbox.",
  "Never say you pray or will pray, and never add a blessing.",
].join(" ");

export const HANDBOOK_LINE =
  "leader_handbook holds Providence's internal PCC Leader Handbook: how each ministry runs, who leads it, its forms, schedules, and open questions. Call it for church admin and ministry-process questions. It is internal to the leaders; do not quote it to anyone outside the team.";

export const DEMO_WEB_LINE = [
  "This conversation is the Two Hats web chat in the open demo for Demo Community Church, a made-up sample church. Every name and detail about the church is pretend.",
  "The visitor is not registered and has no email on file. Never use an address from the church directory, and never invent one.",
  "This is a reading chat, not a phone call. Any earlier rule to keep answers to one or two short sentences, or to keep a Scripture quote to one sentence, does not apply here.",
  "Match the length to the question: a quick fact gets a sentence or two; a Bible study, a doctrine question, a passage walk-through, or church-admin planning can run several paragraphs with plain numbered or dashed lists. Quote Scripture in the ESV, and give the reference only when you are not sure of the ESV wording.",
  "Write plain text. No markdown headings, no bold, no tables. Do not use an em dash.",
  "Keep the thread of the conversation: he may build on earlier questions over many turns.",
  "For anything he wants to keep on paper, offer to email a report. First ask for his email address, read it back, and wait for him to confirm the spelling. Only then call email_report with that address in the email field. The report is labeled as a Two Hats demo with fictional Demo Community Church data.",
  "Never say you pray or will pray, and never add a blessing.",
].join(" ");

export interface WebAnswerOpts {
  /** Hashed visitor id for open-demo email caps. Never an email address. */
  visitor?: string;
  webDemo?: boolean;
}

export async function answerWeb(env: Env, caller: CallerRecord, turns: ChatTurn[], data: PastoralData, fetchImpl: typeof fetch, opts: WebAnswerOpts = {}): Promise<string> {
  const handbook = handbookAllowed(env, caller);
  const webDemo = Boolean(opts.webDemo || caller.demo);
  const system = webDemo
    ? `${agentSystemPrompt(caller, true, "sms")}\n\n${DEMO_WEB_LINE}`
    : `${agentSystemPrompt(caller, true, "sms")}\n\n${WEB_LINE}${handbook ? `\n\n${HANDBOOK_LINE}` : ""}`;
  const tools = webDemo ? DEMO_WEB_TOOL_SCHEMAS : handbook ? [...AGENT_TOOL_SCHEMAS, HANDBOOK_TOOL] : AGENT_TOOL_SCHEMAS;
  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = turns.map((t) => ({ role: t.role, content: t.content }));
  for (let round = 0; round < WEB_ROUNDS; round += 1) {
    const result = await anthropic(env, { max_tokens: WEB_MAX_TOKENS, system, tools, messages }, fetchImpl, WEB_MODEL_TIMEOUT_MS);
    const uses = (result.content ?? []).filter((part) => part.type === "tool_use");
    if (!uses.length || result.stop_reason !== "tool_use") return sanitizePlan(textOf(result.content) || "I couldn't find an answer to that.");
    messages.push({ role: "assistant", content: result.content });
    const results = [];
    for (const use of uses) {
      const input = (use.input as Record<string, unknown>) ?? {};
      const output =
        use.name === HANDBOOK_TOOL.name
          ? (logEvent("agent_tool", { tool: HANDBOOK_TOOL.name }), await handbookTool(env, caller, String(input.query ?? "")).catch(() => "The leader handbook is not available right now. Say so, and do not invent the answer."))
          : await runTool(String(use.name), input, { env, caller, pinOk: true, data, fetchImpl, channel: "sms", webDemo, demoVisitor: opts.visitor });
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
  let input: { church_id?: unknown; phone?: unknown; messages?: unknown; open_demo?: unknown; visitor?: unknown };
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
  const found = await data.findCaller(phone).catch(() => null);
  // The man must still be on this church's line.
  if (!found?.known || found.churchId !== churchId) return json({ error: "not_on_line" }, 403);
  const visitor = typeof input.visitor === "string" && /^[a-f0-9]{16}$/.test(input.visitor) ? input.visitor : undefined;
  // Only the open demo church is marked as a demo session. A flag on a real church is ignored.
  const webDemo = input.open_demo === true && found.churchId === demoLineChurchId(env);
  const caller: CallerRecord = webDemo ? { ...found, demo: true, email: null, churchName: DEMO_CHURCH_NAME } : found;
  try {
    const reply = await (deps.answer ?? answerWeb)(env, caller, turns, data, fetchImpl, webDemo ? { webDemo: true, visitor } : {});
    logEvent("webchat_answered", { turns: turns.length, demo: webDemo });
    return json({ reply });
  } catch (error) {
    logEvent("webchat_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
    return json({ error: "failed" }, 502);
  }
}
