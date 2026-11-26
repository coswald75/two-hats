// Press 2: record a longer message, transcribe it, classify it lightly, and
// log it for the leader. If DEEPGRAM_API_KEY is set, Deepgram nova-3 handles
// any length, including messages over 120 seconds. Twilio remains the
// fallback for 2 to 120 second recordings. Transcripts stay in
// twohats.inbox_items (leader view only). Logs and usage_events never get
// the words, a phone number, or a key.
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
const DEEPGRAM_LISTEN = "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true";
const DEEPGRAM_TIMEOUT_MS = 45_000;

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

function clipTranscript(raw: string | null | undefined): string | null {
  const text = raw?.trim().slice(0, MAX_TRANSCRIPT) ?? "";
  return text || null;
}

/** The caller's number for a call, from Twilio. Empty when it cannot be found. */
export async function callFrom(env: Env, callSid: string, fetchImpl: typeof fetch): Promise<string> {
  const account = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN ?? "";
  if (!/^AC[A-Za-z0-9]{32}$/.test(account) || !token || !/^CA[A-Za-z0-9]{32}$/.test(callSid.trim())) return "";
  try {
    const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${account}/Calls/${callSid.trim()}.json`, {
      headers: { authorization: `Basic ${btoa(`${account}:${token}`)}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      logEvent("agent_message_failed", { reason: `call_lookup_${response.status}` });
      return "";
    }
    return String(((await response.json()) as { from?: string }).from ?? "").trim();
  } catch {
    logEvent("agent_message_failed", { reason: "call_lookup" });
    return "";
  }
}

export interface ProcessRecordingDeps {
  fetchImpl?: typeof fetch;
  data?: ReturnType<typeof createPastoralData>;
  now?: () => Date;
}

async function loadRecordingBytes(
  env: Env,
  audioUrl: string | null,
  fetchImpl: typeof fetch,
): Promise<Uint8Array | null> {
  if (!audioUrl) return null;
  const bytes = await fetchMedia(env, audioUrl, fetchImpl);
  if (!bytes || bytes.byteLength === 0) {
    logEvent("agent_message_failed", { reason: "fetch" });
    return null;
  }
  if (bytes.byteLength > MAX_AUDIO) {
    logEvent("agent_message_failed", { reason: "too_large" });
    return null;
  }
  return bytes;
}

async function storeRecording(
  store: InboxStore,
  churchId: string,
  personId: string,
  sid: string,
  bytes: Uint8Array,
): Promise<string | null> {
  const path = `${churchId}/${personId}/voice/${sid}.mp3`;
  try {
    await store.upload(path, bytes, "audio/mpeg");
    return path;
  } catch {
    logEvent("agent_message_failed", { reason: "storage" });
    return null;
  }
}

async function storeVoice(
  store: InboxStore,
  churchId: string,
  personId: string,
  sid: string,
  text: string | null,
  kind: MessageKind,
  path: string | null,
): Promise<string> {
  return store.insert({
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
    status: "kept",
  });
}

async function applyTranscript(store: InboxStore, id: string, text: string): Promise<MessageKind> {
  const kind = classifyMessage(text);
  await store.update([id], {
    body: text,
    extracted_text: text,
    kind,
    summary: kindSummary(kind),
    status: "kept",
  });
  logEvent("agent_message_transcribed", { kind });
  return kind;
}

async function logSaved(
  env: Env,
  data: ReturnType<typeof createPastoralData>,
  churchId: string,
  personId: string,
  from: string,
  kind: MessageKind,
  fetchImpl: typeof fetch,
): Promise<void> {
  await recordCallerUsage(env, churchId, personId, "Long message", kind, fetchImpl);
  try {
    await data.recordCall({
      churchId,
      personId,
      phone: normalizePhone(from) || null,
      summary: "Left a longer message.",
    });
  } catch {
    logEvent("agent_message_failed", { reason: "call_log" });
  }
  logEvent("agent_message_saved", { kind, known: true });
}

