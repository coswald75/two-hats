// Reports asked for on the call or by text. The call stays short: the agent confirms the topic
// in one line, and this writes the report afterward and emails it to the address on file.
import { DEMO_CHURCH_ID } from "../../../packages/shared/src/seed.ts";
import { buildDriverPrompt, completeWithLlm, safetyFlags, type DriverPrompt } from "../driver.ts";
import type { Env } from "../env.ts";
import { expandVerses } from "../esv.ts";
import { createCallerMailer, fixedRecipient, sendReport, type Mailer } from "../mail.ts";
import { logEvent } from "./log.ts";
import { composeTeachingReply } from "./source-report.ts";
import { recordCallerUsage } from "./usage.ts";
import type { CallerRecord, PastoralData, PersonBrief } from "./types.ts";

export const REPORT_KINDS = ["study", "meeting_prep", "driver_plan", "summary"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export interface ReportRequest {
  kind: ReportKind;
  topic: string;
  person: string | null;
  /** What the caller said, in his words, if it adds detail. */
  details: string | null;
}

export interface ReportDeps {
  env: Env;
  caller: CallerRecord;
  pinOk: boolean;
  data: PastoralData;
  fetchImpl: typeof fetch;
  complete?: (prompt: DriverPrompt) => Promise<string>;
  mailer?: Mailer;
}

/**
 * Who gets the report. A known caller at a real church gets his own address on file (Chris asked
 * for this on Nov 23), and with no address on file he gets nothing: a man's report never lands in
 * the test inbox. Only the sample church (or a caller with no church, as in tests) reaches TEST_EMAIL_TO.
 * A number not on the team list gets nothing.
 */
export function reportRecipient(env: Pick<Env, "TEST_EMAIL_TO">, caller: CallerRecord): string | null {
  if (!caller.known) return null;
  // A demo guest gets reports only at the address they gave on this call or text.
  if (caller.demo) return caller.email?.trim() || null;
  const realChurch = Boolean(caller.churchId && caller.churchId !== DEMO_CHURCH_ID);
  if (realChurch) return caller.email?.trim() ? caller.email.trim() : null;
  try {
    return fixedRecipient(env.TEST_EMAIL_TO);
  } catch {
    return null;
  }
}

export function parseReportRequest(input: Record<string, unknown>): ReportRequest | null {
  const topic = String(input.topic ?? "").trim().slice(0, 300);
  if (!topic) return null;
  const kind = REPORT_KINDS.find((value) => value === input.kind) ?? "study";
  const person = String(input.person ?? "").trim().slice(0, 80) || null;
  const details = String(input.details ?? "").trim().slice(0, 2_000) || null;
  return { kind, topic, person, details };
}

const REPORT_SYSTEM = [
  "You write a short emailed report for a Bye-vocational pastor, from notes a phone or text assistant gathered.",
  "It prepares him. It is not counseling and does not replace his local church or its elders.",
  "Plain sentences, short paragraphs, a few headings. About one page.",
  "Use only the facts given. If the sources are thin, say so briefly. Do not invent a family detail, a date, a sermon, or a quote.",
  "When Scripture helps, end with a heading Verses, and under it list ESV references only, one per line, like Romans 8:1-4. Do not quote verse text; it is added later.",
  "Do not use an em dash. Never write the words \"Sovereign Grace\". Do not add an email address.",
  "You are an AI and do not pray. Never write that you pray, are praying, or will pray, and never sign off with a prayer or a blessing. You may suggest that he pray, and list prayer needs on file. End plainly.",
].join("\n");

function personNotes(person: PersonBrief): string {
  const lines = [`Name: ${person.name}`];
  if (person.role) lines.push(`Role: ${person.role}`);
  if (person.teams.length) lines.push(`Teams: ${person.teams.join(", ")}`);
  if (person.family) lines.push(`Family and notes: ${person.family}`);
  if (person.kids) lines.push(`Kids: ${person.kids}`);
  if (person.birthday) lines.push(`Birthday: ${person.birthday}`);
  if (person.anniversary) lines.push(`Anniversary: ${person.anniversary}`);
  if (person.lastContact) lines.push(`Last contact: ${person.lastContact}`);
  if (person.nextFollowUp) lines.push(`Next follow-up: ${person.nextFollowUp}`);
  if (person.prayerNeed) lines.push(`Prayer: ${person.prayerNeed}`);
  return lines.join("\n");
}

export async function buildReportPrompt(request: ReportRequest, deps: ReportDeps): Promise<DriverPrompt> {
  const lines = [`Church: ${deps.caller.churchName}`, `Pastor: ${deps.caller.name || deps.caller.firstName}`, `Report type: ${request.kind.replace("_", " ")}`, `Topic: ${request.topic}`];
  if (request.details) lines.push(`What he said: ${request.details}`);
  const [person, teaching] = await Promise.all([
    request.person && deps.caller.known && deps.pinOk ? deps.data.lookupPerson(request.person, deps.caller.churchId).catch(() => null) : Promise.resolve(null),
    request.kind === "meeting_prep" ? Promise.resolve([]) : deps.data.searchTeaching(request.topic).catch(() => []),
  ]);
  if (person && !(person.alsoMatches && person.alsoMatches.length > 1)) lines.push("", "Notes on file for this person:", personNotes(person));
  else if (person?.alsoMatches?.length) lines.push("", `More than one person matches ${request.person}: ${person.alsoMatches.join(", ")}. Say that the notes were left out until he names which one.`);
  if (teaching.length) {
    lines.push("", "From the church's sermons and books (cite the title and preacher or author when you use one):");
    for (const hit of teaching.slice(0, 6)) lines.push(`- ${hit.author ? `${hit.author}, ` : ""}${hit.title}${hit.date ? ` (${hit.date})` : ""}: ${hit.excerpt}`);
  }
  return { system: REPORT_SYSTEM, user: lines.join("\n") };
}

/** Writes the report and emails it. Never throws: a failure is logged by name only. */
export async function writeAndSendReport(request: ReportRequest, deps: ReportDeps): Promise<boolean> {
  try {
    const to = reportRecipient(deps.env, deps.caller);
    if (!to) throw new Error("no_recipient");
    const complete = deps.complete ?? ((built: DriverPrompt) => completeWithLlm(deps.env, built, deps.fetchImpl));
    const mailer = deps.mailer ?? createCallerMailer(deps.env, deps.fetchImpl);
    if (request.kind === "study") {
      const result = await composeTeachingReply({
        env: deps.env,
        caller: deps.caller,
        question: [request.topic, request.details].filter(Boolean).join(". "),
        data: deps.data,
        fetchImpl: deps.fetchImpl,
        complete: deps.complete,
        mailer,
        to,
      });
      return result.emailSent;
    }
    let prompt: DriverPrompt;
    let subject: string;
    if (request.kind === "driver_plan") {
      const speech = [request.topic, request.details].filter(Boolean).join(". ");
      const safety = safetyFlags(speech);
      prompt = buildDriverPrompt({
        churchName: deps.caller.churchName,
        callerName: deps.caller.name || deps.caller.firstName,
        speech,
        upcoming: null,
        emergency: safety.emergency,
        minorAbuse: safety.minorAbuse,
      });
      subject = `DRIVER plan: ${request.topic}`;
    } else {
      prompt = await buildReportPrompt(request, deps);
      subject = `Two Hats report: ${request.topic}`;
    }
    const written = await complete(prompt);
    const body = await expandVerses(written, deps.env.ESV_API_KEY, deps.fetchImpl);
    await sendReport(mailer, to, { subject, callerName: deps.caller.name, body });
    logEvent("report_sent", { kind: request.kind });
    const tool = request.kind === "driver_plan" ? "DRIVER plans" : "Emailed reports";
    await recordCallerUsage(deps.env, deps.caller.churchId, deps.caller.personId, tool, request.kind, deps.fetchImpl);
    return true;
  } catch (error) {
    logEvent("report_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
    return false;
  }
}
