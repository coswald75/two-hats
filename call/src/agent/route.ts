import type { CallerLine } from "../../../packages/shared/src/bot-settings.ts";
// Twilio voice webhook for the live assistant. /voice stays the one-turn DRIVER path.
import type { Env } from "../env.ts";
import { escapeXml, say, twilioSignatureValid, twimlDocument, twimlResponse } from "../twilio.ts";
import type { ChurchInfo } from "./church.ts";
import { createPastoralData } from "./data.ts";
import { logEvent } from "./log.ts";
import {
  DEMO_FULL,
  DEMO_GREETING,
  DEMO_HARD_LIMIT_SECONDS,
  DEMO_MESSAGE_PROMPT,
  DEMO_MESSAGE_THANKS,
  DEMO_NUMBER_FULL,
  DEMO_RECORD_MAX_SECONDS,
} from "./demo.ts";
import { demoAdmit } from "./demo-gate.ts";
import type { CallerRecord, PastoralData } from "./types.ts";
import {
  MESSAGE_HANDOFF,
  MESSAGE_PROMPT,
  MESSAGE_THANKS,
  MESSAGE_UNKNOWN,
  RECORD_MAX_SECONDS,
  processRecording,
  processTranscription,
} from "./message.ts";

const MAX_BODY = 64 * 1024;
const MAX_OPENING = 500;
const CALL_SID = /^CA[A-Za-z0-9]{8,34}$/;

export const MENU_COPY = "Press 1 for a report, press 2 to leave a longer message, or just ask.";
export const MENU_MESSAGE_ONLY = "Press 2 to leave a longer message, or just ask.";
const GREETING_BUDGET_MS = 2_500;
const ANNOUNCEMENT_CACHE_MS = 60_000;
const announcementCache = new Map<string, { text: string; at: number }>();

/**
 * Exactly what the caller hears first. A known caller (name_and_offer, the default) is greeted by
 * first name and asked what he is calling about. The keypad menu is still spoken right after that
 * sentence. The schedule is not read here: he asks for it and the agent reads the call announcement
 * (church_schedule). Unknown callers and demo callers use their own lines. Unknown callers can't get reports.
 */
export function greetingCopy(firstName: string | null, known = Boolean(firstName), line?: Pick<CallerLine, "greeting" | "pressOne">): string {
  if (!known) return "Welcome to Two Hats. Want to hear what's coming up at Providence? Just ask.";
  const hello = firstName ? `Hey ${firstName}.` : "Hey there.";
  const menu = line?.pressOne === false ? ` ${MENU_MESSAGE_ONLY}` : ` ${MENU_COPY}`;
  if (line?.greeting === "name_only") return `${hello} What can I help with?${menu}`;
  if (line?.greeting === "plain") return `Welcome to Two Hats. What can I help with?${menu}`;
  const named = firstName ? `Hey ${firstName}, what are you calling about today?` : "Hey there, what are you calling about today?";
  return `${named}${menu}`;
}

/** A known man whose calls are switched off is treated like any other caller. */
export function onTheLine(caller: CallerRecord | null, channel: "calls" | "texts"): CallerRecord | null {
  if (!caller?.known || caller.line?.[channel] !== false) return caller;
  return null;
}

