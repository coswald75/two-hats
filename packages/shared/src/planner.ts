// The weekly podcast planner's rules, with no storage and no clock of their own. Auto-publish on counts
// as the leader's approval, so such an episode publishes itself at its deadline. Asking for a change
// takes that approval back until the leader gives it again. Publishing and regenerating here only
// change the sample plan: nothing reaches the men, the items table or a voice service.
import { isoToLocalInput, localInputToIso } from "./dates.ts";
import { ELDER_PROFILES, editedProfile, elderForEpisode, elderPrayerSegment, type ElderProfile, type FocusArea, type HouseholdEdit } from "./elder-prayer.ts";
import { BIBLE_FACTS, PLANNED_EPISODES, WEEK_THEME, factSegment, type PlannedSegment, type SegmentKind } from "./planner-content.ts";
import { ISSUE_LABELS, LIBRARY_ROWS, LIBRARY_SUMMARY, SEGMENT_LIBRARY, matchesForRow, placedSegment, tagsFromAnswers, type IssueTag, type LibraryRow, type LibrarySummary } from "./segment-library.ts";

export const DEFAULT_TURNAROUND_HOURS = 12;
export const MAX_TURNAROUND_HOURS = 72;
export const MIN_RUNTIME_MINUTES = 25;
export const MAX_RUNTIME_MINUTES = 30;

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
  /** The welcome and sign-off, which count toward the runtime but aren't a row of their own. */
  framing_minutes: number;
  segments: PlannerSegment[];
}

/** What the leader said in the week's kickoff, or that they skipped it. */
export interface Kickoff {
  status: "answered" | "skipped";
  priorities: string;
  issues: string;
  tags: IssueTag[];
}

