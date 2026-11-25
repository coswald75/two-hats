// Press 2: record a longer message, transcribe it, classify it lightly, and log it
// for the leader. Transcripts stay in twohats.inbox_items (leader view only).
// Logs and usage_events never get the words, a phone number, or a key.
import type { Env } from "../env.ts";
import { normalizePhone } from "../directory.ts";
import { logEvent } from "./log.ts";
import { InboxStore, fetchMedia } from "./sms.ts";
import { recordCallerUsage } from "./usage.ts";
import { createPastoralData } from "./data.ts";

export const MESSAGE_HANDOFF = JSON.stringify({ next: "message" });
export const RECORD_MAX_SECONDS = 600;
export const MESSAGE_PROMPT =
  "Leave your message after the tone. It can be a meeting debrief, a request, a prayer need, or anything else. Press pound when you are done, or just hang up.";
export const MESSAGE_THANKS = "Thanks. I have it, and I'll get it to your pastor.";
export const MESSAGE_UNKNOWN =
  "This line takes longer messages from the pastors on the team list. You can still ask what's coming up at Providence.";

export const MESSAGE_KINDS = ["debrief", "request", "prayer_need", "other"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

const KIND_SUMMARY: Record<MessageKind, string> = {
  debrief: "Meeting debrief",
  request: "Request",
  prayer_need: "Prayer need",
  other: "Longer message",
};

const RECORDING_PATH =
  /^\/2010-04-01\/Accounts\/AC[A-Za-z0-9]{32}\/Recordings\/RE[A-Za-z0-9]{32}(?:\.(?:mp3|wav|ogg))?$/i;
const RECORDING_SID = /^RE[A-Za-z0-9]{32}$/;
const MAX_AUDIO = 25 * 1024 * 1024;
const MAX_TRANSCRIPT = 20_000;

export function kindSummary(kind: MessageKind): string {
  return KIND_SUMMARY[kind];
}

/** Lightweight keyword classify. Prayer is checked first so a prayer request is never filed as something else. */
export function classifyMessage(text: string): MessageKind {
  const t = text.toLowerCase();
  if (/\b(prayer request|prayer need|please pray|pray for|praying for|in prayer|\bpray\b|\bprayer\b)\b/.test(t)) {
    return "prayer_need";
  }
  if (
    /\bdebrief\b/.test(t) ||
    /\bafter\b[\s\S]{0,60}\bmeeting\b/.test(t) ||
    /\b(just (got |got out of |left )?the meeting|we (just )?met|meeting recap|recap of the meeting)\b/.test(t)
  ) {
    return "debrief";
  }
  if (/\b(can you|could you|would you|please |i need you to|need help|a request|asking (you )?for|would it be possible)\b/.test(t)) {
    return "request";
  }
  return "other";
}

export function safeRecordingUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.hostname !== "api.twilio.com") return null;
  if (!RECORDING_PATH.test(url.pathname)) return null;
  const path = url.pathname.replace(/\.(mp3|wav|ogg)$/i, "");
  return `https://api.twilio.com${path}.mp3`;
}

export function safeRecordingSid(value: string): string | null {
  const sid = value.trim();
  return RECORDING_SID.test(sid) ? sid : null;
}

export interface ProcessRecordingDeps {
  fetchImpl?: typeof fetch;
  data?: ReturnType<typeof createPastoralData>;
  now?: () => Date;
  transcribe?: (bytes: Uint8Array) => Promise<string | null>;
}

