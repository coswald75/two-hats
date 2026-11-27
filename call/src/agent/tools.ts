import { buildDriverPrompt, completeWithLlm, safetyFlags, type DriverPrompt } from "../driver.ts";
import type { Env } from "../env.ts";
import { expandVerses } from "../esv.ts";
import { createCallerMailer, createDemoMailer, createMailer, sendCallerNote, sendPlan, type Mailer } from "../mail.ts";
import { DemoLinePastoralData } from "./data.ts";
import {
  DEMO_EMAIL_LABEL,
  demoChurchInfo,
  demoOpenSlots,
  demoRecentSermons,
  demoSchedule,
  demoUpcomingDates,
  validEmail,
} from "./demo.ts";
import { demoAdmit, demoWebEmailAdmit, demoWebEmailRefund } from "./demo-gate.ts";
import { recordCallerUsage } from "./usage.ts";
import { createChurchInfo, speakDay, type ChurchInfo } from "./church.ts";
import { examQuestionTool, saveExamAttemptTool } from "./exam.ts";
import { logEvent } from "./log.ts";
import { parseReportRequest, reportRecipient, writeAndSendReport } from "./report.ts";
import { spokenText } from "./speak.ts";
import type { CallerRecord, PastoralData, PersonBrief, ToolName } from "./types.ts";
import { isToolName, TOOL_ACCESS } from "./types.ts";

export interface ToolSchema {
  name: ToolName;
  description: string;
  input_schema: { type: "object"; properties: Record<string, { type: string; description: string }>; required?: string[] };
}

export const AGENT_TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: "search_teaching",
    description: "Search Providence sermons and the teaching library (Spurgeon, Calvin, Themelios, Henry, and the Watson, Gouge, and Baxter books). Call this before a teaching or doctrine question. Summarize. Do not read a long excerpt aloud. Name only a work or preacher actually retrieved. If nothing matches, still answer a standard doctrine question live from your own knowledge.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "The topic or question." } }, required: ["query"] },
  },
  {
    name: "church_info",
    description: "One church fact from ProvBot, only the topic he asked about: service times, location, what to expect, kids, beliefs, ministries, groups, giving, leadership, or contact. Do not call this more than once.",
    input_schema: { type: "object", properties: { topic: { type: "string", description: "What he is asking about, like service times or kids." } }, required: ["topic"] },
  },
  {
    name: "church_schedule",
    description: "What is coming up at church: the church calendar for this week, the pastors' announcement, and the Sunday service time. Use this when he asks what is on the calendar or what is coming up.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "recent_sermons",
    description: "The most recent sermons, newest first, with dates and series.",
    input_schema: { type: "object", properties: { limit: { type: "integer", description: "How many, 1 to 8. Default 5." } } },
  },
  {
    name: "teaching_topic",
    description: "The church's own written teaching on a felt-need topic: anxiety, marriage, suffering, generosity, prayer, parenting, forgiveness, community, or envy.",
    input_schema: { type: "object", properties: { topic: { type: "string", description: "One of: anxiety, marriage, suffering, generosity, prayer, parenting, forgiveness, community, envy." } }, required: ["topic"] },
  },
  {
    name: "pastor_availability",
    description: "Open windows on the pastor's calendar for a meeting. You cannot book; a pastor confirms.",
    input_schema: { type: "object", properties: { days: { type: "integer", description: "How many days ahead. Default 14." } } },
  },
  {
    name: "contact_info",
    description: "Phone, email, address, and birthday on file for one person in this church. Read a phone number digit by digit. Read an address only if he asks for it.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "The person." } }, required: ["name"] },
  },
  {
    name: "upcoming_dates",
    description: "Birthdays, anniversaries, and follow-ups in this church in the next N days, plus church events.",
    input_schema: { type: "object", properties: { days: { type: "integer", description: "How many days ahead, 1 to 90. Default 14." } } },
  },
  {
    name: "lookup_person",
    description: "Look up one person on the team: name, role, and household in a sentence or two.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "The person to look up." } }, required: ["name"] },
  },
  {
    name: "meeting_prep",
    description: "Talking points before a meeting: family, birthdays, anniversaries, kids, roles, last contact, and next follow-up.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "The person he is about to meet." } }, required: ["name"] },
  },
  {
    name: "team_prayer_needs",
    description: "Prayer needs the team has on file. Keep the spoken answer to a few names.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "driver_plan",
    description: "Write a DRIVER plan for the situation and email it. Tell him it is on its way. Do not read the plan aloud.",
    input_schema: { type: "object", properties: { situation: { type: "string", description: "Who he is meeting and what it is about." } }, required: ["situation"] },
  },
  {
    name: "email_report",
    description:
      "Email the caller a written report instead of answering at length: study or teaching questions, sermon questions, meeting prep or notes on a person, a DRIVER plan, or anything that needs more than two sentences. It is written after you call this. Then say in one line that the report on that topic is on its way.",
    input_schema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "A short topic, like 'forgiveness in Matthew 18' or 'meeting with Dave Smith'." },
        kind: { type: "string", description: "One of: study, meeting_prep, driver_plan, summary. Default study." },
        person: { type: "string", description: "Full name of the person, for meeting prep. Optional." },
        details: { type: "string", description: "What he said that matters for the report, in his words. Optional." },
      },
      required: ["topic"],
    },
  },
  {
    name: "send_summary",
    description: "Email a short recap of this call to the address already on file. You cannot choose the address. Do not include a transcript.",
    input_schema: { type: "object", properties: { summary: { type: "string", description: "A short recap in plain sentences. No transcript." } }, required: ["summary"] },
  },
];

