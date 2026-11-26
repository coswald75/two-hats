// Oral exam practice on the phone: the man's current theology question, the five-move outline for
// the model to listen against, and his spoken attempt saved to his practice answers in the app
// (study_marks key "oral:<week>", private to him until he shares a written answer).
import type { Env } from "../env.ts";
import { EXAM_QUESTIONS, type ExamQuestion } from "./exam-questions.ts";
import type { CallerRecord } from "./types.ts";
import { recordCallerUsage } from "./usage.ts";

const LAST_WEEK = 104;

/** The question for his path week: this week's, or the next one ahead, or the last one for review. */
export function questionForWeek(week: number): ExamQuestion | null {
  if (!EXAM_QUESTIONS.length) return null;
  const exact = EXAM_QUESTIONS.find((q) => q.week === week);
  if (exact) return exact;
  const ahead = EXAM_QUESTIONS.find((q) => q.week > week);
  if (ahead && week < EXAM_QUESTIONS[0]!.week) return ahead;
  return [...EXAM_QUESTIONS].reverse().find((q) => q.week <= week) ?? EXAM_QUESTIONS[0]!;
}

/** Same rule as the web app: the pastor's setting wins, else the first week not yet marked done. */
export function currentWeek(done: Set<number>, override: number | null | undefined): number {
  if (override && override >= 1 && override <= LAST_WEEK) return override;
  for (let w = 1; w <= LAST_WEEK; w++) if (!done.has(w)) return w;
  return LAST_WEEK;
}

type Fetch = typeof fetch;

function rest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">, fetchImpl: Fetch) {
  const base = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = env.SUPABASE_AGENT_KEY ?? "";
  if (!base || !key) return null;
  const headers = { apikey: key, authorization: `Bearer ${key}`, accept: "application/json", "content-type": "application/json", "accept-profile": "twohats", "content-profile": "twohats" };
  return async (path: string, init: RequestInit = {}) => {
    const response = await fetchImpl(`${base}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
    if (!response.ok) throw new Error(`exam data ${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

export interface ExamDeps { env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">; caller: CallerRecord; fetchImpl: Fetch; now?: () => Date }

async function weekOf(deps: ExamDeps): Promise<number> {
  const call = rest(deps.env, deps.fetchImpl);
  const { churchId, personId } = deps.caller;
  if (!call || !churchId || !personId) return 1;
  const c = encodeURIComponent(churchId);
  const p = encodeURIComponent(personId);
  const [profile, marks] = await Promise.all([
    call(`team_profiles?select=path_week&church_id=eq.${c}&person_id=eq.${p}&limit=1`) as Promise<{ path_week: number | null }[] | null>,
    call(`study_marks?select=key&church_id=eq.${c}&person_id=eq.${p}&status=eq.done&key=like.week:*&limit=200`) as Promise<{ key: string }[] | null>,
  ]);
  const done = new Set((marks ?? []).map((m) => Number(m.key.slice(5))).filter((n) => Number.isInteger(n)));
  return currentWeek(done, profile?.[0]?.path_week ?? null);
}

const notOnTeam = "Exam practice is for the men on the team page. Say that in one line, and offer what's coming up instead.";

export async function examQuestionTool(deps: ExamDeps): Promise<string> {
  if (!deps.caller.known || !deps.caller.personId || !deps.caller.churchId) return notOnTeam;
  // The demo guest has no study path: always the first question, and nothing is read.
  const week = deps.caller.demo ? 1 : await weekOf(deps);
  const q = questionForWeek(week);
  if (!q) return "There's no exam question ready yet. Say so in one line.";
  return [
    `His exam question (path week ${q.week}, lesson "${q.lesson}"): ${q.question}`,
    `The five-move outline to listen for. Do not read it aloud: ${q.outline}`,
    "Now: say in one line that you'll ask his exam question and he can answer like he's in front of the council, then ask the question exactly as written. Then stop and let him talk.",
    `When he has finished, give brief, warm feedback in two or three short sentences: name one move he made well, and one move from the outline he can add next time. Do not lecture or recite the outline. Then call save_exam_attempt with week ${q.week} and his answer in his own words, cleaned up but not improved.`,
    "Never pray or bless in your own voice. Never mention the network's name.",
  ].join("\n");
}

export async function saveExamAttemptTool(input: Record<string, unknown>, deps: ExamDeps): Promise<string> {
  if (!deps.caller.known || !deps.caller.personId || !deps.caller.churchId) return notOnTeam;
  const week = Number(input.week);
  const q = EXAM_QUESTIONS.find((x) => x.week === week);
  if (!q) return "That isn't one of the exam questions. Call exam_question first.";
  const answer = String(input.answer ?? "").replace(/\s+/g, " ").trim();
  if (answer.length < 20) return "His answer was too short to save. Encourage him to try once more, then save it.";
  const call = rest(deps.env, deps.fetchImpl);
  if (!call) return "Saving isn't available right now. Tell him his practice still counts, and to write it down in the app.";
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" }).format(deps.now?.() ?? new Date());
  const body = `Spoken on the call line, ${day}. Question: ${q.question}\n\n${answer.slice(0, 5_000)}`;
  await call("study_marks?on_conflict=church_id,person_id,key", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ church_id: deps.caller.churchId, person_id: deps.caller.personId, key: `oral:${week}`, status: "answer", body, shared: false, updated_at: new Date().toISOString() }),
  });
  await recordCallerUsage(deps.env, deps.caller.churchId, deps.caller.personId, "Bible exam", `week:${week}`, deps.fetchImpl);
  return "Saved to his practice answers in the app, where only he can see it until he shares a written answer. Tell him that in one short line.";
}
