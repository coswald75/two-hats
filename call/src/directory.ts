// Sample callers for the phone line. Names and ids come from the shared mock seed
// (Grace Fellowship). Phones are the reserved 555-01xx numbers in supabase/seed/demo.sql.
// Meetings are sample rows kept here because the mock store has no calendar yet.
// Every person and every meeting is fake.
import { DEMO_LEADER_ID, seedDemo } from "../../packages/shared/src/seed.ts";
import { localDate } from "../../packages/shared/src/views.ts";

const HOUR = 3_600_000;

const DAVE = "00000000-0000-4000-8000-000000000011";
const MIKE = "00000000-0000-4000-8000-000000000012";
const BEN = "00000000-0000-4000-8000-000000000013";
const TOM = "00000000-0000-4000-8000-000000000014";

/** Phones from supabase/seed/demo.sql, keyed by person id. */
export const SAMPLE_PHONES: Record<string, string> = {
  [DEMO_LEADER_ID]: "+19135550100",
  [DAVE]: "+19135550101",
  [MIKE]: "+19135550102",
  [BEN]: "+19135550103",
  [TOM]: "+19135550104",
};

const MEETINGS: Record<string, { inHours: number; withId: string; topic: string }> = {
  [DEMO_LEADER_ID]: { inHours: 26, withId: DAVE, topic: "the men this week and Saturday setup" },
  [DAVE]: { inHours: 20, withId: MIKE, topic: "the job site and how he is holding up" },
  [MIKE]: { inHours: 30, withId: BEN, topic: "prayer before the work week" },
  [BEN]: { inHours: 18, withId: TOM, topic: "who is bringing breakfast" },
  [TOM]: { inHours: 48, withId: DEMO_LEADER_ID, topic: "his study and the next assignment" },
};

export interface SpokenMeeting {
  withName: string;
  whenSpoken: string;
  topic: string;
}

export interface Caller {
  id: string;
  name: string;
  firstName: string;
  role: "leader" | "member";
  /** False when the number was not on the sample list and we fell back to the demo leader. */
  matched: boolean;
  churchName: string;
  meeting: SpokenMeeting | null;
}

export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : "";
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

/** A short spoken time in the church's zone: "tomorrow at 8:00 AM". */
export function speakWhen(when: Date, now: Date, timezone: string): string {
  const date = localDate(when, timezone);
  const today = localDate(now, timezone);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" })
    .format(when)
    .replace(/\u202f/g, " ")
    .replace(/\u00a0/g, " ");
  if (date === today) return `today at ${time}`;
  if (date === addDays(today, 1)) return `tomorrow at ${time}`;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long" }).format(when);
  return `${weekday} at ${time}`;
}

function fullName(first: string, last: string): string {
  return `${first} ${last}`.trim();
}

export interface SamplePerson {
  id: string;
  firstName: string;
  lastName: string;
  role: "leader" | "member";
  phone: string;
  meeting: SpokenMeeting | null;
  churchName: string;
}

/** The sample church's people, with a phone and one upcoming meeting each. */
export function samplePeople(now: Date): SamplePerson[] {
  const db = seedDemo(now.getTime());
  const nameOf = (id: string) => {
    const person = db.people.find((p) => p.id === id);
    return person ? fullName(person.first_name, person.last_name) : "a brother";
  };
  return db.people.map((person) => {
    const plan = MEETINGS[person.id];
    const meeting = plan
      ? {
          withName: nameOf(plan.withId),
          whenSpoken: speakWhen(new Date(now.getTime() + plan.inHours * HOUR), now, db.church.timezone),
          topic: plan.topic,
        }
      : null;
    return {
      id: person.id,
      firstName: person.first_name,
      lastName: person.last_name,
      role: person.role === "leader" ? "leader" : "member",
      phone: SAMPLE_PHONES[person.id] ?? "",
      meeting,
      churchName: db.church.name,
    };
  });
}

/** Match the caller to a sample person, or the demo leader when the number is unknown. */
export function identifyCaller(from: string | null, now: Date): Caller {
  const people = samplePeople(now);
  const phone = normalizePhone(from ?? "");
  const matched = people.find((person) => person.phone && person.phone === phone);
  const person = matched ?? people.find((p) => p.id === DEMO_LEADER_ID) ?? people[0];
  if (!person) {
    return {
      id: DEMO_LEADER_ID,
      name: "Sam Whitfield",
      firstName: "Sam",
      role: "leader",
      matched: false,
      churchName: "Grace Fellowship (sample)",
      meeting: null,
    };
  }
  return {
    id: person.id,
    name: fullName(person.firstName, person.lastName),
    firstName: person.firstName,
    role: person.role,
    matched: Boolean(matched),
    churchName: person.churchName,
    meeting: person.meeting,
  };
}

export function meetingSentence(meeting: SpokenMeeting | null): string {
  if (!meeting) return "You have no upcoming meeting on the sample calendar.";
  return `Your next meeting is with ${meeting.withName}, ${meeting.whenSpoken}, about ${meeting.topic}.`;
}
