// When a call hits a dead end, the line asks whether to pass the question along.
// A yes is stored for the pastor to review. Nothing is emailed, texted, or sent.
import type { Env } from "../env.ts";
import { logEvent } from "./log.ts";
import type { CallerRecord, ChatMessage } from "./types.ts";

export const PASS_ALONG_OFFER =
  "Do you want me to send Chris's bot a message about this? He might be able to get that info to you via email.";
export const PASS_ALONG_YES = "I'll pass that along.";
export const PASS_ALONG_NO = "No problem.";

/** Told to the voice model only. The text line does not use this. */
export const PASS_ALONG_RULE =
  `If you do not have the information being asked about, or a lookup comes back missing or not on file, do not guess. Do not email, text, or message anyone. Say exactly this and nothing else: "${PASS_ALONG_OFFER}"`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|please|please do|go ahead|sounds good|that would be great|that'd be great)\b/;
const NO = /^(no|nope|nah|no thanks|no thank you|not now|don't|do not)\b/;

/** A tool result that means the line does not have what was asked. An empty list that is a real answer is not one. */
export function isMissingInfo(text: string): boolean {
  const t = text.toLowerCase();
  if (!t.trim()) return false;
  if (t.includes("no archive match")) return false;
  if (/\bno (birthdays|prayer needs|open meeting)/.test(t)) return false;
  return (
    t.includes("i don't have") ||
    t.includes("i do not have") ||
    t.includes("not on file") ||
    t.includes("not available right now") ||
    t.includes("that tool is not available") ||
    t.includes("not available on the demo") ||
    t.includes("no email on file") ||
    t.includes("could not be sent") ||
    t.includes("has not been loaded") ||
    t.includes("that lookup is not available")
  );
}

/** The model already admitted the gap, in a short line, and did not already ask the offer. */
export function admitsGap(spoken: string): boolean {
  const t = spoken.trim();
  if (!t || t.length > 280 || t.includes(PASS_ALONG_OFFER)) return false;
  if (/911|988|mandatory reporting|abuse of a minor/i.test(t)) return false;
  return /i don't have|i do not have|not on file|couldn't find|could not find|i don't know|i do not know|not available right now/i.test(t);
}

export function offersPassAlong(spoken: string): boolean {
  return spoken.includes("send Chris's bot a message");
}

/** Yes or no, when that is the whole reply. A new question is neither, so the call carries on. */
export function passAlongAnswer(speech: string): "yes" | "no" | null {
  const t = speech.trim().toLowerCase().replace(/[.!]+$/g, "").trim();
  if (!t || t.split(/\s+/).length > 6) return null;
  if (/\?|\b(what|when|where|who|why|how)\b/.test(t)) return null;
  if (NO.test(t)) return "no";
  if (YES.test(t)) return "yes";
  return null;
}

export function lastAsked(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === "user" && typeof message.content === "string") return message.content.slice(0, 2_000);
  }
  return "";
}

export function callerLabel(caller: Pick<CallerRecord, "known" | "name" | "firstName">): string {
  if (!caller.known) return "Unknown caller";
  const name = caller.name.trim();
  if (name && name.toLowerCase() !== "pastor") return name;
  const first = caller.firstName.trim();
  if (first && first.toLowerCase() !== "pastor") return first;
  return "A caller on the team list";
}

export function passAlongBody(label: string, question: string): string {
  const asked = question.trim().replace(/\s+/g, " ").slice(0, 2_000);
  return `${label} asked: ${asked || "Something the line could not answer."}`;
}

export interface PassAlongRow {
  church_id: string;
  person_id: string | null;
  item_type: "voice";
  body: string;
  kind: "pass_along";
  extracted_text: string;
  summary: string;
  status: "kept";
}

/** The inbox row Chris reviews. No phone number and no email address. */
export function passAlongRow(caller: CallerRecord, question: string, churchId: string): PassAlongRow {
  const label = callerLabel(caller);
  const body = passAlongBody(label, question);
  const personId = caller.known && caller.personId && UUID.test(caller.personId) ? caller.personId : null;
  return {
    church_id: churchId,
    person_id: personId,
    item_type: "voice",
    body,
    kind: "pass_along",
    extracted_text: body,
    summary: `Pass along from ${label}`.slice(0, 200),
    status: "kept",
  };
}

function churchFor(env: Env, caller: CallerRecord): string {
  const id = (caller.churchId || env.AGENT_CHURCH_ID || env.PROVBOT_CHURCH_ID || "").trim();
  return UUID.test(id) ? id : "";
}

/**
 * Saves the question on the church's phone-line inbox (Lead tab). Does not email, text, or message anyone.
 * Returns false when there is nowhere to put it.
 */
export async function savePassAlongRequest(env: Env, caller: CallerRecord, question: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const churchId = churchFor(env, caller);
  if (!churchId) {
    logEvent("pass_along_unsaved", { reason: "no_church" });
    return false;
  }
  const origin = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = env.SUPABASE_AGENT_KEY ?? "";
  if (!origin || !key) {
    logEvent("pass_along_unsaved", { reason: "not_configured" });
    return false;
  }
  const row = passAlongRow(caller, question, churchId);
  try {
    const response = await fetchImpl(`${origin}/rest/v1/inbox_items?select=id`, {
      method: "POST",
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        "accept-profile": "twohats",
        "content-profile": "twohats",
        "content-type": "application/json",
        prefer: "return=representation",
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`supabase_http_${response.status}`);
    logEvent("pass_along_saved", { known: caller.known });
    return true;
  } catch {
    logEvent("pass_along_unsaved", { reason: "store" });
    return false;
  }
}
