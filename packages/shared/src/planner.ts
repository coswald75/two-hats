// The weekly podcast planner's rules, with no storage and no clock of their own. Publishing and
// regenerating here only change the sample plan: nothing reaches the men, the items table or a voice
// service, so the rule that only approve_draft publishes still holds.
import { isoToLocalInput, localInputToIso } from "./dates.ts";
import { BIBLE_FACTS, PLANNED_EPISODES, WEEK_THEME, factSegment, type PlannedSegment, type SegmentKind } from "./planner-content.ts";

export const DEFAULT_TURNAROUND_HOURS = 12;
export const MAX_TURNAROUND_HOURS = 72;

export type { SegmentKind };
export type PlannerSegment = PlannedSegment;
export type EpisodeStatus = "draft" | "published";

export interface PlannerEpisode {
  id: string;
  number: number;
  title: string;
  air_at: string;
  status: EpisodeStatus;
  auto_publish: boolean;
  revision: number;
  notes: string[];
  segments: PlannerSegment[];
}

export interface PlannerState {
  week_of: string;
  theme: string;
  timezone: string;
  turnaround_hours: number;
  next_fact: number;
  week_notes: string[];
  episodes: PlannerEpisode[];
}

export interface PublishWindowInput {
  air_at: string;
  turnaround_hours?: number;
  auto_publish: boolean;
  published: boolean;
  now: number;
  timezone: string;
}

export interface PublishWindow {
  publish_by: string;
  ready_at: string;
  state: "publish_by" | "auto" | "late" | "published";
  text: string;
}

export type PlannerEpisodeView = PlannerEpisode & { air_label: string; runtime_minutes: number; window: PublishWindow };
export type PlannerView = Omit<PlannerState, "episodes" | "next_fact"> & { total_minutes: number; episodes: PlannerEpisodeView[] };

export type PlannerAction =
  | { action: "set_auto"; episode_id: string; on: boolean }
  | { action: "set_auto_all"; on: boolean }
  | { action: "set_turnaround"; hours: number }
  | { action: "publish"; episode_id: string }
  | { action: "request_change"; episode_id: string; note: string }
  | { action: "fresh_week"; note: string };

/** The server's data layer for the planner: sample data, one plan per church. */
export interface PlannerStore {
  planner(churchId: string): Promise<PlannerView>;
  changePlanner(churchId: string, action: PlannerAction): Promise<PlannerView>;
}

function moment(iso: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h12" }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("weekday")} ${part("hour")}:${part("minute")} ${part("dayPeriod")}`;
}

/** When an episode must be published to be ready for its air time, and what its banner says. Turnaround is elapsed hours, so a clock change moves the wall-clock deadline. */
export function publishWindow({ air_at, turnaround_hours = DEFAULT_TURNAROUND_HOURS, auto_publish, published, now, timezone }: PublishWindowInput): PublishWindow {
  const air = Date.parse(air_at);
  if (Number.isNaN(air)) throw new Error("That air time isn't valid.");
  if (!Number.isFinite(turnaround_hours) || turnaround_hours < 0) throw new Error("The turnaround must be zero hours or more.");
  const publish_by = new Date(air - turnaround_hours * 3_600_000).toISOString();
  const ready_at = new Date(air).toISOString();
  const by = moment(publish_by, timezone);
  const ready = moment(ready_at, timezone);
  if (published) return { publish_by, ready_at, state: "published", text: `Published · ready ${ready}` };
  if (now > Date.parse(publish_by)) return { publish_by, ready_at, state: "late", text: `Past the ${by} publish time · may not be ready ${ready}` };
  if (auto_publish) return { publish_by, ready_at, state: "auto", text: `Auto-publishes ${by} · ready ${ready}` };
  return { publish_by, ready_at, state: "publish_by", text: `Publish by ${by} to be ready ${ready}` };
}

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The plan is always for the coming week: the Monday after today in the church's timezone. */
export function planningWeek(now: number, timezone: string) {
  const today = isoToLocalInput(new Date(now).toISOString(), timezone).slice(0, 10);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, (8 - weekday) % 7 || 7);
}

/** A placeholder for the Monday the series begins: its first episode is overall episode 1. */
export const SERIES_START = "2026-11-02";