function withBudget<T>(work: Promise<T>, fallback: T, ms: number, step: string): Promise<T> {
  return Promise.race([
    work.catch((error: unknown) => {
      logEvent("agent_greeting_fallback", { step, reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
      return fallback;
    }),
    new Promise<T>((resolve) =>
      setTimeout(() => {
        logEvent("agent_greeting_fallback", { step, reason: "timeout" });
        resolve(fallback);
      }, ms),
    ),
  ]);
}

export function clearAnnouncementCache(): void {
  announcementCache.clear();
}

export interface GreetingDeps {
  data?: PastoralData;
  church?: ChurchInfo;
  budgetMs?: number;
  fetch?: typeof fetch;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface Greeting {
  text: string;
  demo: boolean;
  /** A demo call over its daily cap: say the text and hang up. */
  refused: boolean;
}

/** Caller by number, then that church's announcement. Any failure or slow read falls back to a plain welcome. */
export async function greetingFor(env: Env, from: string, deps: GreetingDeps = {}, callSid?: string): Promise<Greeting> {
  const data = deps.data ?? createPastoralData(env);
  const budget = deps.budgetMs ?? GREETING_BUDGET_MS;
  const caller: CallerRecord | null = from ? await withBudget(data.findCaller(from), null, budget, "caller") : null;
  const allowed = onTheLine(caller, "calls");
  if (allowed?.demo) {
    const admitted = await demoAdmit(env, "call", from, callSid);
    logEvent("agent_greeting", { known: false, demo: true, ok: admitted.ok });
    if (!admitted.ok) return { text: admitted.reason === "number" ? DEMO_NUMBER_FULL : DEMO_FULL, demo: true, refused: true };
    return { text: DEMO_GREETING, demo: true, refused: false };
  }
  const known = Boolean(allowed?.known);
  const firstName = known && allowed?.firstName && allowed.firstName !== "pastor" ? allowed.firstName : null;
  logEvent("agent_greeting", { known });
  return { text: greetingCopy(firstName, known, allowed?.line), demo: false, refused: false };
}

export async function buildGreeting(env: Env, from: string, deps: GreetingDeps = {}): Promise<string> {
  return (await greetingFor(env, from, deps)).text;
}

/** Twilio hangs up a demo call at this many seconds, even if the polite wrap-up never ran. */
export async function setDemoTimeLimit(
  env: Pick<Env, "TWILIO_ACCOUNT_SID" | "TWILIO_AUTH_TOKEN">,
  callSid: string,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const account = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN ?? "";
  if (!/^AC[A-Za-z0-9]{32}$/.test(account) || !token || !CALL_SID.test(callSid)) return;
  // While the first webhook is still running the call is not in progress yet, and Twilio refuses
  // the update (21220). Try again for a few seconds until it is answered.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await sleep(4_000);
    try {
      const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${account}/Calls/${callSid}.json`, {
        method: "POST",
        headers: { authorization: `Basic ${btoa(`${account}:${token}`)}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ TimeLimit: String(DEMO_HARD_LIMIT_SECONDS) }).toString(),
        signal: AbortSignal.timeout(8_000),
      });
      let code = 0;
      if (!response.ok) code = Number(((await response.json().catch(() => ({}))) as { code?: number }).code ?? 0);
      logEvent("demo_time_limit", { demo: true, ok: response.ok, status: response.status, code, attempt });
      if (response.ok || response.status !== 400) return;
    } catch {
      logEvent("demo_time_limit_failed", { attempt });
    }
  }
}

async function isDemoFrom(env: Env, form: URLSearchParams, deps: GreetingDeps): Promise<boolean> {
  const from = (form.get("From") ?? "").trim();
  if (!from) return false;
  try {
    const data = deps.data ?? createPastoralData(env);
    return Boolean(onTheLine(await data.findCaller(from), "calls")?.demo);
  } catch {
    return false;
  }
}

const WELCOME = "I'm here. What's your question?";

/** Brian, a warm, deep American male ElevenLabs voice, on the low-latency v4 Turbo model. */
export const DEFAULT_VOICE = { provider: "ElevenLabs", voice: "nPczCjzI2devNBz1zQrb-v4_turbo" } as const;
const FALLBACK_VOICES: Record<string, string> = { Amazon: "Joanna-Neural", Google: "en-US-Journey-D" };
/** Handoff data the relay session sends when the caller presses 1 for the emailed report. */
export const REPORT_HANDOFF = JSON.stringify({ next: "report" });

export interface VoiceConfig {
  provider: string;
  voice: string;
}

