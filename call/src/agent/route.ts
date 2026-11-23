// Twilio voice webhook for the live assistant. /voice stays the one-turn DRIVER path.
import type { Env } from "../env.ts";
import { escapeXml, say, twilioSignatureValid, twimlDocument, twimlResponse } from "../twilio.ts";
import { createChurchInfo, type ChurchInfo } from "./church.ts";
import { createPastoralData } from "./data.ts";
import { logEvent } from "./log.ts";
import type { CallerRecord, PastoralData } from "./types.ts";

const MAX_BODY = 64 * 1024;
const MAX_OPENING = 500;
const CALL_SID = /^CA[A-Za-z0-9]{8,34}$/;

export const MENU_COPY = "Press 1 if you need something emailed to you, or stay on the line to talk in real time.";
const GREETING_BUDGET_MS = 2_500;
const ANNOUNCEMENT_CACHE_MS = 60_000;
const announcementCache = new Map<string, { text: string; at: number }>();

/** Exactly what the caller hears before the menu. */
export function greetingCopy(firstName: string | null, announcement: string): string {
  const hello = firstName ? `Hey ${firstName}.` : "Welcome to Two Hats.";
  return [hello, announcement.trim(), MENU_COPY].filter(Boolean).join(" ");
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

async function cachedAnnouncement(church: ChurchInfo, churchId: string | null): Promise<string> {
  const key = churchId ?? "public";
  const hit = announcementCache.get(key);
  if (hit && Date.now() - hit.at < ANNOUNCEMENT_CACHE_MS) return hit.text;
  const text = (await church.announcement(churchId)).spoken;
  announcementCache.set(key, { text, at: Date.now() });
  return text;
}

export function clearAnnouncementCache(): void {
  announcementCache.clear();
}

export interface GreetingDeps {
  data?: PastoralData;
  church?: ChurchInfo;
  budgetMs?: number;
}

/** Caller by number, then that church's announcement. Any failure or slow read falls back to a plain welcome. */
export async function buildGreeting(env: Env, from: string, deps: GreetingDeps = {}): Promise<string> {
  const data = deps.data ?? createPastoralData(env);
  const church = deps.church ?? createChurchInfo(env);
  const budget = deps.budgetMs ?? GREETING_BUDGET_MS;
  const started = Date.now();
  const caller: CallerRecord | null = from ? await withBudget(data.findCaller(from), null, budget, "caller") : null;
  const known = Boolean(caller?.known);
  const firstName = known && caller?.firstName && caller.firstName !== "pastor" ? caller.firstName : null;
  const remaining = Math.max(budget - (Date.now() - started), 300);
  const announcement = church.configured() ? await withBudget(cachedAnnouncement(church, known ? caller!.churchId : null), "", remaining, "announcement") : "";
  logEvent("agent_greeting", { known, announcement: announcement.length > 0 });
  return greetingCopy(firstName, announcement);
}

const WELCOME = "I'm here. What's your question?";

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

function connectRelay(url: string, welcome: string | null, opening?: string): string {
  const welcomeAttr = welcome ? ` welcomeGreeting="${escapeXml(welcome)}"` : "";
  const parameter = opening ? `<Parameter name="opening" value="${escapeXml(opening.slice(0, MAX_OPENING))}"/>` : "";
  return (
    `<Connect><ConversationRelay url="${escapeXml(url)}" ttsProvider="Amazon" voice="Joanna-Neural" ` +
    `transcriptionProvider="Deepgram" speechModel="nova-3-general" language="en-US" interruptible="speech" ` +
    `dtmfDetection="true" reportInputDuringAgentSpeech="dtmf" hints="Bye-vocational,DRIVER,Providence,ESV"${welcomeAttr}>` +
    `${parameter}</ConversationRelay></Connect>`
  );
}

export function menuTwiml(requestUrl: string, callSid: string, greeting: string = greetingCopy(null, "")): string {
  return twimlDocument(
    `<Gather input="dtmf speech" numDigits="1" action="${escapeXml(menuAction(requestUrl))}" method="POST" timeout="5" speechTimeout="auto" language="en-US">` +
      say(greeting) +
      `</Gather>` +
      connectRelay(relaySocketUrl(requestUrl, callSid), WELCOME),
  );
}

export function reportRedirect(requestUrl: string): string {
  const url = new URL(requestUrl);
  return twimlDocument(`<Redirect method="POST">${escapeXml(`${url.origin}/voice`)}</Redirect>`);
}

export function liveTwiml(requestUrl: string, callSid: string, opening: string): string {
  const welcome = opening ? null : WELCOME;
  return twimlDocument(connectRelay(relaySocketUrl(requestUrl, callSid), welcome, opening || undefined));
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
  const menu = url.searchParams.get("step") === "menu";
  if (!menu) {
    logEvent("agent_menu");
    const greeting = await buildGreeting(env, (form.get("From") ?? "").trim(), deps);
    return twimlResponse(menuTwiml(request.url, callSid, greeting));
  }
  if (digits === "1") {
    logEvent("agent_report");
    return twimlResponse(reportRedirect(request.url));
  }
  logEvent("agent_connect", { opening: speech.length > 0 });
  return twimlResponse(liveTwiml(request.url, callSid, speech));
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
