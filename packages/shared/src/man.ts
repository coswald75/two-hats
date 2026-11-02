// What a man's iPhone app may see. Everything here is fake, and every shape is an allow-list, so a field
// added for the leader's planner can't reach a phone by accident: the household editor's data, leaders'
// notes and any need he hasn't agreed to share all stay on the server.
import { FOCUS_AREAS, currentDetail, editedProfile, type ElderProfile, type FocusArea, type HouseholdEdit } from "./elder-prayer.ts";
import { MOCK_NEEDS, shareableNeeds, type BrotherNeed } from "./planner-content.ts";
import { addDays, planningWeek, plannerView, seedPlanner, type PlannerEpisodeView, type PlannerState } from "./planner.ts";
import type { MockDb } from "./seed.ts";
import { localDate } from "./views.ts";

/** The screens the app logs, as the leader's Team tab names them. */
export const MAN_TOOLS = ["Today", "Prayer List", "Our People", "Carry the Load", "Bible Exam", "Sermon Workshop", "Household"] as const;
export type ManTool = (typeof MAN_TOOLS)[number];

/** Each screen open adds a row, and the mock store keeps one value per church, so a man's history is capped. */
export const MAX_TOOL_USES_PER_MAN = 50;

export const SAMPLE_AUDIO_PATH = "/demo/sample-episode.wav";

export interface ManSegment {
  kind: string;
  label: string;
  topic: string | null;
  title: string;
  chips: string[];
  minutes: number;
  script: string;
}

export interface ManEpisode {
  id: string;
  week_of: string;
  number: number;
  title: string;
  theme: string;
  air_at: string;
  air_label: string;
  runtime_minutes: number;
  audio_url: string;
  segments: ManSegment[];
}

function manEpisode(plan: Pick<PlannerState, "week_of" | "theme">, episode: PlannerEpisodeView, audioUrl: string): ManEpisode {
  return {
    id: `${plan.week_of}-${episode.id}`,
    week_of: plan.week_of,
    number: episode.number,
    title: episode.title,
    theme: plan.theme,
    air_at: episode.air_at,
    air_label: episode.air_label,
    runtime_minutes: episode.runtime_minutes,
    audio_url: audioUrl,
    segments: episode.segments.map(({ kind, label, topic, title, chips, minutes, script }) => ({ kind, label, topic: topic ?? null, title, chips, minutes, script })),
  };
}

/**
 * This week's episodes, then anything the leader has published from the coming week's plan. The planner
 * only ever holds the coming week, so this week's four are a sample edition that stands for a week the
 * leader already approved. A draft in the plan never reaches a man.
 */
export function manEpisodes(plan: PlannerState, now: number, audioUrl: string): ManEpisode[] {
  const thisWeek = addDays(planningWeek(now, plan.timezone), -7);
  const sample = plannerView(seedPlanner(now, plan.timezone, thisWeek), now);
  const published = plannerView(plan, now).episodes.filter((e) => e.status === "published");
  return [...sample.episodes.map((e) => manEpisode({ week_of: thisWeek, theme: sample.theme }, e, audioUrl)), ...published.map((e) => manEpisode(plan, e, audioUrl))];
}

export interface ManNeed {
  person: string;
  short_name: string;
  need: string;
  help: string;
}

/** Carry the Load: only what a man has agreed to have shared, and only the words he agreed to. */
export const manNeeds = (needs: BrotherNeed[] = MOCK_NEEDS): ManNeed[] => shareableNeeds(needs).map(({ person, short_name, need, help }) => ({ person, short_name, need, help }));

export interface PrayerEntry {
  id: string;
  name: string;
  request: string;
  source: "yours" | "elder" | "need";
}

/** Sample entries, all made up. Saying nothing private is the point: this list is on his phone. */
const MOCK_PRAYER_LIST: PrayerEntry[] = [
  { id: "own-tom", name: "Tom Reyes", request: "Thank God for him, and ask for steady joy in his work.", source: "yours" },
  { id: "own-ben", name: "Ben Okafor", request: "Strength as he prepares to preach.", source: "yours" },
  { id: "own-coworker", name: "A coworker", request: "An open door to talk about the Lord this week.", source: "yours" },
];

