// The Elder Household Prayer row: each episode prays for one elder's home, in rotation by overall episode
// number. Every person here is made up. A field is only spoken while it's current: a stale or empty one
// gets the area's general prayer, which assumes nothing about his home, so nothing is ever invented.
import type { PlannedSegment } from "./planner-content.ts";

export const FOCUS_AREA_KEYS = ["marriage_children", "health", "work", "extended_family", "neighbors", "provision_rest", "ministry_load", "thanksgiving"] as const;
export type FocusArea = (typeof FOCUS_AREA_KEYS)[number];

/** The spec's rotating set, in order. A prompt and a general prayer can't assume a wife, a child or a job. */
export const FOCUS_AREAS: { area: FocusArea; label: string; prompt: (first: string) => string; general: string }[] = [
  { area: "marriage_children", label: "Marriage and children", prompt: (first) => `Let's pray for ${first}'s home.`, general: "Father, make this home a place of love and honesty, and bless those who live in it." },
  { area: "health", label: "Health", prompt: (first) => `Let's pray for ${first}'s health, and for the health of those closest to him.`, general: "Lord, give them strength for each day, and healing wherever it's needed." },
  { area: "work", label: "Work", prompt: (first) => `Let's pray for ${first}'s work.`, general: "Father, give him integrity and a faithful witness among those he works with, and steady him under the pressure of serving in two places." },
  { area: "extended_family", label: "Extended family", prompt: (first) => `Let's pray for ${first}'s wider family.`, general: "Lord, be near to those he loves beyond his own doorstep, including any who don't yet know you, and show him how to serve them." },
  { area: "neighbors", label: "Neighbors and friends", prompt: (first) => `Let's pray for ${first}'s neighbors and friends.`, general: "Father, open his door to the people you've put around him, and make him a true friend to those he's reaching." },
  { area: "provision_rest", label: "Finances, home and rest", prompt: (first) => `Let's pray for provision and rest in ${first}'s home.`, general: "Father, provide what this household needs, and give them real rest." },
  { area: "ministry_load", label: "Ministry load and two hats", prompt: (first) => `Let's pray for the load ${first} carries in ministry.`, general: "Lord, steady him under the work of shepherding, and give him wisdom to keep the boundary between the two hats he wears." },
  { area: "thanksgiving", label: "Thanksgiving", prompt: (first) => `Let's give thanks for God's grace in ${first}.`, general: "Father, we thank you for the grace you're at work on in this man, more of it than we've seen." },
];

/** A detail older than this is treated as out of date. */
export const STALE_AFTER_DAYS = 90;

export interface HouseholdDetail {
  /** Finishes the sentence "you know this about their home:", or for Thanksgiving, "we thank you:". */
  detail: string;
  /** The date someone last confirmed it. */
  as_of: string;
}

export interface HouseholdChild {
  name: string;
  /** Used for the child's age on the air date, so the prayer fits the age. */
  born: string;
  as_of: string;
  request?: HouseholdDetail;
}

export interface ElderProfile {
  person: string;
  short_name: string;
  wife?: { name: string; as_of: string };
  children?: HouseholdChild[];
  areas: Partial<Record<FocusArea, HouseholdDetail>>;
}

