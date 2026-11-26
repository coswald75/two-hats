// Ranked source reports and citation-free text answers for teaching questions.
// The text is a short pastoral synthesis from retrieved material. The email is
// a relevance-ranked list of sources, each with one paragraph of explanation.
import { completeWithLlm, type DriverPrompt } from "../driver.ts";
import type { Env } from "../env.ts";
import { createCallerMailer, sanitizePlan, sendReport, type Mailer } from "../mail.ts";
import { logEvent } from "./log.ts";
import { SEARCH_CANDIDATE_LIMIT, SEARCH_REPORT_EXCERPT, readableTeachingTitle } from "./supabase.ts";
import { recordCallerUsage } from "./usage.ts";
import type { CallerRecord, PastoralData, TeachingHit } from "./types.ts";

export const SOURCE_KEEP_MAX = 8;
export const EMAIL_NOTE = "A source report is on its way to your email.";

export interface RankedSource {
  title: string;
  author: string;
  paragraph: string;
}

export interface TeachingReply {
  sms: string;
  emailSent: boolean;
  sources: RankedSource[];
}

export interface TeachingReplyDeps {
  env: Env;
  caller: CallerRecord;
  question: string;
  data: PastoralData;
  fetchImpl: typeof fetch;
  complete?: (prompt: DriverPrompt) => Promise<string>;
  mailer?: Mailer;
  /** Address on file, already resolved. Empty or omitted means no email is sent. */
  to?: string | null;
}

const SOURCE_SYSTEM = [
  "You help a Bye-vocational pastor by ranking teaching sources and writing a short text reply.",
  "Use only the candidate sources given. Do not invent a title, author, sermon, book, or quote.",
  "Drop sources that are off-topic or only weakly related to the question. A sermon on marriage that is not really about God's love should be dropped for a question about God's love.",
  "Keep 5 to 8 of the best, or fewer if that is all that is truly on topic. If none are on topic, return an empty sources list.",
  "Titles must be human-readable words, not kebab-case slugs like the-offer.",
  "For each kept source, write one paragraph: what it says and why it bears on the question.",
  "The sms field is 2 to 4 short sentences of plain pastoral prose, synthesized from the kept sources (or from standard Reformed, confessional doctrine if no source is kept). Do not name a title, author, preacher, book, or sermon in the sms field. Do not list resources. Do not mention an email; that is added later if a report is sent.",
  "If you mention Scripture, use an ESV reference only, like Romans 5:8. Do not quote verse text.",
  "Do not use an em dash. Never write the words \"Sovereign Grace\". You are an AI and do not pray. Never write that you pray, are praying, or will pray, and never add a blessing.",
  "Return JSON only, no markdown: {\"sms\": string, \"sources\": [{\"title\": string, \"author\": string, \"paragraph\": string}]}",
].join("\n");


/** A short label for the email subject and heading, without the "resources on" wrapper. */
export function sourceTopic(question: string): string {
  const trimmed = question.replace(/\s+/g, " ").trim();
  const cleaned = trimmed
    .replace(/^(please |can you |could you |would you |show me |give me |send me |i need |i want )+/i, "")
    .replace(/^(some )?resources (on|for|about) /i, "")
    .replace(/\?+$/g, "")
    .trim();
  return cleaned || trimmed || "this question";
}

export function formatSourceReport(topic: string, sources: RankedSource[]): string {
  const heading = `Sources on ${sourceTopic(topic)}`;
  const blocks = sources.map((source, index) => {
    const author = source.author.trim();
    return [`${index + 1}. ${source.title}`, author || null, "", source.paragraph.trim()].filter((line) => line !== null).join("\n");
  });
  return [heading, "", ...blocks].join("\n\n");
}

export function parseTeachingModel(raw: string): { sms: string; sources: RankedSource[] } {
  const parsed = parseJsonObject(raw);
  const sms = sanitizePlan(String(parsed.sms ?? "")).replace(/\s+/g, " ").trim();
  const sources = Array.isArray(parsed.sources) ? parsed.sources.flatMap((item) => sourceFrom(item)).slice(0, SOURCE_KEEP_MAX) : [];
  return { sms, sources };
}

function sourceFrom(item: unknown): RankedSource[] {
  if (!item || typeof item !== "object") return [];
  const record = item as { title?: unknown; author?: unknown; paragraph?: unknown };
  const title = readableTeachingTitle(String(record.title ?? ""));
  const paragraph = sanitizePlan(String(record.paragraph ?? "")).replace(/\s+/g, " ").trim();
  if (!title || !paragraph) return [];
  return [{ title, author: String(record.author ?? "").replace(/\s+/g, " ").trim(), paragraph }];
}

function parseJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return {};
  try {
    const value = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function candidateLines(hits: TeachingHit[]): string {
  return hits
    .map((hit, index) => {
      const author = hit.author ? `, by ${hit.author}` : "";
      const date = hit.date ? ` (${hit.date})` : "";
      return `${index + 1}. ${readableTeachingTitle(hit.title)}${author}${date}: ${hit.excerpt}`;
    })
    .join("\n");
}

async function rankAndWrite(question: string, hits: TeachingHit[], complete: (prompt: DriverPrompt) => Promise<string>): Promise<{ sms: string; sources: RankedSource[] }> {
  const user = hits.length
    ? [`Question: ${question}`, "", "Candidate sources:", candidateLines(hits)].join("\n")
    : [`Question: ${question}`, "", "No archive sources were retrieved. Write a short sms answer from standard doctrine, and return an empty sources list."].join("\n");
  const raw = await complete({ system: SOURCE_SYSTEM, user });
  const draft = parseTeachingModel(raw);
  if (draft.sms) return draft;
  if (hits.length) {
    return {
      sms: "I found some teaching on that and I'm still putting the short answer together. Please ask again in a moment.",
      sources: [],
    };
  }
  return { sms: "I can help with that. Please ask the question in one or two lines and I'll answer shortly.", sources: [] };
}

/** Retrieve, rank, synthesize a text reply, and email a source report only if one is actually sent. */
export async function composeTeachingReply(deps: TeachingReplyDeps): Promise<TeachingReply> {
  const question = deps.question.trim().slice(0, 500);
  const complete = deps.complete ?? ((prompt: DriverPrompt) => completeWithLlm(deps.env, prompt, deps.fetchImpl));
  let hits: TeachingHit[] = [];
  try {
    hits = question ? await deps.data.searchTeaching(question, { limit: SEARCH_CANDIDATE_LIMIT, excerpt: SEARCH_REPORT_EXCERPT }) : [];
  } catch {
    hits = [];
  }
  const draft = await rankAndWrite(question, hits, complete);
  const to = (deps.to ?? "").trim();
  let emailSent = false;
  if (to && draft.sources.length) {
    try {
      const mailer = deps.mailer ?? createCallerMailer(deps.env, deps.fetchImpl);
      const body = formatSourceReport(sourceTopic(question), draft.sources);
      await sendReport(mailer, to, { subject: `Two Hats: sources on ${sourceTopic(question)}`.slice(0, 120), callerName: deps.caller.name || deps.caller.firstName, body });
      logEvent("report_sent", { kind: "study" });
      await recordCallerUsage(deps.env, deps.caller.churchId, deps.caller.personId, "Emailed reports", "study", deps.fetchImpl);
      emailSent = true;
    } catch {
      logEvent("report_failed", { reason: "source_report" });
      emailSent = false;
    }
  }
  const sms = emailSent ? `${draft.sms} ${EMAIL_NOTE}`.replace(/\s+/g, " ").trim() : draft.sms;
  return { sms, emailSent, sources: draft.sources };
}