export function voiceConfig(env: Pick<Env, "AGENT_TTS_PROVIDER" | "AGENT_VOICE">): VoiceConfig {
  const raw = env.AGENT_TTS_PROVIDER?.trim() || DEFAULT_VOICE.provider;
  const provider = ["ElevenLabs", "Amazon", "Google"].find((name) => name.toLowerCase() === raw.toLowerCase()) ?? DEFAULT_VOICE.provider;
  const voice = env.AGENT_VOICE?.trim() || (provider === "ElevenLabs" ? DEFAULT_VOICE.voice : FALLBACK_VOICES[provider]!);
  return { provider, voice: /^[A-Za-z0-9_.-]{2,80}$/.test(voice) ? voice : DEFAULT_VOICE.voice };
}

export function relayGreeting(env: Pick<Env, "AGENT_GREETING_MODE">): boolean {
  return (env.AGENT_GREETING_MODE?.trim().toLowerCase() || "relay") !== "gather";
}

export async function readForm(request: Request): Promise<URLSearchParams | "too_large"> {
  const declared = request.headers.get("content-length");
  if (declared && Number.isFinite(Number(declared)) && Number(declared) > MAX_BODY) return "too_large";
  if (!request.body) return new URLSearchParams();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_BODY) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

export function safeCallSid(value: string | null): string {
  if (value && CALL_SID.test(value)) return value;
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return `CA${hex}`;
}

export function relaySocketUrl(requestUrl: string, callSid: string): string {
  const url = new URL(requestUrl);
  return `wss://${url.host}/relay/${callSid}`;
}

export function menuAction(requestUrl: string): string {
  const url = new URL(requestUrl);
  return `${url.origin}/agent?step=menu`;
}

export function signatureUrls(requestUrl: string): string[] {
  const urls = [requestUrl];
  if (requestUrl.startsWith("https://")) urls.push(`wss://${requestUrl.slice("https://".length)}`);
  else if (requestUrl.startsWith("wss://")) urls.push(`https://${requestUrl.slice("wss://".length)}`);
  return urls;
}

export async function relaySignatureOk(token: string, request: Request): Promise<boolean> {
  const provided = request.headers.get("X-Twilio-Signature");
  for (const url of signatureUrls(request.url)) {
    if (await twilioSignatureValid(token, url, new URLSearchParams(), provided)) return true;
  }
  return false;
}

interface RelayOptions {
  welcome: string | null;
  opening?: string;
  voice?: VoiceConfig;
  /** Where Twilio posts when the session ends (press 1 hands off here). */
  action?: string;
  /** Let a key press or speech cut the greeting short. */
  greetingInterruptible?: boolean;
}

function connectRelay(url: string, options: RelayOptions): string {
  const voice = options.voice ?? DEFAULT_VOICE;
  const welcomeAttr = options.welcome ? ` welcomeGreeting="${escapeXml(options.welcome)}"` : "";
  const greetingAttr = options.greetingInterruptible ? ` welcomeGreetingInterruptible="any"` : "";
  const elevenAttr = voice.provider === "ElevenLabs" ? ` elevenlabsTextNormalization="on"` : "";
  const actionAttr = options.action ? ` action="${escapeXml(options.action)}" method="POST"` : "";
  const parameter = options.opening ? `<Parameter name="opening" value="${escapeXml(options.opening.slice(0, MAX_OPENING))}"/>` : "";
  return (
    `<Connect${actionAttr}><ConversationRelay url="${escapeXml(url)}" ttsProvider="${escapeXml(voice.provider)}" voice="${escapeXml(voice.voice)}"${elevenAttr} ` +
    `transcriptionProvider="Deepgram" speechModel="nova-3-general" language="en-US" interruptible="speech" ` +
    `dtmfDetection="true" reportInputDuringAgentSpeech="dtmf" hints="Bye-vocational,DRIVER,Providence,ESV,Lenexa"${welcomeAttr}${greetingAttr}>` +
    `${parameter}</ConversationRelay></Connect>`
  );
}