/** Send already-fetched Twilio audio to Deepgram nova-3. Returns null when the key is missing or the call fails. */
export async function transcribeWithDeepgram(
  env: Env,
  bytes: Uint8Array | null,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const key = env.DEEPGRAM_API_KEY?.trim() ?? "";
  if (!key || !bytes?.byteLength) return null;
  let response: Response;
  try {
    response = await fetchImpl(DEEPGRAM_LISTEN, {
      method: "POST",
      headers: {
        authorization: `Token ${key}`,
        "content-type": "audio/mpeg",
      },
      body: bytes as unknown as BodyInit,
      signal: AbortSignal.timeout(DEEPGRAM_TIMEOUT_MS),
    });
  } catch {
    logEvent("agent_message_failed", { reason: "deepgram" });
    return null;
  }
  if (!response.ok) {
    logEvent("agent_message_failed", { reason: "deepgram" });
    return null;
  }
  try {
    const data = (await response.json()) as {
      results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
    };
    return clipTranscript(data.results?.channels?.[0]?.alternatives?.[0]?.transcript);
  } catch {
    logEvent("agent_message_failed", { reason: "deepgram" });
    return null;
  }
}

/** Save the recording as soon as Twilio has it. Transcribe with Deepgram in this same background job when a key is set. */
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
  if (!sid) {
    logEvent("agent_message_skip", { reason: "bad_url" });
    return false;
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  // Twilio's recording status callback carries no From, so look the caller up from the call.
  const from = (form.get("From") ?? "").trim() || (await callFrom(env, form.get("CallSid") ?? "", fetchImpl));
  const data = deps.data ?? createPastoralData(env);
  const found = from ? await data.findCaller(from) : null;
  // Same rule as the live line: a known man whose calls are switched off is treated as unknown.
  if (!found?.known || found.line?.calls === false || !found.churchId || !found.personId) {
    logEvent("agent_message_skip", { reason: "unknown" });
    return false;
  }

  const store = new InboxStore(env, fetchImpl);
  const existing = await store.findByMessageSid(sid);
  let path = existing?.storage_path ?? null;
  let bytes: Uint8Array | null = null;
  if (!path) {
    bytes = await loadRecordingBytes(env, audioUrl, fetchImpl);
    if (bytes) path = await storeRecording(store, found.churchId, found.personId, sid, bytes);
  }

  let itemId = existing?.id ?? null;
  if (existing) {
    if (path && !existing.storage_path) {
      await store.update([existing.id], { storage_path: path, content_type: "audio/mpeg" });
    }
  } else {
    itemId = await storeVoice(store, found.churchId, found.personId, sid, null, "other", path);
    await logSaved(env, data, found.churchId, found.personId, from, "other", fetchImpl);
  }

  if (clipTranscript(existing?.body) || !itemId) return true;
  if (!bytes && env.DEEPGRAM_API_KEY?.trim()) {
    bytes = await loadRecordingBytes(env, audioUrl, fetchImpl);
  }
  const text = await transcribeWithDeepgram(env, bytes, fetchImpl);
  if (!text) return true;
  await applyTranscript(store, itemId, text);
  return true;
}

/** Twilio posts this after Record transcribe finishes, or reports that it could not. Used as a fallback when Deepgram is missing or fails. */
export async function processTranscription(
  env: Env,
  form: URLSearchParams,
  deps: ProcessRecordingDeps = {},
): Promise<boolean> {
  const sid = safeRecordingSid(form.get("RecordingSid") ?? "");
  if (!sid) {
    logEvent("agent_message_skip", { reason: "bad_url" });
    return false;
  }
  const status = (form.get("TranscriptionStatus") ?? "").trim().toLowerCase();
  const text = status === "completed" ? clipTranscript(form.get("TranscriptionText")) : null;
  const from = (form.get("From") ?? "").trim();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const data = deps.data ?? createPastoralData(env);
  const found = from ? await data.findCaller(from) : null;
  const known = Boolean(found?.known && found.line?.calls !== false && found.churchId && found.personId);

  const store = new InboxStore(env, fetchImpl);
  const existing = await store.findByMessageSid(sid);
  if (existing) {
    if (text && !clipTranscript(existing.body)) {
      await applyTranscript(store, existing.id, text);
    } else if (!text) {
      logEvent("agent_message_failed", { reason: "transcribe" });
    }
    return true;
  }

  if (!known || !found?.churchId || !found.personId) {
    logEvent("agent_message_skip", { reason: "unknown" });
    return false;
  }

  const audioUrl = safeRecordingUrl(form.get("RecordingUrl") ?? "");
  const bytes = await loadRecordingBytes(env, audioUrl, fetchImpl);
  const path = bytes ? await storeRecording(store, found.churchId, found.personId, sid, bytes) : null;
  const kind = text ? classifyMessage(text) : "other";
  await storeVoice(store, found.churchId, found.personId, sid, text, kind, path);
  await logSaved(env, data, found.churchId, found.personId, from, kind, fetchImpl);
  if (!text) logEvent("agent_message_failed", { reason: "transcribe" });
  return true;
}
