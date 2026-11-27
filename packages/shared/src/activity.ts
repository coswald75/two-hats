// The leader's Activity page: what a man has used and what he hasn't, built from counts and
// timestamps only. Bodies, transcripts, scores, and unshared answers never appear here.

import { weekRange, type ToolUse } from "./views.ts";

export const USAGE_TOOLS = [
  "His page",
  "This Week",
  "Phone line",
  "Texts",
  "Study path",
  "Practice answers",
  "Brothers wall",
  "Care log",
  "Web Bot",
  "Podcasts",
  "Bible exam",
  "DRIVER plans",
  "Emailed reports",
  "Prep King",
  "Self check",
  "Long message",
] as const;
export type UsageTool = (typeof USAGE_TOOLS)[number];

const WRITTEN_TOOLS = [
  "His page",
  "Web Bot",
  "Podcasts",
  "Bible exam",
  "DRIVER plans",
  "Emailed reports",
  "Prep King",
  "Self check",
  "Long message",
] as const;

/** Tools the Workers write to usage_events. Everything else is derived from existing tables. */
export const isWrittenTool = (tool: string): tool is (typeof WRITTEN_TOOLS)[number] =>
  (WRITTEN_TOOLS as readonly string[]).includes(tool);

export interface UsageEvent {
  person_id: string;
  tool: string;
  detail?: string | null;
  at: string;
}

export interface CallCounts {
  person_id: string;
  calls: number;
  last_call: string | null;
  texts: number;
  photos: number;
  last_text: string | null;
}

export interface StudySnap {
  person_id: string;
  current_week: number;
  weeks_done: number[];
  last_week_at: string | null;
  answers_written: number;
  answers_shared: number;
  last_answer_at: string | null;
}

export interface WallSnap {
  person_id: string;
  cheers: number;
  prayers: number;
  wins: number;
  last_at: string | null;
}

export interface CareSnap {
  person_id: string;
  people: number;
  last_at: string | null;
}

export interface AssignmentSnap {
  person_id: string;
  open_this_week: number;
  done_this_week: number;
  done_30d: number;
  replies_30d: number;
  last_at: string | null;
}

/** Everything the Activity builder needs, already scoped to one man and one church. */
export interface ActivitySource {
  person_id: string;
  name: string;
  initials: string;
  teams: string[];
  path: string;
  timezone: string;
  now?: Date;
  last_on_page: string | null;
  assignments: AssignmentSnap;
  calls: CallCounts;
  study: StudySnap;
  wall: WallSnap;
  care: CareSnap;
  usage: UsageEvent[];
}

export interface ActivityFeature {
  tool: string;
  note: string | null;
  last_used: string | null;
  count_label: string;
  private?: boolean;
}

export interface ActivityWeek {
  start: string;
  label: string;
  count: number;
  current: boolean;
}

export interface ManActivity {
  person_id: string;
  name: string;
  initials: string;
  teams: string[];
  path: string;
  last_on_page: string | null;
  open_this_week: number;
  done_this_week: number;
  touches_30d: number;
  weeks: ActivityWeek[];
  trend_note: string;
  nudge: string | null;
  used: ActivityFeature[];
  unused: { tool: string; why: string }[];
  footer: string;
}

const DAY = 86_400_000;
const FOOTER =
  "Call and text counts come from the phone line, without transcripts or message bodies. Self-check scores and unshared practice answers stay private.";

const inLast = (iso: string | null | undefined, since: number) => !!iso && Date.parse(iso) >= since;

export function formatDay(iso: string, timezone: string) {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: timezone });
}

function usesOf(src: ActivitySource, tool: string) {
  return src.usage.filter((u) => u.tool === tool);
}

function lastOf(...times: (string | null | undefined)[]) {
  return times.filter((t): t is string => !!t).sort().at(-1) ?? null;
}


