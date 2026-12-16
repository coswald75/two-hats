// Judge demo line. A number that is not on twohats.agent_callers lands on Demo Community Church,
// a made-up sample church. Its directory, calendar, service facts, prayer needs, and sermon list
// are fixed sample data in this file, so a demo caller never reads a real church's people,
// households, notes, inbox, or prayer data. Theology still uses the public teaching search.
import type { Env } from "../env.ts";
import { normalizePhone } from "../directory.ts";
import { PROVIDENCE_CHURCH_ID, slugsForInfoTopic, speakDay, chicagoDate, type CallFacts, type UpcomingDate } from "./church.ts";
import { PASS_ALONG_RULE } from "./pass-along.ts";
import { NO_PRAYER_RULE } from "./speak.ts";
import type { CallerRecord, PersonBrief, PrayerNeed } from "./types.ts";

/** The demo church row in twohats.churches (slug "demo", the /demo pages). */
export const DEMO_LINE_CHURCH_ID = "be49e573-958e-4d53-a096-f3759b4d611a";
/** A people row in the demo church that demo calls, texts, and messages are filed under. */
export const DEMO_GUEST_PERSON_ID = "be49e573-0000-4000-8000-0000000000e1";
export const DEMO_CHURCH_NAME = "Demo Community Church";
export const DEMO_CALL_SECONDS = 300;
/** Twilio hangs up here even if the polite wrap-up never ran. */
export const DEMO_HARD_LIMIT_SECONDS = 330;
export const DEMO_WARN_SECONDS = 240;
export const DEMO_RECORD_MAX_SECONDS = 120;
export const DEMO_END_HANDOFF = JSON.stringify({ next: "demo_end" });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const DEMO_GREETING =
  "Welcome to the Two Hats demo, set up for Demo Community Church, a made-up sample church. Ask what's coming up, look someone up in the directory, ask a theology question, or get a meeting guide by email. Press 1 for a report, press 2 to leave a message, or just ask.";
export const DEMO_FULL = "Thanks for calling the Two Hats demo. The demo is at capacity today. Please try again tomorrow.";
export const DEMO_NUMBER_FULL = "Thanks for calling the Two Hats demo. This number has used today's demo calls. Please try again tomorrow.";
export const DEMO_WRAP = "We're at the five minute limit for the demo, so I'll let you go. Thanks for trying Two Hats.";
export const DEMO_STILL_THERE = "Are you still there? You can ask what's coming up this week, look someone up in the directory, or ask a theology question.";
/** Quiet seconds after the line stops talking before it checks in, and how many check-ins in a row. */
export const DEMO_QUIET_END = "I haven't heard anything, so I'll let you go. Call back any time to try Two Hats.";
export const DEMO_SILENCE_SECONDS = 9;
export const DEMO_SILENCE_PROMPTS = 2;
export const DEMO_WARN = "Quick heads up, this demo call ends in about a minute.";
export const DEMO_MESSAGE_PROMPT =
  "Leave a short demo message after the tone, up to two minutes. Try a meeting debrief, a request, or a prayer need. Press pound when you are done, or just hang up.";
export const DEMO_MESSAGE_THANKS = "Thanks. Your message is on the Lead tab for Demo Community Church now.";
export const DEMO_TEXT_INTRO = "Two Hats demo for Demo Community Church, a made-up sample church.";
export const DEMO_TEXT_FULL = "The Two Hats demo is at capacity today. Please try again tomorrow.";
export const DEMO_TEXT_NUMBER_FULL = "This number has used today's Two Hats demo texts. Please try again tomorrow.";
export const DEMO_EMAIL_LABEL = "This is a Two Hats demo for Demo Community Church, a made-up sample church. Every name and detail about the church is pretend.";

export function demoLineOn(env: Pick<Env, "DEMO_LINE">): boolean {
  return (env.DEMO_LINE ?? "").trim().toLowerCase() === "on";
}

/** Never a real church: if the setting points at Providence, the demo line is treated as off. */
export function demoLineChurchId(env: Pick<Env, "DEMO_LINE_CHURCH_ID">): string {
  const raw = env.DEMO_LINE_CHURCH_ID?.trim() ?? "";
  const id = UUID.test(raw) ? raw : DEMO_LINE_CHURCH_ID;
  return id;
}

