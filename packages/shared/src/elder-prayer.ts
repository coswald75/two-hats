// The Elder Household Prayer row: each episode prays for one elder's home, in rotation by overall episode
// number. Every person here is made up. A detail is only spoken while it's current: a stale or empty one
// gets the area's general prayer, which assumes nothing about his home, so nothing is ever invented.
import type { PlannedSegment } from "./planner-content.ts";

export type FocusArea = "marriage" | "children" | "work" | "health" | "walk" | "family" | "neighbors";

/** The rotating set, in order. A sample list: its areas and order may need matching to the written spec. */
export const FOCUS_AREAS: { area: FocusArea; label: string; general: string }[] = [
  { area: "marriage", label: "Marriage and home", general: "Father, make this home a place of love and honesty, and keep peace within its walls." },
  { area: "children", label: "The next generation", general: "Lord, bless the young people this man has influence over, and make him faithful to them." },
  { area: "work", label: "Work and provision", general: "Father, give him integrity in his work, and provide what this household needs." },
  { area: "health", label: "Health and rest", general: "Lord, give strength for each day and real rest at the end of it." },
  { area: "walk", label: "His walk with God", general: "Father, keep him close to you, feeding on your word, and not only working for you." },
  { area: "family", label: "Extended family", general: "Lord, be near to those he loves beyond his own doorstep, and show him how to serve them." },
  { area: "neighbors", label: "Friends and neighbors", general: "Father, give him true friends, and open his door to the people you've put around him." },
];

/** A detail older than this is treated as out of date. */
export const STALE_AFTER_DAYS = 90;

export interface HouseholdDetail {
  /** Finishes the sentence "you know this about their home:". */
  detail: string;
  /** The date someone last confirmed it. */
  as_of: string;
}

export interface ElderProfile {
  person: string;
  short_name: string;
  areas: Partial<Record<FocusArea, HouseholdDetail>>;
}

/** Sample households, all made up: one current, one mixed, one out of date, one empty and one with blanks. */
export const ELDER_PROFILES: ElderProfile[] = [
  {
    person: "Aaron Whitfield",
    short_name: "Aaron W.",
    areas: {
      marriage: { detail: "Aaron and Hannah are looking ahead to twenty-five years together this spring", as_of: "2026-10-12" },
      children: { detail: "their youngest has just started at a new school", as_of: "2026-10-12" },
      work: { detail: "Aaron's shop is in its busiest season", as_of: "2026-10-12" },
      health: { detail: "Aaron is rebuilding his strength after a back injury", as_of: "2026-10-12" },
      walk: { detail: "Aaron is reading slowly through Isaiah this fall", as_of: "2026-09-20" },
      family: { detail: "Aaron's father is moving closer to them this winter", as_of: "2026-09-20" },
      neighbors: { detail: "they've begun having new neighbors over on Fridays", as_of: "2026-09-20" },
    },
  },
  {
    person: "Simon Prescott",
    short_name: "Simon P.",
    areas: {
      marriage: { detail: "Simon and Ruth are hosting a young couple for dinner each month", as_of: "2026-10-01" },
      children: { detail: "their daughter was waiting to hear from a nursing program", as_of: "2025-11-15" },
      work: { detail: "Simon was changing roles at the county office", as_of: "2026-01-10" },
      health: { detail: "Ruth is sleeping better after a hard summer", as_of: "2026-09-28" },
    },
  },
  {
    person: "Caleb Ostrander",
    short_name: "Caleb O.",
    areas: {
      marriage: { detail: "Caleb and Dana were planning a move across town", as_of: "2025-03-01" },
      children: { detail: "their twins were starting middle school", as_of: "2025-08-15" },
      work: { detail: "Caleb's crew was short two men", as_of: "2025-06-20" },
    },
  },
  { person: "Nathan Greer", short_name: "Nathan G.", areas: {} },
  {
    person: "Isaac Holt",
    short_name: "Isaac H.",
    areas: {
      marriage: { detail: "   ", as_of: "2026-10-20" },
      children: { detail: "", as_of: "2026-10-20" },
      work: { detail: "Isaac is training a new apprentice", as_of: "2026-10-20" },
      walk: { detail: "Isaac has asked for prayer to be steady in the mornings", as_of: "not a date" },
    },
  },
];

/** Which turn this is for its elder, counted across the series. */
const turnOf = (episodeNumber: number, elders: number) => Math.floor((episodeNumber - 1) / elders);

export function elderForEpisode(episodeNumber: number, profiles = ELDER_PROFILES) {
  return profiles[(episodeNumber - 1) % profiles.length]!;
}

/**
 * An episode's areas: a window of the set that moves with each episode, so the days of a week differ.
 * The size alternates 3 and 4 with a man's turns, so his two turns in a row can't be the same combination.
 */
export function focusAreasFor(episodeNumber: number, turn: number) {
  const size = 3 + (turn % 2);
  const start = ((episodeNumber - 1) * 3) % FOCUS_AREAS.length;
  return Array.from({ length: size }, (_, i) => FOCUS_AREAS[(start + i) % FOCUS_AREAS.length]!);
}

/** The detail to pray from, if it has words in it and a known date that isn't too old on the given day. */
export function currentDetail(entry: HouseholdDetail | undefined, onDate: number) {
  const detail = entry?.detail.trim();
  if (!entry || !detail) return null;
  const asOf = Date.parse(entry.as_of);
  if (Number.isNaN(asOf) || onDate - asOf > STALE_AFTER_DAYS * 86_400_000) return null;
  return detail;
}

/** About a minute of silence in all, whether it's three areas or four. */
const pauseFor = (areas: number) => (areas === 3 ? 20 : 15);

export function elderPrayerSegment(episodeNumber: number, airAt: string, profiles = ELDER_PROFILES): PlannedSegment {
  const elder = elderForEpisode(episodeNumber, profiles);
  const areas = focusAreasFor(episodeNumber, turnOf(episodeNumber, profiles.length));
  const seconds = pauseFor(areas.length);
  const onDate = Date.parse(airAt);
  const prayers = areas.flatMap(({ area, label, general }) => {
    const detail = currentDetail(elder.areas[area], onDate);
    const prayer = detail ? `Father, you know this about their home: ${detail}. Meet them there, and give them what they need.` : general;
    return [`${label}. ${prayer}`, `[Silence: ${seconds} seconds]`];
  });
  return {
    kind: "elder_prayer",
    label: "Elder Household Prayer",
    title: `${elder.short_name} and his household`,
    chips: areas.map((a) => a.label),
    minutes: 3,
    pauses_seconds: areas.map(() => seconds),
    script: [
      `Now let's stop to pray for the home of one of our elders. Today that's ${elder.person} and his household. I'll name each thing, and then we'll leave a little quiet so you can pray too.`,
      ...prayers,
      "Father, keep this household in your care, and make us men who keep praying for those who lead us. Amen.",
    ].join("\n\n"),
  };
}