export function doneAction(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/agent?step=done`;
}

/** Greeting, schedule, and menu spoken by ConversationRelay itself, so it is the same voice as the rest of the call. */
export function relayMenuTwiml(requestUrl: string, callSid: string, greeting: string, voice: VoiceConfig = DEFAULT_VOICE): string {
  return twimlDocument(
    connectRelay(relaySocketUrl(requestUrl, callSid), { welcome: greeting, voice, action: doneAction(requestUrl), greetingInterruptible: true }),
  );
}

export function menuTwiml(requestUrl: string, callSid: string, greeting: string = greetingCopy(null, false), voice: VoiceConfig = DEFAULT_VOICE): string {
  return twimlDocument(
    `<Gather input="dtmf speech" numDigits="1" action="${escapeXml(menuAction(requestUrl))}" method="POST" timeout="5" speechTimeout="auto" language="en-US">` +
      say(greeting) +
      `</Gather>` +
      connectRelay(relaySocketUrl(requestUrl, callSid), { welcome: WELCOME, voice }),
  );
}

export function reportRedirect(requestUrl: string): string {
  const url = new URL(requestUrl);
  return twimlDocument(`<Redirect method="POST">${escapeXml(`${url.origin}/voice`)}</Redirect>`);
}

export function liveTwiml(requestUrl: string, callSid: string, opening: string, voice: VoiceConfig = DEFAULT_VOICE): string {
  const welcome = opening ? null : WELCOME;
  return twimlDocument(connectRelay(relaySocketUrl(requestUrl, callSid), { welcome, opening: opening || undefined, voice }));
}

export function recordAction(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/agent?step=recorded`;
}

export function recordingCallback(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/agent?step=recording`;
}

export function transcribeCallback(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/agent?step=transcript`;
}

/** After the relay hands off, or after press 2 on the gather menu, record up to ten minutes. */
export function recordMessageTwiml(requestUrl: string, demo = false): string {
  return twimlDocument(
    say(demo ? DEMO_MESSAGE_PROMPT : MESSAGE_PROMPT) +
      `<Record maxLength="${demo ? DEMO_RECORD_MAX_SECONDS : RECORD_MAX_SECONDS}" finishOnKey="#" playBeep="true" ` +
      `action="${escapeXml(recordAction(requestUrl))}" method="POST" ` +
      `recordingStatusCallback="${escapeXml(recordingCallback(requestUrl))}" recordingStatusCallbackMethod="POST" ` +
      `recordingStatusCallbackEvent="completed" transcribe="true" ` +
      `transcribeCallback="${escapeXml(transcribeCallback(requestUrl))}" transcribeCallbackMethod="POST"></Record>`,
  );
}

export function recordedThanksTwiml(demo = false): string {
  return twimlDocument(say(demo ? DEMO_MESSAGE_THANKS : MESSAGE_THANKS) + "<Hangup/>");
}

export function demoRefusedTwiml(text: string): string {
  return twimlDocument(say(text) + "<Hangup/>");
}

export function messageUnknownTwiml(): string {
  return twimlDocument(say(MESSAGE_UNKNOWN) + "<Hangup/>");
}