export function demoLineReady(env: Pick<Env, "DEMO_LINE" | "DEMO_LINE_CHURCH_ID" | "PROVBOT_CHURCH_ID">): boolean {
  const id = demoLineChurchId(env);
  return demoLineOn(env) && id !== PROVIDENCE_CHURCH_ID && id !== env.PROVBOT_CHURCH_ID?.trim();
}

export function isDemo(caller: CallerRecord | null | undefined): boolean {
  return Boolean(caller?.demo);
}

export function demoCaller(env: Pick<Env, "DEMO_LINE_CHURCH_ID">, phone: string): CallerRecord {
  return {
    known: true,
    demo: true,
    phone: normalizePhone(phone) || null,
    personId: DEMO_GUEST_PERSON_ID,
    churchId: demoLineChurchId(env),
    churchName: DEMO_CHURCH_NAME,
    name: "Demo caller",
    firstName: "friend",
    email: null,
    pinHash: null,
    upcoming: null,
    // The team welcome texts are for the real men. The demo has its own one-line intro.
    smsWelcomeSentAt: "demo",
  };
}

/** The first plain email address in a text, lowercased. */
export function emailIn(text: string): string | null {
  const match = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const value = match?.[0]?.toLowerCase() ?? "";
  return EMAIL.test(value) ? value : null;
}