export async function processRecording(
  env: Env,
  form: URLSearchParams,
  deps: ProcessRecordingDeps = {},
): Promise<boolean> {
  const status = (form.get("RecordingStatus") ?? form.get("CallStatus") ?? "").trim().toLowerCase();
  if (status && status !== "completed" && status !== "recorded") {
    logEvent("agent_message_skip", { reason: "status" });
    return false;
  }
  const duration = Number(form.get("RecordingDuration") ?? "0");
  if (Number.isFinite(duration) && duration <= 0) {
    logEvent("agent_message_skip", { reason: "empty" });
    return false;
  }
  const sid = safeRecordingSid(form.get("RecordingSid") ?? "");
  const audioUrl = safeRecordingUrl(form.get("RecordingUrl") ?? "");
  if (!sid || !audioUrl) {
    logEvent("agent_message_skip", { reason: "bad_url" });
    return false;
  }
  const from = (form.get("From") ?? "").trim();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const data = deps.data ?? createPastoralData(env);
  const found = from ? await data.findCaller(from) : null;
  // Same rule as the live line: a known man whose calls are switched off is treated as unknown.
  if (!found?.known || found.line?.calls === false || !found.churchId || !found.personId) {
    logEvent("agent_message_skip", { reason: "unknown" });
    return false;
  }

  const store = new InboxStore(env, fetchImpl);
  if (await store.existsByMessageSid(sid)) {
    logEvent("agent_message_skip", { reason: "duplicate" });
    return false;
  }

  const bytes = await fetchMedia(env, audioUrl, fetchImpl);
  if (!bytes || bytes.byteLength === 0) {
    logEvent("agent_message_failed", { reason: "fetch" });
    await storeVoice(store, found.churchId, found.personId, sid, null, "other", null, "unreadable");
    await recordCallerUsage(env, found.churchId, found.personId, "Long message", "other", fetchImpl);
    return false;
  }
  if (bytes.byteLength > MAX_AUDIO) {
    logEvent("agent_message_failed", { reason: "too_large" });
    await storeVoice(store, found.churchId, found.personId, sid, null, "other", null, "unreadable");
    await recordCallerUsage(env, found.churchId, found.personId, "Long message", "other", fetchImpl);
    return false;
  }

  let path: string | null = null;
  try {
    path = `${found.churchId}/${found.personId}/voice/${sid}.mp3`;
    await store.upload(path, bytes, "audio/mpeg");
  } catch {
    path = null;
    logEvent("agent_message_failed", { reason: "storage" });
  }

  const transcribe = deps.transcribe ?? ((audio: Uint8Array) => transcribeAudio(env, audio, fetchImpl));
  let transcript: string | null = null;
  try {
    transcript = await transcribe(bytes);
  } catch {
    logEvent("agent_message_failed", { reason: "transcribe" });
  }
  const text = transcript?.trim().slice(0, MAX_TRANSCRIPT) || null;
  const kind = text ? classifyMessage(text) : "other";
  const unread = text ? "kept" : "unreadable";
  await storeVoice(store, found.churchId, found.personId, sid, text, kind, path, unread);
  await recordCallerUsage(env, found.churchId, found.personId, "Long message", kind, fetchImpl);
  try {
    await data.recordCall({
      churchId: found.churchId,
      personId: found.personId,
      phone: normalizePhone(from) || null,
      summary: "Left a longer message.",
    });
  } catch {
    logEvent("agent_message_failed", { reason: "call_log" });
  }
  logEvent("agent_message_saved", { kind, known: true });
  return true;
}

async function storeVoice(
  store: InboxStore,
  churchId: string,
  personId: string,
  sid: string,
  text: string | null,
  kind: MessageKind,
  path: string | null,
  status: "kept" | "unreadable",
): Promise<void> {
  await store.insert({
    church_id: churchId,
    person_id: personId,
    message_sid: sid,
    item_type: "voice",
    body: text,
    storage_path: path,
    content_type: "audio/mpeg",
    kind,
    extracted_text: text,
    summary: kindSummary(kind),
    status,
  });
}

export async function transcribeAudio(env: Pick<Env, "OPENAI_API_KEY">, bytes: Uint8Array, fetchImpl: typeof fetch): Promise<string | null> {
  const key = env.OPENAI_API_KEY?.trim() ?? "";
  if (!key) {
    logEvent("agent_message_failed", { reason: "no_transcribe_key" });
    return null;
  }
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], "message.mp3", { type: "audio/mpeg" }));
  form.append("model", "whisper-1");
  form.append("language", "en");
  form.append("response_format", "text");
  let response: Response;
  try {
    response = await fetchImpl("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    logEvent("agent_message_failed", { reason: "transcribe_unreachable" });
    return null;
  }
  if (!response.ok) {
    logEvent("agent_message_failed", { reason: "transcribe_http" });
    return null;
  }
  const text = (await response.text()).trim();
  return text || null;
}