/** Sample households, all made up: one current, one mixed, one out of date, one empty and one with blanks. */
export const ELDER_PROFILES: ElderProfile[] = [
  {
    person: "Aaron Whitfield",
    short_name: "Aaron W.",
    wife: { name: "Hannah", as_of: "2026-10-12" },
    children: [
      { name: "Eli", born: "2012-04-09", as_of: "2026-10-12" },
      { name: "Micah", born: "2019-08-21", as_of: "2026-10-12", request: { detail: "Micah has just started at a new school", as_of: "2026-10-12" } },
    ],
    areas: {
      marriage_children: { detail: "Aaron and Hannah are looking ahead to twenty-five years together this spring", as_of: "2026-10-12" },
      health: { detail: "Aaron is rebuilding his strength after a back injury", as_of: "2026-10-12" },
      work: { detail: "Aaron's shop is in its busiest season", as_of: "2026-10-12" },
      extended_family: { detail: "Aaron's father is moving closer to them this winter", as_of: "2026-09-20" },
      neighbors: { detail: "they've begun having new neighbors over on Fridays", as_of: "2026-09-20" },
      provision_rest: { detail: "they're saving toward a new roof before winter", as_of: "2026-10-12" },
      ministry_load: { detail: "Aaron has asked for wisdom about his Tuesday class while the shop is busy", as_of: "2026-10-12" },
      thanksgiving: { detail: "Aaron is reading slowly through Isaiah this fall", as_of: "2026-09-20" },
    },
  },
  {
    person: "Simon Prescott",
    short_name: "Simon P.",
    wife: { name: "Ruth", as_of: "2026-10-01" },
    children: [{ name: "Naomi", born: "2005-02-14", as_of: "2026-10-01", request: { detail: "their daughter was waiting to hear from a nursing program", as_of: "2025-11-15" } }],
    areas: {
      marriage_children: { detail: "Simon and Ruth are hosting a young couple for dinner each month", as_of: "2026-10-01" },
      health: { detail: "Ruth is sleeping better after a hard summer", as_of: "2026-09-28" },
      work: { detail: "Simon was changing roles at the county office", as_of: "2026-01-10" },
      extended_family: { detail: "Simon's sister was between jobs", as_of: "2025-12-01" },
      neighbors: { detail: "Simon has been walking with a neighbor who is newly widowed", as_of: "2026-09-28" },
      provision_rest: { detail: "the Prescotts are replacing a failing furnace", as_of: "2026-10-01" },
    },
  },
  {
    person: "Caleb Ostrander",
    short_name: "Caleb O.",
    wife: { name: "Dana", as_of: "2025-03-01" },
    children: [
      { name: "Jonah", born: "2014-06-02", as_of: "2025-08-15" },
      { name: "Levi", born: "2014-06-02", as_of: "2025-08-15" },
    ],
    areas: {
      marriage_children: { detail: "Caleb and Dana were planning a move across town", as_of: "2025-03-01" },
      work: { detail: "Caleb's crew was short two men", as_of: "2025-06-20" },
      ministry_load: { detail: "Caleb was leading two home groups at once", as_of: "2025-06-20" },
      thanksgiving: { detail: "Caleb's twins had started asking him about the faith", as_of: "2025-08-15" },
    },
  },
  { person: "Nathan Greer", short_name: "Nathan G.", areas: {} },
  {
    person: "Isaac Holt",
    short_name: "Isaac H.",
    wife: { name: "   ", as_of: "2026-10-20" },
    children: [{ name: "", born: "2015-01-01", as_of: "2026-10-20" }],
    areas: {
      marriage_children: { detail: "   ", as_of: "2026-10-20" },
      work: { detail: "Isaac is training a new apprentice", as_of: "2026-10-20" },
      thanksgiving: { detail: "Isaac has asked for prayer to be steady in the mornings", as_of: "not a date" },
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
 * The size alternates 3 and 4 with a man's turns, so his two turns in a row can't be the same combination,
 * with no history to keep. Thanksgiving, when it's drawn, comes last.
 */
export function focusAreasFor(episodeNumber: number, turn: number) {
  const size = 3 + (turn % 2);
  const start = ((episodeNumber - 1) * 3) % FOCUS_AREAS.length;
  const window = Array.from({ length: size }, (_, i) => FOCUS_AREAS[(start + i) % FOCUS_AREAS.length]!);
  return window.filter((a) => a.area !== "thanksgiving").concat(window.filter((a) => a.area === "thanksgiving"));
}

/** The detail to pray from, if it has words in it and a known date that isn't too old on the given day. */
export function currentDetail(entry: HouseholdDetail | undefined, onDate: number) {
  const detail = entry?.detail.trim();
  if (!entry || !detail) return null;
  const asOf = Date.parse(entry.as_of);
  if (Number.isNaN(asOf) || onDate - asOf > STALE_AFTER_DAYS * 86_400_000) return null;
  return detail;
}

/** The whole years old a child is on the given day, or null without a usable birth date. */
export function ageOn(born: string, onDate: number) {
  const birth = new Date(born);
  if (Number.isNaN(birth.getTime())) return null;
  const on = new Date(onDate);
  const hadBirthday = on.getUTCMonth() > birth.getUTCMonth() || (on.getUTCMonth() === birth.getUTCMonth() && on.getUTCDate() >= birth.getUTCDate());
  const age = on.getUTCFullYear() - birth.getUTCFullYear() - (hadBirthday ? 0 : 1);
  return age < 0 ? null : age;
}

/** A child's prayer, shaped by age around faith, school and friendships. */
export function childPrayer(name: string, age: number | null) {
  if (age === null) return `For ${name}: Father, draw ${name} close to you, and keep ${name} in your care.`;
  if (age < 5) return `For ${name}${age >= 1 ? `, who's ${age}` : ""}: Lord, keep ${name} safe, and let ${name} grow up hearing about you.`;
  if (age < 13) return `For ${name}, who's ${age}: Father, give ${name} a real faith, steady work at school, and good friends.`;
  if (age < 18) return `For ${name}, who's ${age}: Father, make this faith ${name}'s own, and give wisdom at school and in choosing friends.`;
  return `For ${name}, who's ${age}: Father, keep ${name} walking with you, and give wisdom for this season and friends who point to you.`;
}

const asRequest = (detail: string) => `Father, you know this about their home: ${detail}. Meet them there, and give them what they need.`;

interface CurrentHousehold {
  wife: string | null;
  children: { name: string; born: string; age: number | null; request: string | null }[];
}

function currentHousehold(elder: ElderProfile, onDate: number): CurrentHousehold {
  return {
    wife: elder.wife ? currentDetail({ detail: elder.wife.name, as_of: elder.wife.as_of }, onDate) : null,
    children: (elder.children ?? []).flatMap((child) => {
      const name = currentDetail({ detail: child.name, as_of: child.as_of }, onDate);
      return name ? [{ name, born: child.born, age: ageOn(child.born, onDate), request: currentDetail(child.request, onDate) }] : [];
    }),
  };
}

/** Who the prayer names at the start, as far as the profile is current. */
function familyPhrase(person: string, { wife, children }: CurrentHousehold) {
  const kids = children.map((c) => c.name);
  if (wife && kids.length > 1) return `${person}'s family: ${wife} and the children`;
  if (wife && kids.length === 1) return `${person}'s family: ${wife} and ${kids[0]}`;
  if (wife) return `${person} and ${wife}`;
  if (kids.length > 1) return `${person} and his children`;
  if (kids.length === 1) return `${person} and ${kids[0]}`;
  return `${person} and his household`;
}

/** Marriage and children: the wife, then each child by name, each with its own silence. Empty, it's one general prayer. */
function homePrayers(first: string, { wife, children }: CurrentHousehold, marriage: string | null, general: string, prompt: string) {
  const prayers: string[] = [];
  if (wife) prayers.push(`Now for ${wife}. ${marriage ? asRequest(marriage) : `Father, bless ${wife}, and strengthen this marriage.`}`);
  else if (marriage) prayers.push(`${prompt} ${asRequest(marriage)}`);
  if (children.length > 0) {
    const lines = children.map((c) => `${childPrayer(c.name, c.age)}${c.request ? ` ${asRequest(c.request)}` : ""}`);
    prayers.push(`${children.length > 1 ? `Now for each of ${first}'s children by name.` : `Now for ${first}'s child.`} ${lines.join(" ")}`);
  }
  return prayers.length > 0 ? prayers : [`${prompt} ${general}`];
}

/** About a minute or a little more of silence in all, however many there are. */
const pauseFor = (silences: number) => (silences <= 3 ? 20 : 15);

/** What the row's editor shows. An out-of-date value's words stay on the server, and only its date comes along. */
export interface HouseholdView {
  person: string;
  wife: string;
  children: { name: string; born: string }[];
  fields: { area: FocusArea; label: string; detail: string; as_of: string | null; state: "current" | "stale" | "empty" }[];
}

export function elderPrayerSegment(episodeNumber: number, airAt: string, profiles = ELDER_PROFILES): PlannedSegment {
  const elder = elderForEpisode(episodeNumber, profiles);
  const first = elder.person.split(" ")[0]!;
  const areas = focusAreasFor(episodeNumber, turnOf(episodeNumber, profiles.length));
  const onDate = Date.parse(airAt);
  const household = currentHousehold(elder, onDate);
  const prayers = areas.flatMap(({ area, prompt, general }) => {
    const detail = currentDetail(elder.areas[area], onDate);
    if (area === "marriage_children") return homePrayers(first, household, detail, general, prompt(first));
    if (!detail) return [`${prompt(first)} ${general}`];
    return [`${prompt(first)} ${area === "thanksgiving" ? `Father, we thank you: ${detail}.` : asRequest(detail)}`];
  });
  const seconds = pauseFor(prayers.length);
  return {
    kind: "elder_prayer",
    label: "Elder Household Prayer",
    title: `${elder.short_name} and his household`,
    chips: areas.map((a) => a.label),
    minutes: 3,
    pauses_seconds: prayers.map(() => seconds),
    script: [
      `Today we pray for ${familyPhrase(elder.person, household)}. We thank God for them, and we celebrate the evidence of grace we see in them. I'll name each thing, and then we'll leave a little quiet so you can pray too.`,
      ...prayers.flatMap((prayer) => [prayer, `[Silence: ${seconds} seconds]`]),
      `Father, we give you thanks for ${first} and for this household. Keep them in your care, and make us men who keep praying for those who lead us. Amen.`,
    ].join("\n\n"),
    household: {
      person: elder.person,
      wife: household.wife ?? "",
      children: household.children.map(({ name, born }) => ({ name, born })),
      fields: areas.map(({ area, label }) => {
        const entry = elder.areas[area];
        const detail = currentDetail(entry, onDate);
        const blank = !entry?.detail.trim();
        return { area, label, detail: detail ?? "", as_of: blank ? null : entry!.as_of, state: detail ? "current" : blank ? "empty" : "stale" };
      }),
    },
  };
}

export interface HouseholdEdit {
  wife?: string;
  children?: { name: string; born: string }[];
  details?: { area: FocusArea; detail: string }[];
}

/** A profile with the leader's changes, each dated today. Only what they changed gets a new "as of". */
export function editedProfile(profile: ElderProfile, edit: HouseholdEdit, today: string): ElderProfile {
  const next: ElderProfile = structuredClone(profile);
  if (edit.wife !== undefined) next.wife = { name: edit.wife, as_of: today };
  if (edit.children) {
    next.children = edit.children.map((child) => {
      const request = profile.children?.find((c) => c.name === child.name)?.request;
      return { ...child, as_of: today, ...(request ? { request } : {}) };
    });
  }
  for (const { area, detail } of edit.details ?? []) next.areas[area] = { detail, as_of: today };
  return next;
}