/** An episode's number across the whole series, counting four a week from SERIES_START. */
export function overallEpisodeNumber(weekOf: string, index: number) {
  const weeks = Math.max(0, Math.round((Date.parse(`${weekOf}T12:00:00Z`) - Date.parse(`${SERIES_START}T12:00:00Z`)) / (7 * 86_400_000)));
  return weeks * PLANNED_EPISODES.length + index + 1;
}

export function seedPlanner(now: number, timezone: string): PlannerState {
  const week_of = planningWeek(now, timezone);
  return {
    week_of,
    theme: WEEK_THEME,
    timezone,
    turnaround_hours: DEFAULT_TURNAROUND_HOURS,
    next_fact: PLANNED_EPISODES.length % BIBLE_FACTS.length,
    week_notes: [],
    episodes: PLANNED_EPISODES.map((planned, index) => ({
      id: `episode-${index + 1}`,
      number: overallEpisodeNumber(week_of, index),
      title: planned.title,
      air_at: localInputToIso(`${addDays(week_of, planned.day_offset)}T${planned.air_time}`, timezone),
      status: "draft",
      auto_publish: planned.auto_publish,
      revision: 1,
      notes: [],
      segments: planned.segments.map((s) => (s === "bible_fact" ? factSegment(BIBLE_FACTS[index % BIBLE_FACTS.length]!, overallEpisodeNumber(week_of, index)) : s)),
    })),
  };
}

/** The saved plan, or a new sample once its week has gone by. */
export function currentPlanner(saved: PlannerState | undefined, now: number, timezone: string) {
  return saved && saved.week_of === planningWeek(now, timezone) ? saved : seedPlanner(now, timezone);
}

export function plannerView(state: PlannerState, now: number): PlannerView {
  const { next_fact: _, ...rest } = state;
  const episodes = state.episodes.map((episode) => ({
    ...episode,
    air_label: new Intl.DateTimeFormat("en-US", { timeZone: state.timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(episode.air_at)),
    runtime_minutes: episode.segments.reduce((sum, s) => sum + s.minutes, 0),
    window: publishWindow({
      air_at: episode.air_at,
      turnaround_hours: state.turnaround_hours,
      auto_publish: episode.auto_publish,
      published: episode.status === "published",
      now,
      timezone: state.timezone,
    }),
  }));
  return { ...rest, total_minutes: episodes.reduce((sum, e) => sum + e.runtime_minutes, 0), episodes };
}

function episodeIn(state: PlannerState, id: string) {
  const episode = state.episodes.find((e) => e.id === id);
  if (!episode) throw new Error("That episode isn't in this week's plan.");
  return episode;
}

function stillOpen(episode: PlannerEpisode) {
  if (episode.status === "published") throw new Error(`"${episode.title}" is already published.`);
  return episode;
}

/** The stand-in for regenerating: it keeps the note and rotates the Bible Fact. It writes no new script. */
function regenerate(state: PlannerState, episode: PlannerEpisode) {
  const fact = BIBLE_FACTS[state.next_fact % BIBLE_FACTS.length]!;
  state.next_fact = (state.next_fact + 1) % BIBLE_FACTS.length;
  episode.segments = episode.segments.map((s) => (s.kind === "bible_fact" ? factSegment(fact, episode.number) : s));
  episode.revision += 1;
}

/** Applies one action to the plan in place. */
export function applyPlannerAction(state: PlannerState, change: PlannerAction): PlannerState {
  switch (change.action) {
    case "set_auto":
      stillOpen(episodeIn(state, change.episode_id)).auto_publish = change.on;
      break;
    case "set_auto_all":
      for (const episode of state.episodes) if (episode.status !== "published") episode.auto_publish = change.on;
      break;
    case "set_turnaround":
      state.turnaround_hours = change.hours;
      break;
    case "publish": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      episode.status = "published";
      episode.auto_publish = false;
      break;
    }
    case "request_change": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      episode.notes.push(change.note);
      regenerate(state, episode);
      break;
    }
    case "fresh_week": {
      state.week_notes.push(change.note);
      for (const episode of state.episodes) if (episode.status !== "published") regenerate(state, episode);
      break;
    }
  }
  return state;
}