/** Oral exam practice: phone only, so it is not in the text or Web Bot tool lists. */
export const EXAM_TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: "exam_question",
    description: "When he wants to practice his exam question (ordination theology). Returns his current question and the outline to listen for.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "save_exam_attempt",
    description: "After he answers his exam question out loud and you have given feedback, save his answer to his practice answers in the app.",
    input_schema: {
      type: "object",
      properties: { week: { type: "integer", description: "The path week exam_question gave." }, answer: { type: "string", description: "His answer in his own words, cleaned up but not improved." } },
      required: ["week", "answer"],
    },
  },
];
const EXAM_TOOLS: ToolName[] = ["exam_question", "save_exam_attempt"];

/** The live phone line keeps to quick lookups, plus exam practice. Everything bigger becomes an emailed report. */
export const VOICE_TOOL_NAMES: ToolName[] = ["church_schedule", "church_info", "contact_info", "upcoming_dates", "search_teaching", "email_report", ...EXAM_TOOLS];
export const VOICE_TOOL_SCHEMAS: ToolSchema[] = [...AGENT_TOOL_SCHEMAS.filter((tool) => VOICE_TOOL_NAMES.includes(tool.name)), ...EXAM_TOOL_SCHEMAS];

const DEMO_EMAIL_FIELD = { type: "string", description: "The demo guest's email address, as they gave it and you read back. Required the first time on a demo call." };

/** The judge demo line: the same tools, and email_report also takes the guest's address. */
export const DEMO_VOICE_TOOL_SCHEMAS: ToolSchema[] = VOICE_TOOL_SCHEMAS.map((tool) =>
  tool.name === "email_report" ? { ...tool, input_schema: { ...tool.input_schema, properties: { ...tool.input_schema.properties, email: DEMO_EMAIL_FIELD } } } : tool,
);

export const DEMO_WEB_TOOL_SCHEMAS: ToolSchema[] = AGENT_TOOL_SCHEMAS.map((tool) =>
  tool.name === "email_report" ? { ...tool, input_schema: { ...tool.input_schema, properties: { ...tool.input_schema.properties, email: DEMO_EMAIL_FIELD } } } : tool,
);