export async function handleAgent(request: Request, env: Env, deps: GreetingDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/agent") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const form = await readForm(request);
  if (form === "too_large") return new Response("Payload too large", { status: 413 });
  const valid = await twilioSignatureValid(env.TWILIO_AUTH_TOKEN ?? "", request.url, form, request.headers.get("X-Twilio-Signature"));
  if (!valid) {
    logEvent("signature_rejected");
    return new Response("Forbidden", { status: 403 });
  }
  const callSid = safeCallSid(form.get("CallSid"));
  const digits = (form.get("Digits") ?? "").trim();
  const speech = (form.get("SpeechResult") ?? "").trim();
  const step = url.searchParams.get("step");
  const voice = voiceConfig(env);
  if (step === "done") {
    // The relay session ended. Press 1 hands off to the emailed DRIVER report.
    // Press 2 hands off to a long recording. Anything else ends the call.
    const handoff = form.get("HandoffData") ?? "";
    if (handoff.includes('"report"')) {
      logEvent("agent_report", { via: "relay" });
      return twimlResponse(reportRedirect(request.url));
    }
    if (handoff.includes('"message"')) {
      logEvent("agent_message", { via: "relay" });
      return twimlResponse(recordMessageTwiml(request.url, await isDemoFrom(env, form, deps)));
    }
    return twimlResponse(twimlDocument("<Hangup/>"));
  }
  if (step === "recorded") {
    // The caller pressed pound. Thank him and hang up. The recording callback also saves the message.
    queueRecording(env, form, deps);
    logEvent("agent_message_recorded");
    return twimlResponse(recordedThanksTwiml(await isDemoFrom(env, form, deps)));
  }
  if (step === "recording") {
    // Hangup or a finished recording. Always 200, work continues in the background.
    queueRecording(env, form, deps);
    return new Response("ok", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  if (step === "transcript") {
    // Twilio finished (or failed) the Record transcription. Always 200. Never speak the words back.
    queueTranscription(env, form, deps);
    return new Response("ok", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  if (step !== "menu") {
    const relay = relayGreeting(env);
    logEvent("agent_menu", { mode: relay ? "relay" : "gather", tts: voice.provider.toLowerCase() });
    const opening = await greetingFor(env, (form.get("From") ?? "").trim(), deps, callSid);
    if (opening.refused) return twimlResponse(demoRefusedTwiml(opening.text));
    if (opening.demo) {
      const limit = setDemoTimeLimit(env, callSid, deps.fetch);
      if (deps.waitUntil) deps.waitUntil(limit);
    }
    const greeting = opening.text;
    return twimlResponse(relay ? relayMenuTwiml(request.url, callSid, greeting, voice) : menuTwiml(request.url, callSid, greeting, voice));
  }
  if (digits === "1" && (await isDemoFrom(env, form, deps))) {
    // The gather menu's report path is the old fixed-inbox DRIVER call. A demo guest asks on the live line instead.
    return twimlResponse(liveTwiml(request.url, callSid, "I pressed 1. I'd like a report emailed to me.", voice));
  }
  if (digits === "1") {
    logEvent("agent_report");
    return twimlResponse(reportRedirect(request.url));
  }
  if (digits === "2") {
    const from = (form.get("From") ?? "").trim();
    const data = deps.data ?? createPastoralData(env);
    const caller = from ? onTheLine(await data.findCaller(from), "calls") : null;
    if (!caller?.known) {
      logEvent("agent_message", { known: false });
      return twimlResponse(messageUnknownTwiml());
    }
    logEvent("agent_message", { known: true, demo: Boolean(caller.demo) });
    return twimlResponse(recordMessageTwiml(request.url, Boolean(caller.demo)));
  }
  logEvent("agent_connect", { opening: speech.length > 0 });
  return twimlResponse(liveTwiml(request.url, callSid, speech, voice));
}

function queueRecording(env: Env, form: URLSearchParams, deps: GreetingDeps): void {
  const work = processRecording(env, form, { fetchImpl: deps.fetch, data: deps.data });
  queueWork(work, deps, "process");
}

function queueTranscription(env: Env, form: URLSearchParams, deps: GreetingDeps): void {
  const work = processTranscription(env, form, { fetchImpl: deps.fetch, data: deps.data });
  queueWork(work, deps, "transcribe");
}

function queueWork(work: Promise<unknown>, deps: GreetingDeps, reason: string): void {
  if (deps.waitUntil) {
    deps.waitUntil(work.catch(() => { logEvent("agent_message_failed", { reason }); }));
    return;
  }
  work.catch(() => { logEvent("agent_message_failed", { reason }); });
}

export async function handleRelay(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected websocket", { status: 426 });
  const ok = await relaySignatureOk(env.TWILIO_AUTH_TOKEN ?? "", request);
  if (!ok) {
    logEvent("signature_rejected");
    return new Response("Forbidden", { status: 403 });
  }
  const callSid = decodeURIComponent(new URL(request.url).pathname.split("/").pop() ?? "");
  if (!CALL_SID.test(callSid) || !env.CALL_SESSION) return new Response("Not found", { status: 404 });
  const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromName(callSid));
  return stub.fetch(request);
}