function buildUsed(src: ActivitySource, since: number): ActivityFeature[] {
  const used: ActivityFeature[] = [];
  const pageVisits = usesOf(src, "His page").filter((u) => inLast(u.at, since));
  if (pageVisits.length || src.last_on_page) {
    const last = lastOf(...pageVisits.map((u) => u.at), src.last_on_page);
    const n = pageVisits.length || (inLast(src.last_on_page, since) ? 1 : 0);
    if (n > 0 || last) {
      used.push({
        tool: "His page",
        note: "Opened Today, Study, Brothers, or Tools",
        last_used: last,
        count_label: n === 1 ? "1 visit" : `${n} visits`,
      });
    }
  }

  const a = src.assignments;
  if (a.done_30d || a.replies_30d || inLast(a.last_at, since)) {
    const parts = [];
    if (a.done_30d) parts.push(`${a.done_30d} done`);
    if (a.replies_30d) parts.push(`${a.replies_30d} ${a.replies_30d === 1 ? "reply" : "replies"}`);
    used.push({
      tool: "This Week assignments",
      note: "Seen, done, and replies on what you sent",
      last_used: a.last_at,
      count_label: parts.join(", ") || "Used",
    });
  }

  if (src.calls.calls > 0) {
    used.push({
      tool: "Phone line",
      note: "Voice calls. The transcript is not stored.",
      last_used: src.calls.last_call,
      count_label: src.calls.calls === 1 ? "1 call" : `${src.calls.calls} calls`,
    });
  }

  if (src.calls.texts > 0 || src.calls.photos > 0) {
    const parts = [];
    if (src.calls.texts) parts.push(`${src.calls.texts} ${src.calls.texts === 1 ? "text" : "texts"}`);
    if (src.calls.photos) parts.push(`${src.calls.photos} ${src.calls.photos === 1 ? "photo" : "photos"}`);
    used.push({
      tool: "Texts",
      note: "Replies and photos sent to the line",
      last_used: src.calls.last_text,
      count_label: parts.join(", "),
    });
  }

  if (src.study.weeks_done.length || src.study.last_week_at) {
    const n = src.study.weeks_done.filter((w) => true).length;
    // weeks_done is all-time keys; the snap should already be 30-day weeks when provided.
    used.push({
      tool: "Study path",
      note: `Now on week ${src.study.current_week}`,
      last_used: src.study.last_week_at,
      count_label: n === 1 ? "1 week marked done" : `${n} weeks marked done`,
    });
  }

  if (src.study.answers_written > 0) {
    used.push({
      tool: "Practice answers",
      note:
        src.study.answers_shared === 0
          ? "He kept these private, so the words are not shown."
          : `He shared ${src.study.answers_shared} of ${src.study.answers_written} with you. Private ones are not shown.`,
      last_used: src.study.last_answer_at,
      count_label: `${src.study.answers_written} written, ${src.study.answers_shared} shared`,
      private: src.study.answers_shared < src.study.answers_written,
    });
  }

  const wallN = src.wall.cheers + src.wall.prayers + src.wall.wins;
  if (wallN > 0) {
    const parts = [];
    if (src.wall.cheers) parts.push(`${src.wall.cheers} ${src.wall.cheers === 1 ? "cheer" : "cheers"}`);
    if (src.wall.prayers) parts.push(`${src.wall.prayers} ${src.wall.prayers === 1 ? "prayer" : "prayers"}`);
    if (src.wall.wins) parts.push(`${src.wall.wins} ${src.wall.wins === 1 ? "win" : "wins"}`);
    used.push({
      tool: "Brothers wall",
      note: "Cheers, prayer requests, and wins he posted",
      last_used: src.wall.last_at,
      count_label: parts.join(", "),
    });
  }

  if (src.care.people > 0) {
    used.push({
      tool: "Care log",
      note: "People he noted caring for",
      last_used: src.care.last_at,
      count_label: src.care.people === 1 ? "1 person" : `${src.care.people} people`,
    });
  }

  const bot = usesOf(src, "Web Bot").filter((u) => inLast(u.at, since));
  if (bot.length) {
    used.push({
      tool: "Web Bot",
      note: "Questions from his page",
      last_used: bot.map((u) => u.at).sort().at(-1)!,
      count_label: bot.length === 1 ? "1 question" : `${bot.length} questions`,
    });
  }

  const pods = usesOf(src, "Podcasts").filter((u) => inLast(u.at, since));
  if (pods.length) {
    used.push({
      tool: "Podcasts",
      note: "Plays in the web player. A podcast app listen cannot be tied to him.",
      last_used: pods.map((u) => u.at).sort().at(-1)!,
      count_label: pods.length === 1 ? "1 listen" : `${pods.length} listens`,
    });
  }

  const exam = usesOf(src, "Bible exam").filter((u) => inLast(u.at, since));
  if (exam.length) {
    used.push({
      tool: "Bible exam",
      note: "Oral practice on the phone line. There is no scored sitting in the app yet.",
      last_used: exam.map((u) => u.at).sort().at(-1)!,
      count_label: exam.length === 1 ? "1 practice" : `${exam.length} practices`,
    });
  }

  const driver = usesOf(src, "DRIVER plans").filter((u) => inLast(u.at, since));
  if (driver.length) {
    used.push({
      tool: "DRIVER plans",
      note: "Plans emailed from the line. The text of the plan is not shown.",
      last_used: driver.map((u) => u.at).sort().at(-1)!,
      count_label: driver.length === 1 ? "1 plan" : `${driver.length} plans`,
    });
  }

  const reports = usesOf(src, "Emailed reports").filter((u) => inLast(u.at, since));
  if (reports.length) {
    used.push({
      tool: "Emailed reports",
      note: "Study or meeting prep emailed from the line. The report itself is not shown.",
      last_used: reports.map((u) => u.at).sort().at(-1)!,
      count_label: reports.length === 1 ? "1 report" : `${reports.length} reports`,
    });
  }

  const prep = usesOf(src, "Prep King").filter((u) => inLast(u.at, since));
  if (prep.length) {
    used.push({
      tool: "Prep King",
      note: "Study requests sent from his page. The request itself is not shown.",
      last_used: prep.map((u) => u.at).sort().at(-1)!,
      count_label: prep.length === 1 ? "1 request" : `${prep.length} requests`,
    });
  }

  const check = usesOf(src, "Self check").filter((u) => inLast(u.at, since) || usesOf(src, "Self check").length);
  const checkAll = usesOf(src, "Self check");
  if (checkAll.length) {
    const last = checkAll.map((u) => u.at).sort().at(-1)!;
    used.push({
      tool: "Self check",
      note: "He ticked that he took the self-sabotage check. Scores stay in the check tool and never come into Two Hats.",
      last_used: last,
      count_label: "Completed, not shared",
      private: true,
    });
  }

  const messages = usesOf(src, "Long message").filter((u) => inLast(u.at, since));
  if (messages.length) {
    used.push({
      tool: "Long message",
      note: "Left on the phone line. The words are on the Lead tab, not here.",
      last_used: messages.map((u) => u.at).sort().at(-1)!,
      count_label: messages.length === 1 ? "1 message" : `${messages.length} messages`,
    });
  }

  return used;
}

