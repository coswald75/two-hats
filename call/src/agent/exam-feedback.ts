// Written exam practice on a man's Study page: he types his answer, presses Get feedback, and
// Sonnet checks it against the week's five points and suggests one ESV verse. Only the dashboard
// worker holds the token, and it sends just the week, the question, and his answer. Nothing is
// stored here, and the answer is never logged.
import type { Env } from "../env.ts";
import { fetchPassage } from "../esv.ts";
import { sanitizePlan } from "../mail.ts";
import { EXAM_QUESTIONS } from "./exam-questions.ts";
import { logEvent } from "./log.ts";
import { anthropic, textOf } from "./sms.ts";
import { NO_PRAYER_RULE } from "./speak.ts";

const MAX_BODY = 32 * 1024;
const ANSWER_MAX = 6_000;
const PROMPT_MAX = 400;
const TIMEOUT_MS = 90_000;

export interface FeedbackPoint {
  point: string;
  hit: boolean;
  note: string;
}

export interface ExamFeedback {
  summary: string;
  points: FeedbackPoint[];
  verse: { reference: string; text: string | null } | null;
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

/** The lesson's five-move outline for that exact week, when the theology lesson has one. */
export function outlineFor(week: number): string | null {
  return EXAM_QUESTIONS.find((q) => q.week === week)?.outline ?? null;
}

export const FEEDBACK_SYSTEM = [
  "You coach a Bye-vocational man preparing for a Reformed, confessional ordination exam. He wrote a short practice answer. Give warm, specific, honest feedback.",
  "Judge his answer against exactly five points a strong answer covers. When a five-move outline is given, those five moves are the points, in order. Otherwise name the five points yourself.",
  "Reply with JSON only, no code fence, in this shape:",
  '{"summary": "2 to 4 plain sentences: what he did well, then the one thing that would most strengthen it", "points": [{"point": "3 to 7 word name of the point", "hit": true, "note": "one short sentence"}], "verse": "one Scripture reference he could add, like 2 Timothy 3:16-17"}',
  "points has exactly five items. hit is true only when his answer clearly makes that point.",
  "Quote no Scripture text yourself; give the reference only. Use references that exist in the ESV.",
  "Plain words, no markdown, no em dash. Never write the words \"Sovereign Grace\".",
  NO_PRAYER_RULE,
].join("\n");

/** Pulls the JSON object out of the model text, tolerating a stray fence or lead-in. */
export function parseFeedback(text: string): { summary: string; points: FeedbackPoint[]; verse: string } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const r = raw as { summary?: unknown; points?: unknown; verse?: unknown };
  if (typeof r.summary !== "string" || !Array.isArray(r.points)) return null;
  const points = r.points
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({ point: sanitizePlan(String(p.point ?? "").trim()).slice(0, 80), hit: p.hit === true, note: sanitizePlan(String(p.note ?? "").trim()).slice(0, 300) }))
    .filter((p) => p.point)
    .slice(0, 5);
  if (!points.length) return null;
  return { summary: sanitizePlan(r.summary.trim()).slice(0, 1200), points, verse: typeof r.verse === "string" ? r.verse.trim().slice(0, 60) : "" };
}

export interface ExamFeedbackDeps {
  fetchImpl?: typeof fetch;
}

export async function writeFeedback(env: Env, input: { week: number; question: string; answer: string }, fetchImpl: typeof fetch): Promise<ExamFeedback | null> {
  const outline = outlineFor(input.week);
  const ask = [
    `Week ${input.week} practice question: ${input.question}`,
    outline ? `The lesson's five-move outline:\n${outline}` : "No outline is on file for this week. Name the five points yourself.",
    `His answer:\n${input.answer}`,
  ].join("\n\n");
  const result = await anthropic(env, { max_tokens: 1_500, system: FEEDBACK_SYSTEM, messages: [{ role: "user", content: ask }] }, fetchImpl, TIMEOUT_MS);
  const parsed = parseFeedback(textOf(result.content));
  if (!parsed) return null;
  let verse: ExamFeedback["verse"] = null;
  if (parsed.verse && /\d/.test(parsed.verse)) {
    const key = env.ESV_API_KEY?.trim();
    const passage = key ? await fetchPassage(parsed.verse, key, fetchImpl).catch(() => null) : null;
    verse = { reference: passage?.canonical || parsed.verse, text: passage?.text?.trim() || null };
  }
  return { summary: parsed.summary, points: parsed.points, verse };
}

export async function handleExamFeedback(request: Request, env: Env, deps: ExamFeedbackDeps = {}): Promise<Response> {
  const token = env.ANNOUNCE_TOKEN?.trim();
  if (!token) return json({ error: "not_configured" }, 503);
  const auth = request.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!given || !(await sameSecret(given, token))) {
    logEvent("exam_feedback_rejected");
    return json({ error: "forbidden" }, 403);
  }
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return json({ error: "too_large" }, 413);
  let input: { week?: unknown; question?: unknown; answer?: unknown };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const week = Number(input.week);
  const question = typeof input.question === "string" ? input.question.trim().slice(0, PROMPT_MAX) : "";
  const answer = typeof input.answer === "string" ? input.answer.trim() : "";
  if (!Number.isInteger(week) || week < 1 || week > 104 || !question) return json({ error: "bad_week" }, 400);
  if (!answer || answer.length > ANSWER_MAX) return json({ error: "bad_answer" }, 400);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "not_configured" }, 503);
  const fetchImpl = deps.fetchImpl ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  try {
    const feedback = await writeFeedback(env, { week, question, answer }, fetchImpl);
    if (!feedback) {
      logEvent("exam_feedback_failed", { reason: "unparsed" });
      return json({ error: "failed" }, 502);
    }
    logEvent("exam_feedback_written", { week, hit: feedback.points.filter((p) => p.hit).length });
    return json({ feedback });
  } catch (error) {
    logEvent("exam_feedback_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
    return json({ error: "failed" }, 502);
  }
}
