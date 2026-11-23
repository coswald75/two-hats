// AA Bot copy and helpers for the dashboard. The settings themselves live per church on the server.
import type { ElderRow, GreetingStyle, LiveTopic } from "@two-hats/shared/bot-settings";
import type { TeamMemberView } from "@two-hats/shared/types";

export const AA_NUMBER = "(913) 513-2698";

export const GREETINGS: Record<GreetingStyle, { label: string; sample: string }> = {
  name_and_offer: {
    label: "First name, then offer what's coming up (the default)",
    sample: "Hey Mike. Want to hear what's coming up, look up a number or address, or get a report emailed?",
  },
  name_only: { label: "First name and a short hello", sample: "Hey Mike. What can I help with?" },
  plain: { label: "Plain welcome, no name", sample: "Welcome to Two Hats. What can I help with?" },
};

export const LIVE_TOPICS: { id: LiveTopic; label: string }[] = [
  { id: "schedule", label: "What's coming up at church" },
  { id: "phone", label: "Phone numbers" },
  { id: "address", label: "Addresses" },
  { id: "email", label: "Email addresses" },
  { id: "birthday", label: "Birthdays and anniversaries" },
  { id: "facts", label: "Service times and church facts" },
];

export const REPORT_TOPICS = ["Study and teaching questions", "Sermon questions", "Meeting prep and notes on a person", "DRIVER plans", "Summaries", "Anything longer than two sentences"];

/** +19135550110 as (913) 555-0110. Anything else is shown as stored. */
export function showPhone(phone: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}

/** The sample church's men, with made-up 555 numbers and example.org addresses. Never real people. */
export function sampleElders(team: TeamMemberView[]): ElderRow[] {
  return team.map((man, i) => {
    const first = man.name.split(" ")[0]?.toLowerCase().replace(/[^a-z]/g, "") || "pastor";
    return { person_id: man.person_id, name: man.name, phone: `+1913555${String(110 + i).padStart(4, "0")}`, email: `${first}@example.org`, calls: true, texts: true };
  });
}