const UNUSED_WHY: Record<string, string> = {
  Podcasts: "No listen recorded yet",
  "Bible exam": "Hasn't sat it yet",
  "DRIVER plans": "None emailed from the line",
  "Prep King": "No study request sent",
  "Web Bot": "No questions recorded yet",
  "Emailed reports": "None emailed from the line",
  "Self check": "Hasn't tried this yet",
  "His page": "Hasn't opened his page yet",
  "Phone line": "No calls recorded yet",
  Texts: "No texts recorded yet",
  "Study path": "No weeks marked done",
  "Practice answers": "None written yet",
  "Brothers wall": "Nothing posted yet",
  "Care log": "No care notes yet",
  "This Week assignments": "Nothing done yet",
};

const UNUSED_ORDER = [
  "Podcasts",
  "Bible exam",
  "DRIVER plans",
  "Prep King",
  "Web Bot",
  "Emailed reports",
] as const;

function trendNote(weeks: ActivityWeek[]) {
  if (weeks.length < 2) return "Not enough weeks yet to show a trend.";
  const prev = weeks[weeks.length - 2]!.count;
  const cur = weeks[weeks.length - 1]!;
  if (cur.current && cur.count < prev) {
    return "A little quieter early this month, then back to a steady pace. This week is only a few days in.";
  }
  if (cur.count > prev) return "A little more active this week than last.";
  if (cur.count < prev) return "A little quieter this week than last.";
  return "A steady pace over the last few weeks.";
}