/** His own list, this week's elder households and the shared needs. It reads only what's already cleared for him. */
export function manPrayerList(episodes: ManEpisode[], needs: BrotherNeed[] = MOCK_NEEDS): PrayerEntry[] {
  const elders = episodes.flatMap((episode) =>
    episode.segments.filter((s) => s.kind === "elder_prayer").map((s): PrayerEntry => ({ id: `elder-${episode.id}`, name: s.title, request: `${episode.air_label}: ${s.chips.join(", ")}`, source: "elder" })),
  );
  const shared = manNeeds(needs).map((n): PrayerEntry => ({ id: `need-${n.short_name}`, name: n.person, request: `He ${n.need}.`, source: "need" }));
  return [...MOCK_PRAYER_LIST, ...elders, ...shared];
}

/** Names and teams only: the app never gets a phone number or an email. */
export function manPeople(db: Pick<MockDb, "people" | "teams">, episodes: ManEpisode[]) {
  return {
    people: db.people
      .filter((p) => p.role !== null)
      .map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`.trim(), role: p.role, teams: db.teams.filter((t) => t.person_ids.includes(p.id)).map((t) => t.name) })),
    this_week: episodes.flatMap((episode) => episode.segments.filter((s) => s.kind === "people").map((s) => ({ id: episode.id, day: episode.air_label, topic: s.topic, title: s.title, script: s.script }))),
  };
}

/** A placeholder only. No exam content belongs in this code: real questions and keys stay out of it. */
export const STUDY_PLAN_PLACEHOLDER = [
  { title: "Read through the Pentateuch", detail: "A sample step: a few chapters a day, noting one thing about God's character." },
  { title: "Walk the memory palace", detail: "A sample step: the podcast's Bible Fact each morning, placed in its room." },
  { title: "Meet with your elder", detail: "A sample step: talk through what you're learning, once a month." },
];

export function manStudy(db: Pick<MockDb, "pathway">, personId: string) {
  const record = db.pathway?.find((r) => r.person_id === personId);
  return {
    placeholder: true,
    stage: record?.stage ?? null,
    score: record?.bible_exam_score ?? null,
    next_assignment: record?.next_assignment ?? null,
    steps: STUDY_PLAN_PLACEHOLDER,
  };
}

/** A man's own household, as he last told it, and when he last checked in. */
export type ManHousehold = ElderProfile & { checked_in_at?: string };

/** The sample profile for the demo man, all made up: some current, one out of date, some blank. */
export const DEMO_HOUSEHOLD: ManHousehold = {
  person: "Dave Turner",
  short_name: "Dave T.",
  wife: { name: "Laura", as_of: "2026-10-15" },
  children: [
    { name: "Owen", born: "2013-03-11", as_of: "2026-10-15" },
    { name: "Claire", born: "2017-09-02", as_of: "2026-10-15" },
  ],
  areas: {
    work: { detail: "the shop is short a man through the end of the year", as_of: "2026-10-15" },
    extended_family: { detail: "Dave's mother was moving into assisted living", as_of: "2026-03-01" },
    thanksgiving: { detail: "Owen has started asking good questions about the faith", as_of: "2026-10-15" },
  },
};

export function householdView(profile: ManHousehold, now: number) {
  return {
    person: profile.person,
    wife: { name: profile.wife?.name ?? "", as_of: profile.wife?.as_of ?? null },
    children: (profile.children ?? []).map(({ name, born, as_of }) => ({ name, born, as_of })),
    areas: FOCUS_AREAS.map(({ area, label }) => {
      const entry = profile.areas[area];
      const blank = !entry?.detail.trim();
      return { area, label, detail: entry?.detail ?? "", as_of: blank ? null : entry!.as_of, state: blank ? ("empty" as const) : currentDetail(entry, now) ? ("current" as const) : ("stale" as const) };
    }),
    checked_in_at: profile.checked_in_at ?? null,
  };
}

/** His monthly check-in. Only what he actually changed gets today's date, so an as-of date stays honest. */
export function checkedInHousehold(profile: ManHousehold, edit: HouseholdEdit, now: number, timezone: string): ManHousehold {
  const today = localDate(new Date(now), timezone);
  const changed: HouseholdEdit = {};
  if (edit.wife !== undefined && edit.wife !== (profile.wife?.name ?? "")) changed.wife = edit.wife;
  if (edit.children) changed.children = edit.children;
  const details = edit.details?.filter((d: { area: FocusArea; detail: string }) => d.detail !== (profile.areas[d.area]?.detail ?? ""));
  if (details) changed.details = details;
  const next: ManHousehold = editedProfile(profile, changed, today);
  if (next.children) next.children = next.children.map((child) => profile.children?.find((c) => c.name === child.name && c.born === child.born) ?? child);
  return { ...next, checked_in_at: new Date(now).toISOString() };
}