export interface ToolContext {
  env: Env;
  caller: CallerRecord;
  pinOk: boolean;
  data: PastoralData;
  fetchImpl?: typeof fetch;
  complete?: (prompt: DriverPrompt) => Promise<string>;
  mailer?: Mailer;
  callerMailer?: Mailer;
  church?: ChurchInfo;
  /** Keeps slow work (writing a report) running after the tool returns. Without it the work is awaited. */
  defer?: (work: Promise<unknown>) => void;
  /** Texts ignore the live-call topic switches. */
  channel?: "voice" | "sms";
  /** Calendar and service times loaded when the call connected. */
  facts?: import("./church.ts").CallFacts | null;
  /** Tools already used on this turn, so church_info is not fetched twice. */
  already?: Set<string>;
  /** Open web demo: cap emailed reports per hashed visitor, not by phone. */
  demoVisitor?: string;
  webDemo?: boolean;
}

export function gateTool(name: ToolName, caller: CallerRecord, pinOk: boolean): string | null {
  const access = TOOL_ACCESS[name];
  if (access === "public") return null;
  if (!caller.known) return "This number is not on the team list. You can only share teaching and public church information. Say that, and do not invent member details.";
  if (access === "pin" && caller.pinHash && !pinOk) {
    return "PIN required. Ask him to key his four digit PIN on the keypad, then call this tool again. Do not ask him to say the digits.";
  }
  return null;
}

function points(person: PersonBrief): string {
  const lines = [`${person.name}.`];
  if (person.role) lines.push(`Role: ${person.role}.`);
  if (person.teams.length) lines.push(`Teams: ${person.teams.join(", ")}.`);
  if (person.family) lines.push(person.family.endsWith(".") ? person.family : `${person.family}.`);
  if (person.kids) lines.push(`Kids: ${person.kids}.`);
  if (person.birthday) lines.push(person.birthday.endsWith(".") ? person.birthday : `Birthday: ${person.birthday}.`);
  if (person.anniversary) lines.push(person.anniversary.endsWith(".") ? person.anniversary : `Anniversary: ${person.anniversary}.`);
  if (person.lastContact) lines.push(`Last contact: ${person.lastContact}.`);
  if (person.nextFollowUp) lines.push(`Next follow-up: ${person.nextFollowUp}`);
  if (person.prayerNeed) lines.push(`Prayer: ${person.prayerNeed}`);
  return spokenText(lines.join(" "));
}

function hasNotes(person: PersonBrief): boolean {
  return Boolean(
    person.teams.length || person.family || person.kids || person.birthday || person.anniversary || person.lastContact || person.nextFollowUp || person.prayerNeed,
  );
}

function formatHit(hit: { kind: string; title: string; author: string | null; date: string | null; excerpt: string }): string {
  const who = hit.author ? `${hit.author}, ` : "";
  const when = hit.date ? ` (${hit.date})` : "";
  return spokenText(`${who}${hit.title}${when}. ${hit.excerpt}`.trim());
}