function nudge(src: ActivitySource, used: ActivityFeature[], unused: { tool: string }[]): string | null {
  const names = new Set(used.map((u) => u.tool));
  const missing = new Set(unused.map((u) => u.tool));
  const first = src.name.split(" ")[0] || "He";
  const quiet = !src.last_on_page || Date.now() - Date.parse(src.last_on_page) > 7 * DAY;
  if (quiet && !src.last_on_page) {
    return `${first} hasn't opened his page yet. A short note with the link might help him get started.`;
  }
  if (missing.has("Podcasts") && (names.has("This Week assignments") || names.has("Phone line") || names.has("Texts"))) {
    return `${first} is steady on This Week and the phone line. He hasn't tried the podcast or asked for a DRIVER plan. A short note pointing him to this week's episode would be a kind next step.`;
  }
  if (quiet) {
    return `${first} hasn't been on his page in a while. A call from you might mean a lot.`;
  }
  if (missing.has("Phone line") && names.has("His page")) {
    return `${first} has been on his page, but hasn't tried the phone line yet. A text from you with the number might help.`;
  }
  return null;
}

function weekTouches(src: ActivitySource, start: string, endExclusive: string, timezone: string) {
  const inWeek = (iso: string | null | undefined) => {
    if (!iso) return false;
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
    return date >= start && date < endExclusive;
  };
  let n = 0;
  n += src.usage.filter((u) => inWeek(u.at)).length;
  if (!src.usage.some((u) => u.tool === "His page") && inWeek(src.last_on_page)) n += 1;
  if (inWeek(src.assignments.last_at)) n += Math.max(1, Math.min(src.assignments.done_30d, 3));
  if (inWeek(src.calls.last_call)) n += Math.min(src.calls.calls, 3);
  if (inWeek(src.calls.last_text)) n += Math.min(src.calls.texts + src.calls.photos, 3);
  if (inWeek(src.study.last_week_at) || inWeek(src.study.last_answer_at)) n += 1;
  if (inWeek(src.wall.last_at)) n += 1;
  if (inWeek(src.care.last_at)) n += 1;
  return n;
}

export function buildActivity(src: ActivitySource): ManActivity {
  const now = src.now ?? new Date();
  const since = now.getTime() - 30 * DAY;
  const used = buildUsed(src, since);
  const usedNames = new Set(used.map((u) => u.tool));
  const unused = UNUSED_ORDER.filter((tool) => !usedNames.has(tool)).map((tool) => ({
    tool,
    why: UNUSED_WHY[tool] ?? "Hasn't tried this yet",
  }));

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: src.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const { start: thisMonday } = weekRange(today);
  const weeks: ActivityWeek[] = [];
  for (let i = 3; i >= 0; i--) {
    const start = new Date(Date.parse(`${thisMonday}T00:00:00Z`) - i * 7 * DAY).toISOString().slice(0, 10);
    const next = new Date(Date.parse(`${start}T00:00:00Z`) + 7 * DAY).toISOString().slice(0, 10);
    const current = start === thisMonday;
    const label = current
      ? "This week"
      : new Date(`${start}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    weeks.push({ start, label, count: weekTouches(src, start, next, src.timezone), current });
  }

  const touches30 = src.usage.filter((u) => inLast(u.at, since)).length
    + (src.usage.some((u) => u.tool === "His page" && inLast(u.at, since)) ? 0 : inLast(src.last_on_page, since) ? 1 : 0)
    + src.assignments.done_30d
    + src.assignments.replies_30d
    + src.calls.calls
    + src.calls.texts
    + src.calls.photos
    + (src.study.last_week_at && inLast(src.study.last_week_at, since) ? src.study.weeks_done.length : 0)
    + src.study.answers_written
    + src.wall.cheers + src.wall.prayers + src.wall.wins
    + src.care.people;

  return {
    person_id: src.person_id,
    name: src.name,
    initials: src.initials,
    teams: src.teams,
    path: src.path,
    last_on_page: src.last_on_page,
    open_this_week: src.assignments.open_this_week,
    done_this_week: src.assignments.done_this_week,
    touches_30d: touches30,
    weeks,
    trend_note: trendNote(weeks),
    nudge: nudge(src, used, unused),
    used,
    unused,
    footer: FOOTER,
  };
}

/** Flatten usage rows into the Team tile's tools_accessed list (most recent first, unique tool kept once). */
export function toolsAccessedFrom(uses: UsageEvent[] | ToolUse[], limit = 8): { tool: string; at: string }[] {
  const seen = new Set<string>();
  const out: { tool: string; at: string }[] = [];
  for (const u of [...uses].sort((a, b) => b.at.localeCompare(a.at))) {
    if (seen.has(u.tool)) continue;
    seen.add(u.tool);
    out.push({ tool: u.tool, at: u.at });
    if (out.length >= limit) break;
  }
  return out;
}