export interface PlannerState {
  /** The sample's content version: a plan saved under an older one is replaced. */
  version: number;
  week_of: string;
  theme: string;
  timezone: string;
  turnaround_hours: number;
  next_fact: number;
  week_notes: string[];
  kickoff: Kickoff | null;
  /** Household profiles the leader changed this week, by person. The sample keeps them with the plan, so they end with the week. */
  household_updates: Record<string, ElderProfile>;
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

/** One household detail from the kickoff, for the elder of the named episode. */
export interface KickoffHouseholdDetail {
  episode_id: string;
  area: FocusArea;
  detail: string;
}

export type PlannerEpisodeView =PlannerEpisode & { approved: boolean; air_label: string; runtime_minutes: number; window: PublishWindow };
export type PlannerView = Omit<PlannerState, "episodes" | "next_fact" | "version"> & { total_minutes: number; episodes: PlannerEpisodeView[]; library: LibrarySummary[]; kickoff_labels: string[] };

export type PlannerAction =
  | { action: "set_auto"; episode_id: string; on: boolean }
  | { action: "set_auto_all"; on: boolean }
  | { action: "set_turnaround"; hours: number }
  | { action: "publish"; episode_id: string }
  | { action: "request_change"; episode_id: string; note: string }
  | { action: "fresh_week"; note: string }
  | { action: "kickoff"; priorities: string; issues: string; household?: KickoffHouseholdDetail[] }
  | { action: "skip_kickoff" }
  | { action: "set_segment"; episode_id: string; kind: LibraryRow; library_id: string | null }
  | { action: "edit_segment"; episode_id: string; kind: LibraryRow; title: string; script: string }
  | ({ action: "edit_household"; episode_id: string } & HouseholdEdit);

/** The server's data layer for the planner: sample data, one plan per church. */
export interface PlannerStore {
  planner(churchId: string): Promise<PlannerView>;
  changePlanner(churchId: string, action: PlannerAction): Promise<PlannerView>;
}

/** The planner's time: the real clock, unless a test has pinned it with PLANNER_NOW. */
export function plannerNow(pinned: string | undefined, real = Date.now()) {
  if (!pinned) return real;
  const at = Date.parse(pinned);
  if (Number.isNaN(at)) throw new Error("PLANNER_NOW isn't a valid time.");
  return at;
}

function moment(iso: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h12" }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const minute = part("minute");
  return `${part("weekday")} ${part("hour")}${minute === "00" ? "" : `:${minute}`} ${part("dayPeriod")}`;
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

/** Raise this when the sample's content changes, so a plan saved earlier can't keep serving the old content. */
export const PLANNER_VERSION = 6;

export function seedPlanner(now: number, timezone: string): PlannerState {
  const week_of = planningWeek(now, timezone);
  return {
    version: PLANNER_VERSION,
    week_of,
    theme: WEEK_THEME,
    timezone,
    turnaround_hours: DEFAULT_TURNAROUND_HOURS,
    next_fact: PLANNED_EPISODES.length % BIBLE_FACTS.length,
    week_notes: [],
    kickoff: null,
    household_updates: {},
    episodes: PLANNED_EPISODES.map((planned, index) => {
      const number = overallEpisodeNumber(week_of, index);
      const air_at = localInputToIso(`${addDays(week_of, planned.day_offset)}T${planned.air_time}`, timezone);
      return {
        id: `episode-${index + 1}`,
        number,
        title: planned.title,
        air_at,
        status: "draft",
        auto_publish: planned.auto_publish,
        revision: 1,
        notes: [],
        framing_minutes: planned.framing_minutes,
        segments: planned.segments.map((s) => {
          if (s === "bible_fact") return factSegment(BIBLE_FACTS[index % BIBLE_FACTS.length]!, number);
          return s === "elder_prayer" ? elderPrayerSegment(number, air_at) : s;
        }),
      };
    }),
  };
}

/** An episode with auto-publish on is approved: it needs no further step from the leader. */
export function isApproved(episode: PlannerEpisode) {
  return episode.status === "published" || episode.auto_publish;
}

function markPublished(episode: PlannerEpisode) {
  episode.status = "published";
  episode.auto_publish = false;
}

/** Publishes every approved episode whose deadline has come. */
export function publishDue(state: PlannerState, now: number) {
  for (const episode of state.episodes) {
    if (episode.status === "draft" && episode.auto_publish && now >= Date.parse(episode.air_at) - state.turnaround_hours * 3_600_000) markPublished(episode);
  }
  return state;
}

/** The saved plan, or a new sample once its week has gone by or its content is out of date. */
export function currentPlanner(saved: PlannerState | undefined, now: number, timezone: string) {
  const plan = saved && saved.version === PLANNER_VERSION && saved.week_of === planningWeek(now, timezone) ? saved : seedPlanner(now, timezone);
  return publishDue(plan, now);
}

const runtimeOf = (episode: PlannerEpisode) => episode.segments.reduce((sum, s) => sum + s.minutes, episode.framing_minutes);

/** The rows that give up time when library segments run long, in the order they give it, down to these floors. */
const TRIMMED_ROWS: { kind: SegmentKind; full: number; floor: number }[] = [
  { kind: "theology", full: 5, floor: 3 },
  { kind: "people", full: 3, floor: 2 },
];

/** Holds an episode to the runtime limit: gives trimmed rows their full time back, then trims what's over. */
export function fitRuntime(episode: PlannerEpisode) {
  const minutesOf = (kind: SegmentKind, minutes: number) => {
    episode.segments = episode.segments.map((s) => (s.kind === kind ? { ...s, minutes } : s));
  };
  for (const { kind, full } of TRIMMED_ROWS) minutesOf(kind, full);
  let over = runtimeOf(episode) - MAX_RUNTIME_MINUTES;
  for (const { kind, full, floor } of TRIMMED_ROWS) {
    const cut = Math.max(0, Math.min(over, full - floor));
    minutesOf(kind, full - cut);
    over -= cut;
  }
  return episode;
}

export function plannerView(state: PlannerState, now: number): PlannerView {
  const { next_fact: _, version: __, ...rest } = state;
  const episodes = state.episodes.map((episode) => ({
    ...episode,
    approved: isApproved(episode),
    air_label: new Intl.DateTimeFormat("en-US", { timeZone: state.timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(episode.air_at)),
    runtime_minutes: runtimeOf(episode),
    window: publishWindow({
      air_at: episode.air_at,
      turnaround_hours: state.turnaround_hours,
      auto_publish: episode.auto_publish,
      published: episode.status === "published",
      now,
      timezone: state.timezone,
    }),
  }));
  return {
    ...rest,
    total_minutes: episodes.reduce((sum, e) => sum + e.runtime_minutes, 0),
    episodes,
    library: LIBRARY_SUMMARY,
    kickoff_labels: (state.kickoff?.tags ?? []).map((tag) => ISSUE_LABELS[tag]),
  };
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

const CARRY_THE_LOAD = "Carry the Load";

/** The row's place in the scope and sequence, as the sample week planned it. */
function defaultRow(state: PlannerState, episode: PlannerEpisode, kind: LibraryRow) {
  return PLANNED_EPISODES[state.episodes.indexOf(episode)]!.segments.find((s) => typeof s !== "string" && s.kind === kind) as PlannedSegment;
}

function setRow(episode: PlannerEpisode, kind: LibraryRow, row: PlannedSegment) {
  episode.segments = episode.segments.map((s) => (s.kind === kind ? row : s));
}

/** The leader approved the old version, so a changed episode can't publish itself until they approve again. */
function takeBackApproval(episode: PlannerEpisode) {
  episode.auto_publish = false;
  episode.revision += 1;
}

const profilesIn = (state: PlannerState) => ELDER_PROFILES.map((profile) => state.household_updates[profile.person] ?? profile);

/** The date in the church's timezone, for a detail's "as of". */
const todayIn = (state: PlannerState, now: number) => isoToLocalInput(new Date(now).toISOString(), state.timezone).slice(0, 10);

/** Saves a change to the household prayed for in this episode, and rewrites the rows that pray for him. */
function editHousehold(state: PlannerState, episode: PlannerEpisode, edit: HouseholdEdit, now: number) {
  const profile = elderForEpisode(episode.number, profilesIn(state));
  state.household_updates[profile.person] = editedProfile(profile, edit, todayIn(state, now));
  const profiles = profilesIn(state);
  for (const open of state.episodes) {
    if (open.status === "published") continue;
    open.segments = open.segments.map((s) => (s.kind === "elder_prayer" ? elderPrayerSegment(open.number, open.air_at, profiles) : s));
  }
}

const kickoffNotes = (kickoff: Kickoff | null) => [
  ...(kickoff?.priorities ? [`Priorities: ${kickoff.priorities}`] : []),
  ...(kickoff?.issues ? [`Issues: ${kickoff.issues}`] : []),
];

/**
 * Records the week's kickoff and rebuilds the rows it placed. A published episode, a row the leader
 * changed by hand, and Carry the Load, which holds the week's shared needs, all stay as they are. With
 * no tags, every other row goes back to its default. Household details are the one thing typed here that
 * a script may use, because the leader entered them for that purpose.
 */
function placeKickoff(state: PlannerState, kickoff: Kickoff, household: KickoffHouseholdDetail[] = [], now = Date.now()) {
  const targets = household.map((item) => ({ item, episode: stillOpen(episodeIn(state, item.episode_id)) }));
  const previous = kickoffNotes(state.kickoff);
  state.week_notes = [...state.week_notes.filter((note) => !previous.includes(note)), ...kickoffNotes(kickoff)];
  state.kickoff = kickoff;
  const open = state.episodes.filter((e) => e.status !== "published");
  const before = new Map(open.map((e) => [e.id, JSON.stringify(e.segments)]));
  for (const { item, episode } of targets) editHousehold(state, episode, { details: [{ area: item.area, detail: item.detail }] }, now);
  for (const kind of LIBRARY_ROWS) {
    const rowOf = (episode: PlannerEpisode) => episode.segments.find((s) => s.kind === kind)!;
    const free = open.filter((e) => !rowOf(e).edited && rowOf(e).topic !== CARRY_THE_LOAD);
    for (const episode of free) if (rowOf(episode).matched_issues) setRow(episode, kind, defaultRow(state, episode, kind));
    const taken = new Set(state.episodes.map((e) => rowOf(e).library_id));
    const queue = matchesForRow(kind, kickoff.tags).filter((item) => !taken.has(item.id));
    for (const episode of free) {
      const next = queue.shift();
      if (next) setRow(episode, kind, placedSegment(next, kickoff.tags));
    }
  }
  for (const episode of open) {
    fitRuntime(episode);
    if (before.get(episode.id) !== JSON.stringify(episode.segments)) takeBackApproval(episode);
  }
}

/** Applies one action to the plan in place. */
export function applyPlannerAction(state: PlannerState, change: PlannerAction, now = Date.now()): PlannerState {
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
    case "publish":
      markPublished(stillOpen(episodeIn(state, change.episode_id)));
      break;
    case "request_change": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      episode.notes.push(change.note);
      // The leader approved the old version, so this one can't publish itself until they approve again.
      episode.auto_publish = false;
      regenerate(state, episode);
      break;
    }
    case "fresh_week":
      state.week_notes.push(change.note);
      break;
    case "kickoff":
      if (!change.priorities && !change.issues && !change.household?.length) throw new Error("Add a priority or an issue, or skip the kickoff.");
      placeKickoff(state, { status: "answered", priorities: change.priorities, issues: change.issues, tags: tagsFromAnswers(change.priorities, change.issues) }, change.household, now);
      break;
    case "skip_kickoff":
      placeKickoff(state, { status: "skipped", priorities: "", issues: "", tags: [] });
      break;
    case "set_segment": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      const item = SEGMENT_LIBRARY.find((s) => s.id === change.library_id && s.row === change.kind);
      if (change.library_id && !item) throw new Error("That segment isn't in the library for this row.");
      // Choosing the default hands the row back to the kickoff.
      setRow(episode, change.kind, item ? { ...placedSegment(item), edited: true } : defaultRow(state, episode, change.kind));
      fitRuntime(episode);
      takeBackApproval(episode);
      break;
    }
    case "edit_segment": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      const row = episode.segments.find((s) => s.kind === change.kind)!;
      setRow(episode, change.kind, { ...row, title: change.title, script: change.script, edited: true });
      takeBackApproval(episode);
      break;
    }
    case "edit_household": {
      const episode = stillOpen(episodeIn(state, change.episode_id));
      const { action: _, episode_id: __, ...edit } = change;
      const open = state.episodes.filter((e) => e.status !== "published");
      const before = new Map(open.map((e) => [e.id, JSON.stringify(e.segments)]));
      editHousehold(state, episode, edit, now);
      for (const e of open) if (before.get(e.id) !== JSON.stringify(e.segments)) takeBackApproval(e);
      break;
    }
  }
  return state;
}