export async function runTool(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  if (!isToolName(name)) return "That tool is not available.";
  logEvent("agent_tool", { tool: name });
  const gated = gateTool(name, ctx.caller, ctx.pinOk);
  if (gated) return gated;
  if (ctx.caller.demo) {
    let answered: string | null;
    try {
      answered = await demoTool(name, input, ctx);
    } catch {
      logEvent("agent_tool_failed", { tool: name, demo: true });
      return "That is not available on the demo right now. Say so, and do not invent the answer.";
    }
    if (answered !== null) return answered;
    // Anything that reads people goes through the fixed demo directory, never the database.
    if (!(ctx.data instanceof DemoLinePastoralData)) ctx = { ...ctx, data: new DemoLinePastoralData(ctx.data, ctx.env) };
  }
  if (EXAM_TOOLS.includes(name) && ctx.channel === "sms") return "That tool is not available.";
  const live = ctx.caller.line?.live;
  const notLive = "That is not answered live on this line. Offer in one line to email him a report on it instead.";
  if (live && ctx.channel !== "sms") {
    if (name === "church_schedule" && !live.schedule) return notLive;
    if (name === "church_info" && !live.facts) return notLive;
    if (name === "upcoming_dates" && !live.birthday) return notLive;
    if (name === "contact_info" && !live.phone && !live.email && !live.address && !live.birthday) return notLive;
  }
  const fetchImpl = ctx.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  try {
    if (name === "search_teaching") return await searchTeaching(String(input.query ?? ""), ctx);
    const church = ctx.church ?? createChurchInfo(ctx.env, fetchImpl);
    if (name === "church_info") {
      if (ctx.already?.has("church_info")) {
        return "You already have that church fact from earlier in this call. Answer from it. Do not call church_info again.";
      }
      const topic = String(input.topic ?? "");
      if (ctx.facts?.serviceTimes && /service|sunday|worship|time/i.test(topic || "service")) {
        return `Service times: ${ctx.facts.serviceTimes}`;
      }
      return await church.churchInfo(topic);
    }
    if (name === "church_schedule") {
      if (ctx.facts?.calendar) {
        return `Read the church calendar to him, in one or two sentences, at most four items: ${ctx.facts.calendar}`;
      }
      return await church.schedule(ctx.caller.churchId);
    }
    if (name === "recent_sermons") return await church.recentSermons(Number(input.limit ?? 5));
    if (name === "teaching_topic") return await church.topic(String(input.topic ?? ""));
    if (name === "pastor_availability") return await church.openSlots(Number(input.days ?? 14));
    if (name === "contact_info") return await contact(String(input.name ?? ""), ctx);
    if (name === "upcoming_dates") return await upcoming(Number(input.days ?? 14), ctx, church);
    if (name === "lookup_person") return await lookup(String(input.name ?? ""), ctx, false);
    if (name === "meeting_prep") return await lookup(String(input.name ?? ""), ctx, true);
    if (name === "team_prayer_needs") return await prayer(ctx);
    if (name === "email_report") return await emailReport(input, ctx, fetchImpl);
    if (name === "exam_question") return await examQuestionTool({ env: ctx.env, caller: ctx.caller, fetchImpl });
    if (name === "save_exam_attempt") return await saveExamAttemptTool(input, { env: ctx.env, caller: ctx.caller, fetchImpl });
    if (name === "driver_plan") {
      // A real church's man gets his plan at his own address on file, never the test inbox.
      // Only the sample church's callers get the older plan at TEST_EMAIL_TO.
      const to = reportRecipient(ctx.env, ctx.caller);
      if (!to) return "There is no email on file for this caller. Say you can't email a DRIVER plan to this number yet. Do not invent an address.";
      if (ctx.caller.email && to === ctx.caller.email.trim()) {
        return await emailReport({ topic: String(input.situation ?? "").slice(0, 300), kind: "driver_plan", details: input.situation }, ctx, fetchImpl);
      }
      return await driverPlan(String(input.situation ?? ""), ctx, fetchImpl);
    }
    return await summary(String(input.summary ?? ""), ctx, fetchImpl);
  } catch {
    logEvent("agent_tool_failed", { tool: name });
    return "That lookup is not available right now. Say so, and do not invent the answer.";
  }
}

const EMAIL_TOOLS: ToolName[] = ["email_report", "driver_plan", "send_summary"];

/**
 * The judge demo line answers church questions from the made-up demo church. Returns null when the
 * normal tool should run (teaching search, the demo directory, and reports once an email is set).
 */