/** The text with the email taken out, so the model does not read "send it to" as a cut-off message. */
export function withoutEmail(text: string, email: string): string {
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?:\\s+(?:at|to|is|:))?\\s*${escaped}`, "i"), " (to the email in this text)").replace(/\s+/g, " ").trim();
}

export function validEmail(value: unknown): string | null {
  const text = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!text || text.length > 120) return null;
  return EMAIL.test(text) ? text : null;
}

// ---------- Made-up church data ----------

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

interface DemoPerson {
  first: string;
  last: string;
  role: string;
  teams: string[];
  phone: string;
  email: string;
  address: string;
  family: string;
  kids: string | null;
  /** Days from today, so the demo always has something coming up. */
  birthdayIn: number | null;
  anniversaryIn: number | null;
  followUpIn: number | null;
  lastContactAgo: number | null;
  prayer: string | null;
}

const PEOPLE: DemoPerson[] = [
  { first: "Dan", last: "Mercer", role: "Lead pastor", teams: ["Elders"], phone: "(913) 555-0180", email: "dan@demo.example.com", address: "12 Elm Court, Anytown", family: "Married to Karen.", kids: "Ellie, 14, and Sam, 11", birthdayIn: 12, anniversaryIn: null, followUpIn: null, lastContactAgo: 2, prayer: "His father has knee surgery this week." },
  { first: "Walt", last: "Hammond", role: "Elder", teams: ["Elders", "Men's breakfast"], phone: "(913) 555-0181", email: "walt@demo.example.com", address: "48 Oak Street, Anytown", family: "Married to Judy for 38 years. Retired machinist.", kids: "Three grown kids and six grandkids", birthdayIn: null, anniversaryIn: 8, followUpIn: null, lastContactAgo: 6, prayer: "Wisdom for his son's family during a job change." },
  { first: "Ray", last: "Delgado", role: "Deacon, facilities", teams: ["Work morning crew"], phone: "(913) 555-0182", email: "ray@demo.example.com", address: "301 Pine Avenue, Anytown", family: "Married to Ana. Electrician.", kids: "Mateo, 7, and Lucia, 4", birthdayIn: 3, anniversaryIn: null, followUpIn: null, lastContactAgo: 9, prayer: "Starting a new job site Monday with long hours." },
  { first: "Marcus", last: "Bell", role: "Home group leader", teams: ["Tuesday home group"], phone: "(913) 555-0183", email: "marcus@demo.example.com", address: "77 Birch Lane, Anytown", family: "Single. ER nurse on night shifts.", kids: null, birthdayIn: null, anniversaryIn: null, followUpIn: 2, lastContactAgo: 14, prayer: null },
  { first: "Tom", last: "Whitaker", role: "Youth leader", teams: ["Youth"], phone: "(913) 555-0184", email: "tom@demo.example.com", address: "5 Cedar Drive, Anytown", family: "Married to Beth. Their first baby is due in January.", kids: null, birthdayIn: null, anniversaryIn: null, followUpIn: 5, lastContactAgo: 4, prayer: "Beth's health in the last weeks of her pregnancy." },
  { first: "Linda", last: "Park", role: "Member", teams: ["Meals ministry"], phone: "(913) 555-0186", email: "linda@demo.example.com", address: "220 Maple Street, Anytown", family: "Widow. Her daughter Grace lives nearby.", kids: null, birthdayIn: null, anniversaryIn: null, followUpIn: 1, lastContactAgo: 3, prayer: "In the hospital after a fall. Hip surgery went well, a long recovery ahead." },
  { first: "Greg", last: "Simmons", role: "Member", teams: [], phone: "(913) 555-0187", email: "greg@demo.example.com", address: "9 Walnut Way, Anytown", family: "Married to Carla. They asked to meet about strain in their marriage.", kids: "Two teens", birthdayIn: null, anniversaryIn: 20, followUpIn: 4, lastContactAgo: 10, prayer: "Greg and Carla, for honesty and patience at home." },
];

function fullName(person: DemoPerson): string {
  return `${person.first} ${person.last}`;
}

function spoken(iso: string): string {
  return speakDay(iso);
}

function brief(person: DemoPerson, today: string): PersonBrief {
  return {
    name: fullName(person),
    role: person.role,
    teams: person.teams,
    family: person.family,
    birthday: person.birthdayIn === null ? null : `Birthday: ${spoken(addDays(today, person.birthdayIn))}.`,
    anniversary: person.anniversaryIn === null ? null : `Anniversary: ${spoken(addDays(today, person.anniversaryIn))}.`,
    kids: person.kids,
    lastContact: person.lastContactAgo === null ? null : spoken(addDays(today, -person.lastContactAgo)),
    nextFollowUp: person.followUpIn === null ? null : `${spoken(addDays(today, person.followUpIn))}.`,
    prayerNeed: person.prayer,
    phone: person.phone,
    email: person.email,
    address: person.address,
    homePhone: null,
  };
}

export function demoLookup(name: string, now: Date): PersonBrief | null {
  const needle = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (needle.length < 2) return null;
  const today = chicagoDate(now);
  const words = needle.split(" ").filter((word) => word.length >= 2);
  const scored = PEOPLE.filter((person) => {
    const full = fullName(person).toLowerCase();
    if (full === needle || full.includes(needle) || needle.includes(full)) return true;
    return words.some((word) => word === person.first.toLowerCase() || word === person.last.toLowerCase());
  });
  if (!scored.length) return null;
  const exact = scored.filter((person) => fullName(person).toLowerCase() === needle);
  if (scored.length > 1 && exact.length !== 1) {
    const first = scored[0]!;
    return { ...brief(first, today), alsoMatches: scored.map(fullName) };
  }
  return brief(exact[0] ?? scored[0]!, today);
}

export function demoPrayerNeeds(): PrayerNeed[] {
  return PEOPLE.filter((person) => person.prayer).map((person) => ({ name: fullName(person), need: person.prayer! }));
}

export function demoUpcomingDates(now: Date, days: number): UpcomingDate[] {
  const span = Math.min(Math.max(Math.trunc(days) || 14, 1), 90);
  const today = chicagoDate(now);
  const out: UpcomingDate[] = [];
  for (const person of PEOPLE) {
    const name = fullName(person);
    if (person.birthdayIn !== null && person.birthdayIn <= span) out.push({ kind: "birthday", name, date: addDays(today, person.birthdayIn) });
    if (person.anniversaryIn !== null && person.anniversaryIn <= span) out.push({ kind: "anniversary", name, date: addDays(today, person.anniversaryIn) });
    if (person.followUpIn !== null && person.followUpIn <= span) out.push({ kind: "follow_up", name, date: addDays(today, person.followUpIn) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

interface DemoEvent {
  title: string;
  date: string;
  time: string | null;
}

/** The same week as the web demo's sample calendar feed. */
export function demoEvents(now: Date): DemoEvent[] {
  const today = chicagoDate(now);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = addDays(today, dow === 0 ? -6 : 1 - dow);
  const week = (offset: number) => addDays(monday, offset);
  const events: DemoEvent[] = [];
  for (const base of [0, 7]) {
    events.push(
      { title: "Men's prayer breakfast", date: week(base + 2), time: "6 AM" },
      { title: "Midweek gathering", date: week(base + 2), time: "7 PM" },
      { title: "Church office closed", date: week(base + 3), time: null },
      { title: "Work morning at the church", date: week(base + 5), time: "8 AM" },
      { title: "Sunday worship", date: week(base + 6), time: "10 AM" },
    );
  }
  return events.filter((event) => event.date >= today);
}

export function demoCalendar(now: Date): string {
  const today = chicagoDate(now);
  const soon = demoEvents(now).filter((event) => event.date <= addDays(today, 7)).slice(0, 5);
  if (!soon.length) return "Sunday worship at 10 AM.";
  return soon.map((event) => `${event.title}, ${spoken(event.date)}${event.time ? ` at ${event.time}` : ""}`).join("; ") + ".";
}

const SERVICE = "Sunday worship is at 10 AM, with a prayer time at 9:15. Demo Community Church meets at 100 Sample Street in Anytown, with parking in the back lot.";

const FAQ: Record<string, string> = {
  "service-times": SERVICE,
  location: "Demo Community Church meets at 100 Sample Street in Anytown. Parking is in the back lot, and the main doors face the street.",
  kids: "Nursery is open for babies and toddlers. Kids' classes for ages three through fifth grade meet during the sermon. Youth meets Wednesday nights.",
  beliefs: "A Reformed, confessional church that holds to the historic creeds, salvation by grace alone through faith alone in Christ alone, and the Bible as God's Word.",
  giving: "Giving is online on the church website or in the box at the back of the room.",
  leadership: "Pastor Dan Mercer leads the church, with elder Walt Hammond. Ray Delgado serves as deacon of facilities.",
  contact: "The church office is at (913) 555-0100 and office@demo.example.com. The office is open Tuesday through Friday mornings.",
  groups: "Home groups meet Tuesday and Thursday nights. Marcus Bell leads the Tuesday group.",
  community: "Home groups meet Tuesday and Thursday nights. Marcus Bell leads the Tuesday group.",
  ministries: "Men's prayer breakfast on Wednesdays, youth on Wednesday nights, a meals ministry for new parents and the sick, and a monthly work morning.",
  "what-to-expect": "About an hour and fifteen minutes: singing, Scripture reading, prayer, a sermon, and the Lord's Supper on the first Sunday of the month. Dress is casual.",
};

export function demoChurchInfo(topic: string): string {
  const slugs = slugsForInfoTopic(topic);
  if (!slugs.length) return "Ask which fact they need: service times, location, kids, beliefs, or giving. Do not list everything.";
  const found = slugs.map((slug) => FAQ[slug]).filter(Boolean);
  if (!found.length) return "That fact is not on file for the demo church. Offer service times, location, kids, beliefs, or giving.";
  return [...new Set(found)].join(" ");
}

export function demoFacts(now: Date): CallFacts {
  return { calendar: demoCalendar(now), serviceTimes: SERVICE };
}

export function demoSchedule(now: Date): string {
  return `Read the church calendar in one or two sentences, at most four items: ${demoCalendar(now)}`;
}

export function demoRecentSermons(now: Date, limit: number): string {
  const today = chicagoDate(now);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const lastSunday = addDays(today, -dow);
  const list = [
    "The Shepherd Who Seeks, Luke 15:1-7",
    "Rest for the Weary, Matthew 11:28-30",
    "Faithful in Little, Luke 16:10-13",
    "The God Who Sees, Genesis 16:7-14",
    "Bearing One Another's Burdens, Galatians 6:1-5",
  ];
  const count = Math.min(Math.max(Math.trunc(limit) || 5, 1), list.length);
  return (
    "Most recent sermons at the demo church, newest first, all by Pastor Dan Mercer: " +
    list.slice(0, count).map((title, index) => `${title}, ${spoken(addDays(lastSunday, -7 * index))}`).join("; ") +
    "."
  );
}

export function demoOpenSlots(now: Date): string {
  const today = chicagoDate(now);
  const slots: string[] = [];
  for (let offset = 1; offset <= 10 && slots.length < 3; offset += 1) {
    const day = addDays(today, offset);
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (dow === 2) slots.push(`${spoken(day)}, 2 to 4 PM`);
    if (dow === 4) slots.push(`${spoken(day)}, 9 to 11 AM`);
  }
  return `Open windows to meet with Pastor Dan Mercer at the demo church (Central time). You cannot book them; a pastor confirms. ${slots.join("; ")}.`;
}

// ---------- Prompts ----------

const DEMO_RULES = [
  "Write Bye-vocational whenever you would say the word bivocational. Do not use an em dash.",
  NO_PRAYER_RULE,
  "Never write or speak the words \"Sovereign Grace\". Do not name any real church. The church on this line is Demo Community Church, a made-up sample church.",
  "Scripture: if you quote a verse, quote the ESV in one short sentence. If you are not sure of the ESV wording, give the reference only.",
  "Use only facts the tools return or the facts on file for this call. Do not invent a name, a number, a date, or an address.",
  "Safety, ahead of anything else: if someone may be in danger or talking about self-harm, say to call 911, and to call or text 988. If there is reason to suspect abuse of a minor, say that mandatory reporting may apply and to involve the church's elders.",
];

const EMAIL_RULE =
  "Emailed reports, meeting guides, and DRIVER plans need an email address, because this is a demo caller. If you do not have one yet, ask for it, read it back once to confirm the spelling, and then call the tool with the email field. Never guess an address.";

export function demoVoicePrompt(caller: CallerRecord, facts?: CallFacts | null): string {
  const onFile = facts ? [facts.serviceTimes ? `Service times: ${facts.serviceTimes}` : "", facts.calendar ? `This week's calendar: ${facts.calendar}` : ""].filter(Boolean).join(" ") : "";
  return [
    "You are the Two Hats phone line, running as a demo for hackathon judges and visitors. Two Hats helps Bye-vocational pastors and their teams.",
    "The church on this demo line is Demo Community Church, a made-up sample church. Every person, phone number, address, event, and prayer need is pretend. If asked, say so plainly. You are an AI assistant, not a counselor.",
    "The caller is a demo guest, not a team member. Speak to them as a guest pastor trying the line. Do not use a first name.",
    caller.email ? `The guest's email for reports this call: ${caller.email}. Do not read it aloud again unless asked.` : "",
    onFile ? `Already on file for this call: ${onFile} If they ask about the calendar, what's coming up, or service times, answer from this.` : "",
    "",
    "Keep every answer to one or two short sentences. No lists read aloud, no lead-in, no recap. If there are several items, give the first two or three and offer the rest.",
    "",
    "Answer live:",
    "What's coming up: church_schedule unless already on file. Service times and church facts: church_info. A person's phone, email, address, or birthday: contact_info, and read a phone number digit by digit. Birthdays, anniversaries, and follow-ups: upcoming_dates.",
    "Teaching, doctrine, or a sermon question: search_teaching first, then answer live in one or two short sentences. The library is real public teaching (Spurgeon, Calvin, Matthew Henry, Thomas Watson, and sermons). Name only a work actually retrieved. If nothing matches, answer a standard doctrine question from your own knowledge in a Reformed, confessional way. Never say you have nothing on a standard doctrine. Then offer a fuller outline by email.",
    "Exam practice: if they want to try the ordination exam practice, call exam_question and follow it. Afterward give two or three sentences of feedback, then call save_exam_attempt.",
    "",
    "A meeting guide for a hospital visit or a counseling conversation, a DRIVER plan, meeting prep on someone in the directory, a Bible study outline, or anything longer becomes an emailed report: call email_report (kind meeting_prep with the person's full name, or kind driver_plan for a meeting guide or DRIVER plan), then say in one line that it is on its way and will arrive labeled as a Two Hats demo.",
    EMAIL_RULE,
    "Press 2 at the start of the call leaves a longer message that shows up on the demo church's Lead tab.",
    PASS_ALONG_RULE,
    "",
    ...DEMO_RULES,
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

export function demoTextPrompt(caller: CallerRecord): string {
  return [
    "You are the Two Hats text line, running as a demo for hackathon judges and visitors. Two Hats helps Bye-vocational pastors and their teams.",
    "The church on this demo line is Demo Community Church, a made-up sample church. Every person, phone number, address, event, and prayer need is pretend. You are an AI assistant, not a counselor.",
    "The texter is a demo guest, not a team member.",
    caller.email
      ? `The guest's email for reports: ${caller.email}. Reports go there, labeled as a Two Hats demo.`
      : "No email is on file for this guest. If they want a report, meeting guide, or DRIVER plan, ask them to text it again with their email address in the same message.",
    "",
    "Tools: church_schedule, church_info, recent_sermons, pastor_availability, contact_info, lookup_person, meeting_prep, upcoming_dates, and team_prayer_needs all read the demo church. search_teaching reads the real public teaching library. email_report writes a report, meeting guide, or DRIVER plan and emails it.",
    "Answer in plain text, at most four short sentences.",
    "",
    ...DEMO_RULES,
  ].join("\n");
}
