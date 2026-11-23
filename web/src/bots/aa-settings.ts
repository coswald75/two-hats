// AA Bot settings for the sample church. Saved in this browser only; the phone line doesn't read them yet.
import type { TeamMemberView } from "@two-hats/shared/types";

export const AA_NUMBER = "(913) 513-2698";
export const AA_STORAGE_KEY = "two-hats-aabot-settings-sample-v1";

export type GreetingStyle = "name_and_offer" | "name_only" | "plain";
export const GREETINGS: Record<GreetingStyle, { label: string; sample: string }> = {
  name_and_offer: {
    label: "First name, then offer what's coming up (live now)",
    sample: "Hey Mike. Want to hear what's coming up, look up a number or address, or get a report emailed? Press 1 for a report, or just ask.",
  },
  name_only: { label: "First name and a short hello", sample: "Hey Mike. What can I help with?" },
  plain: { label: "Plain welcome, no name", sample: "Welcome to Two Hats. What can I help with?" },
};

export const LIVE_TOPICS = [
  { id: "schedule", label: "What's coming up at church" },
  { id: "phone", label: "Phone numbers" },
  { id: "address", label: "Addresses" },
  { id: "email", label: "Email addresses" },
  { id: "birthday", label: "Birthdays and anniversaries" },
  { id: "facts", label: "Service times and church facts" },
] as const;

export const REPORT_TOPICS = ["Study and teaching questions", "Sermon questions", "Meeting prep and notes on a person", "DRIVER plans", "Summaries", "Anything longer than two sentences"];

export interface ElderSetting {
  person_id: string;
  name: string;
  phone: string;
  email: string;
  calls: boolean;
  texts: boolean;
}

export interface AaSettings {
  greeting: GreetingStyle;
  pressOne: boolean;
  live: Record<string, boolean>;
  photos: boolean;
  elders: Record<string, Pick<ElderSetting, "phone" | "email" | "calls" | "texts">>;
  updatedAt: string | null;
}

export function aaDefaults(): AaSettings {
  return {
    greeting: "name_and_offer",
    pressOne: true,
    live: Object.fromEntries(LIVE_TOPICS.map((t) => [t.id, true])),
    photos: true,
    elders: {},
    updatedAt: null,
  };
}

export function restoreAa(raw: string | null): AaSettings {
  const base = aaDefaults();
  if (!raw) return base;
  try {
    const p = JSON.parse(raw) as Partial<AaSettings>;
    if (p.greeting && p.greeting in GREETINGS) base.greeting = p.greeting;
    if (typeof p.pressOne === "boolean") base.pressOne = p.pressOne;
    if (typeof p.photos === "boolean") base.photos = p.photos;
    for (const t of LIVE_TOPICS) if (typeof p.live?.[t.id] === "boolean") base.live[t.id] = p.live[t.id]!;
    if (p.elders && typeof p.elders === "object") base.elders = p.elders;
    base.updatedAt = typeof p.updatedAt === "string" ? p.updatedAt : null;
  } catch {
    // Start over from the defaults.
  }
  return base;
}

/** The sample church's men, with made-up 555 numbers and example.org addresses. Never real people. */
export function sampleElders(team: TeamMemberView[], saved: AaSettings["elders"]): ElderSetting[] {
  return team.map((man, i) => {
    const first = man.name.split(" ")[0]?.toLowerCase().replace(/[^a-z]/g, "") || "pastor";
    const mine = saved[man.person_id];
    return {
      person_id: man.person_id,
      name: man.name,
      phone: mine?.phone ?? `(913) 555-01${String(10 + i).padStart(2, "0")}`,
      email: mine?.email ?? `${first}@example.org`,
      calls: mine?.calls ?? true,
      texts: mine?.texts ?? true,
    };
  });
}