async function demoTool(name: ToolName, input: Record<string, unknown>, ctx: ToolContext): Promise<string | null> {
  const now = new Date();
  if (name === "church_info") {
    const topic = String(input.topic ?? "");
    if (ctx.facts?.serviceTimes && /service|sunday|worship|time/i.test(topic || "service")) return `Service times: ${ctx.facts.serviceTimes}`;
    return demoChurchInfo(topic);
  }
  if (name === "church_schedule") return demoSchedule(now);
  if (name === "recent_sermons") return demoRecentSermons(now, Number(input.limit ?? 5));
  if (name === "teaching_topic") return searchTeaching(String(input.topic ?? ""), ctx);
  if (name === "pastor_availability") return demoOpenSlots(now);
  if (name === "upcoming_dates") {
    const span = Math.min(Math.max(Math.trunc(Number(input.days ?? 14)) || 14, 1), 90);
    const dates = demoUpcomingDates(now, span);
    if (!dates.length) return `No birthdays, anniversaries, or follow-ups in the next ${span} days at the demo church. Say so.`;
    const label = { birthday: "birthday", anniversary: "anniversary", follow_up: "follow-up due" } as const;
    return `Give the few that matter most unless asked for all. ${spokenText(`In the next ${span} days: ${dates.map((item) => `${item.name}, ${label[item.kind]}, ${speakDay(item.date)}`).join("; ")}.`)}`;
  }
  if (name === "save_exam_attempt") {
    return "Demo practice answers are not saved. Tell them in one short line that on the real line this answer would be saved to his practice answers in the app.";
  }
  if (EMAIL_TOOLS.includes(name)) {
    const given = validEmail(input.email);
    const askFirst = "Ask for their email address first, read it back once to confirm the spelling, then call this tool again with the email field. Do not guess an address, and do not use an address from the church directory.";
    if (ctx.webDemo) {
      // The signed-in demo pastor has a fictional address on file. Never use it; only the visitor's.
      ctx.caller.email = given;
      if (!given) return askFirst;
      if (!ctx.demoVisitor) {
        return "Emailing a report is not available on this demo session. Say so, and do not invent an address.";
      }
      const admitted = await demoWebEmailAdmit(ctx.env, ctx.demoVisitor);
      if (!admitted.ok) {
        return admitted.reason === "number"
          ? "This visitor has used today's emailed demo reports (2). Say so politely, and offer to answer on the page instead."
          : "The demo has used today's emailed reports (20). Say so politely, and offer to answer on the page instead.";
      }
    } else {
      if (given) ctx.caller.email = given;
      if (!ctx.caller.email) return askFirst;
      const admitted = await demoAdmit(ctx.env, "email", ctx.caller.phone ?? "");
      if (!admitted.ok) {
        return "This demo number has used today's emailed reports. Say so politely in one line, and offer to answer briefly on the call instead.";
      }
    }
    if (!ctx.callerMailer) ctx.callerMailer = createDemoMailer(ctx.env, DEMO_EMAIL_LABEL, ctx.fetchImpl);
    return null;
  }
  return null;
}

async function searchTeaching(query: string, ctx: ToolContext): Promise<string> {
  const hits = await ctx.data.searchTeaching(query);
  if (!hits.length) {
    return [
      "No archive match for this question.",
      "If it is a standard Christian doctrine (such as the Trinity, election, justification by faith, or total depravity), answer live in one or two short sentences from your own knowledge, in a Reformed, confessional way consistent with the church's public beliefs.",
      "If you quote a verse, quote the ESV, or give the reference only if you are not sure of the wording.",
      "Do not name a sermon or book you did not retrieve. Never say you do not have anything on a standard doctrine.",
      "Then offer to email a fuller outline. If he asked for a Bible study outline, call email_report instead of answering at length.",
    ].join(" ");
  }
  const label = hits.every((hit) => hit.kind === "sample")
    ? "Sample library, not the live sermon archive. Say that this is sample material."
    : "Archive results. Summarize in one or two sentences and name the work you actually retrieved. Do not claim a source that is not listed here.";
  return `${label} ${hits.slice(0, 6).map(formatHit).join(" ")}`;
}

