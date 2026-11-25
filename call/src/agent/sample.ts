// Sample church facts for when Supabase is not configured or the tables are not there yet.
// Every person here is already in the fake seed. Nothing in this file is a real phone number
// beyond the 555 numbers the voice line already uses.
import { ageOn, currentDetail, type ElderProfile } from "../../../packages/shared/src/elder-prayer.ts";
import { DEMO_HOUSEHOLD } from "../../../packages/shared/src/man.ts";
import { MOCK_NEEDS, shareableNeeds } from "../../../packages/shared/src/planner-content.ts";
import { DEMO_CHURCH_ID, DEMO_LEADER_ID, seedDemo } from "../../../packages/shared/src/seed.ts";
import { meetingSentence, normalizePhone, samplePeople } from "../directory.ts";
import { speakDate } from "./speak.ts";
import type { CallerRecord, PersonBrief, PrayerNeed, TeachingHit } from "./types.ts";

const EMAILS: Record<string, string> = {
  [DEMO_LEADER_ID]: "sam@example.com",
  "00000000-0000-4000-8000-000000000011": "dave@example.com",
  "00000000-0000-4000-8000-000000000012": "mike@example.com",
  "00000000-0000-4000-8000-000000000013": "ben@example.com",
  "00000000-0000-4000-8000-000000000014": "tom@example.com",
};

/** Lines already spoken in the sample week, kept here so the phone can say them without the archive. */
const NOTES: Record<string, { family?: string; anniversary?: string; prayer?: string; birthday?: string }> = {
  "00000000-0000-4000-8000-000000000011": {
    birthday: "The sample week says Dave Turner turns fifty-one.",
    prayer: "Steady joy in his work.",
  },
  "00000000-0000-4000-8000-000000000012": {
    prayer: "The sample prayer gives thanks for Mike and for every man who serves where no one is looking.",
  },
  "00000000-0000-4000-8000-000000000013": {
    family: "His wife is Grace.",
    anniversary: "The sample week marks twenty years of marriage for Ben and Grace.",
    prayer: "Strength as he prepares to preach.",
  },
  "00000000-0000-4000-8000-000000000014": {
    prayer: "Thank God for him, and ask for steady joy in his work.",
  },
};

function teamsFor(personId: string, now: Date): string[] {
  const db = seedDemo(now.getTime());
  return db.teams.filter((team) => team.person_ids.includes(personId)).map((team) => team.name);
}

function householdBrief(profile: ElderProfile, now: Date): Pick<PersonBrief, "family" | "kids" | "prayerNeed" | "lastContact"> {
  const on = now.getTime();
  const wife = profile.wife?.name.trim() && currentDetail({ detail: profile.wife.name, as_of: profile.wife.as_of }, on) ? profile.wife.name.trim() : "";
  const kids = (profile.children ?? [])
    .filter((child) => child.name.trim() && currentDetail({ detail: child.name, as_of: child.as_of }, on))
    .map((child) => {
      const age = ageOn(child.born, on);
      return age == null ? child.name.trim() : `${child.name.trim()}, ${age}`;
    });
  const dates = [profile.wife?.as_of, ...(profile.children ?? []).map((child) => child.as_of), ...Object.values(profile.areas).map((area) => area?.as_of)].filter(
    (value): value is string => Boolean(value && speakDate(value)),
  );
  const latest = dates.sort().at(-1) ?? null;
  const thanks = currentDetail(profile.areas.thanksgiving, on);
  const work = currentDetail(profile.areas.work, on);
  return {
    family: [wife ? `His wife is ${wife}.` : "", work ? work.charAt(0).toUpperCase() + work.slice(1) + "." : ""].filter(Boolean).join(" ") || null,
    kids: kids.length ? kids.join("; ") : null,
    prayerNeed: thanks,
    lastContact: speakDate(latest),
  };
}

export function sampleCaller(phone: string, now: Date): CallerRecord | null {
  const normalized = normalizePhone(phone);
  const person = samplePeople(now).find((row) => row.phone === normalized);
  if (!person) return null;
  return {
    known: true,
    personId: person.id,
    churchId: DEMO_CHURCH_ID,
    churchName: person.churchName,
    name: `${person.firstName} ${person.lastName}`.trim(),
    firstName: person.firstName,
    email: EMAILS[person.id] ?? null,
    pinHash: null,
    upcoming: person.meeting ? meetingSentence(person.meeting) : null,
    smsWelcomeSentAt: null,
  };
}

export function samplePeopleBriefs(now: Date): PersonBrief[] {
  return samplePeople(now).map((person) => {
    const notes = NOTES[person.id] ?? {};
    const home = person.id === "00000000-0000-4000-8000-000000000011" ? householdBrief(DEMO_HOUSEHOLD, now) : null;
    return {
      name: `${person.firstName} ${person.lastName}`.trim(),
      role: person.role,
      teams: teamsFor(person.id, now),
      family: home?.family ?? notes.family ?? null,
      birthday: notes.birthday ?? null,
      anniversary: notes.anniversary ?? null,
      kids: home?.kids ?? null,
      lastContact: home?.lastContact ?? null,
      nextFollowUp: person.meeting ? meetingSentence(person.meeting) : null,
      prayerNeed: notes.prayer ?? home?.prayerNeed ?? null,
    };
  });
}

export function sampleLookup(name: string, now: Date): PersonBrief | null {
  const needle = name.trim().toLowerCase();
  if (needle.length < 2) return null;
  return samplePeopleBriefs(now).find((person) => person.name.toLowerCase().includes(needle) || needle.includes(person.name.toLowerCase())) ?? null;
}

export function samplePrayer(now: Date): PrayerNeed[] {
  const fromMen = samplePeopleBriefs(now)
    .filter((person) => person.prayerNeed)
    .map((person) => ({ name: person.name, need: person.prayerNeed! }));
  const shared = shareableNeeds(MOCK_NEEDS).map((need) => ({ name: need.person, need: `${need.person} ${need.need}.` }));
  return [...fromMen, ...shared];
}

export function sampleTeaching(): TeachingHit[] {
  return [
    {
      kind: "sample",
      title: "The Lord is my shepherd",
      author: null,
      date: null,
      excerpt: "Sample church devotional, not the live sermon archive. Read Psalm 23 slowly before work. Where do you need to be led this week?",
    },
  ];
}

/** Used when a test or a caller record needs a PIN without putting digits in the database seed. */
export function sampleCallerWithPin(base: CallerRecord, pinHash: string): CallerRecord {
  return { ...base, pinHash };
}
