// Two Study-page helpers (Chris, Nov 27): private written-exam feedback, and the weekly
// self-sabotage check. Feedback is never stored or logged; the check records only that he used it.
import { actorId, CONTENT, type HomeEnv } from "./home";
import { TeamRefusal, type Viewer } from "./team";

export const FEEDBACK_PER_DAY = 10;

export interface StudyEnv extends HomeEnv {
  /** Tests point these at a stand-in. In production the call worker is reached by service binding with ANNOUNCE_TOKEN. */
  EXAM_FEEDBACK_URL?: string;
  EXAM_FEEDBACK_TOKEN?: string;
}
export const SELF_CHECK_URL = "https://sovgracekc.org/self-sabotage/";

type PathWeek = { from: number; to: number; title: string; prompt?: string; touch?: string };
const WEEKS: PathWeek[] = (CONTENT.path as { weeks: PathWeek[] }[]).flatMap((p) => p.weeks);

export const weekFor = (n: number): PathWeek | null => WEEKS.find((w) => w.from <= n && n <= w.to) ?? null;

type Lesson = { week: number; paragraphs: string[] };
const LESSONS = (CONTENT as unknown as { theology: Lesson[] }).theology;
export const ANY_WEEK_QUESTION = "In five sentences, explain what you studied this week to someone who has never heard it.";

/** The week's exam question, the same one Today and Study show (web/src/home/model.ts weekQuestion):
 *  the lesson's own exam-style question, else the path's prompt, else a plain any-week question. */
export function weekQuestion(n: number): string {
  const lesson = LESSONS.find((l) => l.week === n);
  for (let i = (lesson?.paragraphs.length ?? 0) - 1; i >= 0; i--) {
    const m = /exam-style question[^.]*\.\s*(?:Practice it out loud\.\s*)?(.+)$/.exec(lesson!.paragraphs[i]!);
    if (m) return m[1]!.trim();
  }
  const week = weekFor(n) ?? WEEKS.find((w) => w.from > n) ?? null;
  return week?.prompt || ANY_WEEK_QUESTION;
}

/** The week's self-sabotage tests, from its "Also this week" line (the 🛡 items). */
export function checksIn(touch: string | null | undefined): string[] {
  return (touch ?? "")
    .split(/\s*·\s*/)
    .filter((part) => part.includes("\u{1F6E1}"))
    .map((part) => part.replace(/\u{1F6E1}\uFE0F?/u, "").replace(/\btests?\b/gi, "").trim())
    .filter(Boolean);
}

export const weekHasCheck = (n: number) => checksIn(weekFor(n)?.touch).length > 0;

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

/** He asks for feedback on his own written answer. Private: it goes back to him only. */
export async function examFeedback(env: StudyEnv, viewer: Viewer, ask: { week: number; answer: string }): Promise<{ feedback: ExamFeedback; left: number }> {
  const self = actorId(viewer);
  const question = weekQuestion(ask.week);
  const answer = ask.answer.trim();
  if (!answer) throw new TeamRefusal(400, "Write your answer first.");
  if (answer.length > 6000) throw new TeamRefusal(400, "Keep your answer under 6,000 characters.");
  const token = (env.EXAM_FEEDBACK_TOKEN || env.ANNOUNCE_TOKEN)?.trim();
  const direct = env.EXAM_FEEDBACK_URL?.trim();
  if (!token || (!env.CALL_WORKER && !direct && !env.CALL_WORKER_URL?.trim())) throw new TeamRefusal(503, "Feedback isn't connected yet.");
  const key = `th:examfb-day:${self}:${Math.floor(Date.now() / 86_400_000)}`;
  const used = Number((await env.OAUTH_KV.get(key)) ?? 0);
  if (used >= FEEDBACK_PER_DAY) throw new TeamRefusal(429, `That's ${FEEDBACK_PER_DAY} feedback requests today. Try again tomorrow.`);
  await env.OAUTH_KV.put(key, String(used + 1), { expirationTtl: 90_000 });
  const url = direct || `${(env.CALL_WORKER_URL?.trim() || "https://two-hats-call.internal").replace(/\/+$/, "")}/exam-feedback`;
  const init: RequestInit = {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ week: ask.week, question, answer }),
    signal: AbortSignal.timeout(120_000),
  };
  let response: Response;
  try {
    response = await (env.CALL_WORKER && !direct ? env.CALL_WORKER.fetch(url, init) : fetch(url, init));
  } catch {
    throw new TeamRefusal(502, "Couldn't reach the feedback writer just now. Try again.");
  }
  const data = (await response.json().catch(() => null)) as { feedback?: ExamFeedback } | null;
  if (!response.ok || !data?.feedback) throw new TeamRefusal(502, "Feedback couldn't finish that one. Try again.");
  return { feedback: data.feedback, left: FEEDBACK_PER_DAY - used - 1 };
}