async function lookup(name: string, ctx: ToolContext, prep: boolean): Promise<string> {
  const person = await ctx.data.lookupPerson(name, ctx.caller.churchId);
  if (!person) return "Say: I don't have notes on that person yet. Do not guess a family or any other detail.";
  if (person.alsoMatches && person.alsoMatches.length > 1) {
    return spokenText(`More than one person matches: ${person.alsoMatches.join(", ")}. Ask which one he means, then look up the full name.`);
  }
  const body = points(person);
  if (!hasNotes(person)) return `${body} Say: I don't have notes on him yet beyond his name. Do not guess a family or any other detail.`;
  return prep ? `Give him two or three of these points, not the whole list, unless he asks for more. ${body}` : body;
}

async function emailReport(input: Record<string, unknown>, ctx: ToolContext, fetchImpl: typeof fetch): Promise<string> {
  const request = parseReportRequest(input);
  if (!request) return "Ask in a few words what the report should be about, then call email_report again.";
  if (!reportRecipient(ctx.env, ctx.caller)) return "There is no email on file for this caller. Say you can't email a report to this number yet. Do not invent an address.";
  const work = writeAndSendReport(request, { env: ctx.env, caller: ctx.caller, pinOk: ctx.pinOk, data: ctx.data, fetchImpl, complete: ctx.complete, mailer: ctx.callerMailer });
  if (ctx.defer) {
    ctx.defer(work);
    return `Report queued on: ${request.topic}. Say in one short line that you'll email him a report on that, then ask if there's anything quick you can look up. Do not answer the question itself, and do not read the address.`;
  }
  const sent = await work;
  if (!sent && ctx.webDemo && ctx.demoVisitor) await demoWebEmailRefund(ctx.env, ctx.demoVisitor);
  return sent ? `The report on ${request.topic} was sent to your email. Say so in one line, as "sent to your email". Do not say "address on file".` : "The report could not be sent. Say so, and suggest trying again later.";
}

async function contact(name: string, ctx: ToolContext): Promise<string> {
  const person = await ctx.data.lookupPerson(name, ctx.caller.churchId);
  if (!person) return "Say: I don't have that person on file. Do not guess a number or address.";
  if (person.alsoMatches && person.alsoMatches.length > 1) {
    return spokenText(`More than one person matches: ${person.alsoMatches.join(", ")}. Ask which one he means.`);
  }
  const live = ctx.channel === "sms" ? undefined : ctx.caller.line?.live;
  const show = (topic: "phone" | "email" | "address" | "birthday") => !live || live[topic];
  const lines = [`${person.name}.`];
  if (person.phone && show("phone")) lines.push(`Mobile: ${person.phone}.`);
  if (person.homePhone && person.homePhone !== person.phone && show("phone")) lines.push(`Home phone: ${person.homePhone}.`);
  if (person.email && show("email")) lines.push(`Email: ${person.email}.`);
  if (person.address && show("address")) lines.push(`Address: ${person.address}.`);
  if (person.birthday && show("birthday")) lines.push(person.birthday.endsWith(".") ? person.birthday : `Birthday: ${person.birthday}.`);
  if (live && (!live.phone || !live.email || !live.address || !live.birthday)) {
    const off = (["phone", "email", "address", "birthday"] as const).filter((t) => !live[t]);
    lines.push(`Not given live on this line: ${off.join(", ")}. If he asks for those, offer to email a report.`);
  }
  if (lines.length === 1) return `${lines[0]} Say: I don't have a phone, email, or address on file for them.`;
  return `Contact on file. Read a phone number digit by digit. ${spokenText(lines.join(" "))}`;
}

async function upcoming(days: number, ctx: ToolContext, church: ChurchInfo): Promise<string> {
  const span = Math.min(Math.max(Math.trunc(days) || 14, 1), 90);
  const [dates, events] = await Promise.all([
    ctx.caller.churchId ? church.upcomingDates(ctx.caller.churchId, span).catch(() => null) : Promise.resolve([]),
    church.events(ctx.caller.churchId).catch(() => []),
  ]);
  if (dates === null) return "Those dates are not available right now. Say so, and do not invent them.";
  const label = { birthday: "birthday", anniversary: "anniversary", follow_up: "follow-up due" } as const;
  const parts: string[] = [];
  if (dates.length) parts.push(`In the next ${span} days: ${dates.slice(0, 15).map((item) => `${item.name}, ${label[item.kind]}, ${speakDay(item.date)}`).join("; ")}.`);
  if (dates.length > 15) parts.push(`And ${dates.length - 15} more.`);
  const soon = events.filter((item) => item.date <= new Date(Date.now() + span * 86_400_000).toISOString().slice(0, 10));
  if (soon.length) parts.push(`Church events: ${soon.map((item) => `${item.title}, ${speakDay(item.date)}`).join("; ")}.`);
  if (!parts.length) return `No birthdays, anniversaries, follow-ups, or events in the next ${span} days. Say so.`;
  return `Give the few that matter most unless he asks for all. ${spokenText(parts.join(" "))}`;
}

async function prayer(ctx: ToolContext): Promise<string> {
  const needs = await ctx.data.prayerNeeds(ctx.caller.churchId);
  if (!needs.length) return "No prayer needs are on file. Say so.";
  return needs
    .slice(0, 5)
    .map((need) => spokenText(`${need.name}: ${need.need}`))
    .join(" ");
}

async function driverPlan(situation: string, ctx: ToolContext, fetchImpl: typeof fetch): Promise<string> {
  const speech = situation.trim().slice(0, 4_000);
  if (!speech) return "Ask what the meeting is about, then call driver_plan again.";
  const safety = safetyFlags(speech);
  const preface = [
    safety.emergency ? "Start by telling him to call 911 if someone is in danger, and to call or text 988." : "",
    safety.minorAbuse ? "Tell him mandatory reporting may apply and to involve his elders." : "",
  ].filter(Boolean);
  const prompt = buildDriverPrompt({
    churchName: ctx.caller.churchName,
    callerName: ctx.caller.name || ctx.caller.firstName || "Pastor",
    speech,
    upcoming: ctx.caller.upcoming,
    emergency: safety.emergency,
    minorAbuse: safety.minorAbuse,
  });
  try {
    const complete = ctx.complete ?? ((built) => completeWithLlm(ctx.env, built, fetchImpl));
    const mailer = ctx.mailer ?? createMailer(ctx.env, fetchImpl);
    const written = await complete(prompt);
    const body = await expandVerses(written, ctx.env.ESV_API_KEY, fetchImpl);
    await sendPlan(mailer, ctx.env.TEST_EMAIL_TO, { callerName: ctx.caller.name || "Pastor", churchName: ctx.caller.churchName, body });
    await recordCallerUsage(ctx.env, ctx.caller.churchId, ctx.caller.personId, "DRIVER plans", "driver_plan", fetchImpl);
    return [...preface, "The DRIVER plan has been emailed. Tell him it is on its way. Do not read the plan aloud."].join(" ");
  } catch {
    logEvent("agent_tool_failed", { tool: "driver_plan" });
    return [...preface, "The written plan could not be sent. Tell him to try the call again later."].filter(Boolean).join(" ");
  }
}

async function summary(text: string, ctx: ToolContext, fetchImpl: typeof fetch): Promise<string> {
  const note = text.trim().slice(0, 4_000);
  if (!note) return "Write a short recap first, with no transcript, then call send_summary again.";
  if (!ctx.caller.email) return "There is no email on file for this caller. Do not invent an address.";
  const mailer = ctx.callerMailer ?? createCallerMailer(ctx.env, fetchImpl);
  await sendCallerNote(mailer, ctx.caller.email, { callerName: ctx.caller.name, text: note });
  return "The summary was sent to your email. Tell him it went to his email (say \"your email\", not \"address on file\"). Do not read the address aloud.";
}
