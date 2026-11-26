// Inbound SMS and MMS for the Almost Analog agent. POST /sms is the number's messaging webhook.
// Known callers: pictures are saved privately, read by the model, logged in twohats.inbox_items,
// and the agent asks what to do with them. Unknown numbers: nothing personal is stored, teaching only.
// Texted replies follow SMS_REPLIES_ENABLED. When it is "true", the Worker texts back through the
// Twilio Messaging Service (the verified A2P campaign) after an empty TwiML response. When it is
// off, the reply goes to the caller's email on file, or is only stored. If a text comes back
// undelivered, the same reply is emailed so the caller is not left without an answer.
import type { Env } from "../env.ts";
import { createCallerMailer, createDemoMailer, DemoMailer, sanitizePlan, type Mailer } from "../mail.ts";
import { DEMO_EMAIL_LABEL, DEMO_TEXT_FULL, DEMO_TEXT_INTRO, DEMO_TEXT_NUMBER_FULL, emailIn } from "./demo.ts";
import { demoAdmit } from "./demo-gate.ts";
import { recordCallerUsage } from "./usage.ts";
import type { DriverPrompt } from "../driver.ts";
import { parseReportRequest, reportRecipient } from "./report.ts";
import { composeTeachingReply } from "./source-report.ts";
import { twilioSignatureValid } from "../twilio.ts";
import { createPastoralData } from "./data.ts";
import { agentModel } from "./llm.ts";
import { logEvent } from "./log.ts";
import { agentSystemPrompt } from "./prompt.ts";
import { withoutAiPrayer } from "./speak.ts";
import { normalizePhone } from "../directory.ts";
import { onTheLine, readForm } from "./route.ts";
import { AGENT_TOOL_SCHEMAS, runTool } from "./tools.ts";
import type { CallerRecord, PastoralData } from "./types.ts";
import { unknownCaller } from "./types.ts";

export const INBOX_BUCKET = "twohats-inbox";
const ANTHROPIC_VERSION = "2026-10-21";
const MAX_MEDIA = 5;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const PENDING_HOURS = 48;
const READABLE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf"]);
export const ASK = "What do you want me to do with this?";
const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

/** Approved first-text greeting. Three separate SMS, each 160 characters or less. */
export const WELCOME_TEXT_2 =
  "I can look up a team member, help you prep for a meeting, share birthdays and prayer needs, and email a study or DRIVER plan.";
export const WELCOME_TEXT_3 =
  "You can send a photo of something to me, and I can help you with it: a receipt, a Bible verse, really anything, in theory. Reply HELP for help, STOP to opt out.";
const WELCOME_HELP = "Reply HELP for help, STOP to opt out.";

/** Keep the first-name placeholder short so Text 1 stays one SMS. */
export function welcomeFirstName(name: string): string {
  const word = name.trim().split(/\s+/)[0] ?? "";
  const clean = word.replace(/[^A-Za-z'-]/g, "").slice(0, 12);
  return clean || "pastor";
}

export function welcomeText1(firstName: string): string {
  return `Hi ${welcomeFirstName(firstName)}, this is Two Hats. Text me about the church schedule, service times, recent sermons, or a teaching question. Msg and data rates may apply.`;
}

/** The three texts Chris approved. If photos are off for this line, Text 3 is only the HELP/STOP line. */
export function welcomeTexts(firstName: string, photos = true): string[] {
  return [welcomeText1(firstName), WELCOME_TEXT_2, photos ? WELCOME_TEXT_3 : WELCOME_HELP];
}

export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export interface SmsDeps {
  fetchImpl?: typeof fetch;
  data?: PastoralData;
  mailer?: Mailer;
  /** Test hook: the promise the background work runs on. */
  onBackground?: (work: Promise<void>) => void;
  /** Test hook: replace the pause between delivery-status checks. */
  sleep?: (ms: number) => Promise<void>;
  complete?: (prompt: DriverPrompt) => Promise<string>;
}

export interface InboundMedia {
  url: string;
  contentType: string;
}

export interface InboundSms {
  messageSid: string;
  from: string;
  to: string;
  body: string;
  media: InboundMedia[];
}

export interface Reading {
  kind: string;
  summary: string;
  text: string;
  vendor: string | null;
  date: string | null;
  amount: number | null;
  currency: string | null;
}

/** The switch for texted replies. Production sets this to "true" after A2P campaign verification. */
export function smsRepliesEnabled(env: Pick<Env, "SMS_REPLIES_ENABLED">): boolean {
  return (env.SMS_REPLIES_ENABLED ?? "").trim().toLowerCase() === "true";
}

export function parseInbound(form: URLSearchParams): InboundSms {
  const count = Math.min(Math.max(Number.parseInt(form.get("NumMedia") ?? "0", 10) || 0, 0), MAX_MEDIA);
  const media: InboundMedia[] = [];
  for (let i = 0; i < count; i += 1) {
    const url = (form.get(`MediaUrl${i}`) ?? "").trim();
    if (!/^https:\/\/api\.twilio\.com\//.test(url)) continue;
    media.push({ url, contentType: (form.get(`MediaContentType${i}`) ?? "").trim().toLowerCase() });
  }
  return {
    messageSid: (form.get("MessageSid") ?? form.get("SmsMessageSid") ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40),
    from: (form.get("From") ?? "").trim(),
    to: (form.get("To") ?? "").trim(),
    body: (form.get("Body") ?? "").trim().slice(0, 1_600),
    media,
  };
}

export async function handleSms(request: Request, env: Env, ctx: WaitUntil, deps: SmsDeps = {}): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const form = await readForm(request);
  if (form === "too_large") return new Response("Payload too large", { status: 413 });
  const valid = await twilioSignatureValid(env.TWILIO_AUTH_TOKEN ?? "", request.url, form, request.headers.get("X-Twilio-Signature"));
  if (!valid) {
    logEvent("signature_rejected");
    return new Response("Forbidden", { status: 403 });
  }
  const message = parseInbound(form);
  logEvent("sms_in", { media: message.media.length, text: message.body.length > 0 });
  const work = processSms(message, env, deps).catch(() => logEvent("sms_failed"));
  ctx.waitUntil(work);
  deps.onBackground?.(work);
  return new Response(EMPTY_TWIML, { headers: { "content-type": "text/xml; charset=utf-8" } });
}

export async function processSms(message: InboundSms, env: Env, deps: SmsDeps = {}): Promise<void> {
  const fetchImpl = deps.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const data = deps.data ?? createPastoralData(env, fetchImpl);
  let caller: CallerRecord | null = null;
  try {
    caller = message.from ? onTheLine(await data.findCaller(message.from), "texts") : null;
  } catch {
    caller = null;
  }
  if (caller?.demo) {
    await processDemoSms(message, env, caller, data, fetchImpl, deps);
    return;
  }
  if (!caller?.known || !caller.churchId) {
    // Unknown number: store nothing, never read the picture. Teaching answers only, and only by text once allowed.
    if (!message.body || !smsRepliesEnabled(env)) {
      logEvent("sms_unknown_ignored", { media: message.media.length });
      return;
    }
    const answer = await answerText(env, unknownCaller(), message.body, data, fetchImpl, deps);
    await sendSms(env, message.to, message.from, withCampaignPrefix(answer), fetchImpl);
    logEvent("sms_reply", { channel: "sms", known: false });
    return;
  }
  const store = new InboxStore(env, fetchImpl);
  if (smsRepliesEnabled(env) && !caller.smsWelcomeSentAt) {
    try {
      await sendWelcome(env, caller, message, store, fetchImpl);
    } catch {
      logEvent("sms_welcome_failed");
    }
  }
  if (message.media.length && caller.line?.photos === false) {
    // The church turned photo intake off: nothing is saved or read.
    logEvent("sms_media_off", { count: message.media.length });
    await reply(env, caller, message, "Photos by text are turned off for this line, so I didn't save that picture.", fetchImpl, deps);
    if (!message.body) return;
  } else if (message.media.length) {
    const summaries: string[] = [];
    const ids: string[] = [];
    for (const [index, item] of message.media.entries()) {
      const saved = await saveMedia(env, store, caller, message, item, index, fetchImpl);
      if (saved) {
        ids.push(saved.id);
        summaries.push(saved.line);
      }
    }
    logEvent("sms_media_saved", { count: ids.length });
    if (message.body && ids.length) {
      const outcome = await handleInstruction(env, store, caller, ids, message.body, summaries, fetchImpl, deps.mailer);
      await reply(env, caller, message, outcome, fetchImpl, deps);
      return;
    }
    const intro = ids.length ? `Got it. ${summaries.join(" ")}` : "I got your message, but I could not open the picture.";
    await reply(env, caller, message, ids.length ? `${intro} ${ASK}` : intro, fetchImpl, deps);
    return;
  }
  if (!message.body) return;
  const pending = await store.pending(caller);
  if (pending.length) {
    const outcome = await handleInstruction(
      env,
      store,
      caller,
      pending.map((row) => row.id),
      message.body,
      pending.map((row) => describeRow(row)),
      fetchImpl,
      deps.mailer,
    );
    await reply(env, caller, message, outcome, fetchImpl, deps);
    return;
  }
  const answer = await answerText(env, caller, message.body, data, fetchImpl, deps);
  await store.insert({
    church_id: caller.churchId,
    person_id: caller.personId,
    message_sid: message.messageSid || null,
    item_type: "text",
    body: message.body,
    status: "answered",
    handled_at: new Date().toISOString(),
  });
  await reply(env, caller, message, answer, fetchImpl, deps);
}

/**
 * The judge demo line by text. Nothing from the text or a photo is stored: the answer comes from the
 * made-up demo church and the public teaching library, and is texted back. An email address in the
 * same text is used for a report, labeled as a demo, within the number's daily email cap.
 */
export async function processDemoSms(message: InboundSms, env: Env, caller: CallerRecord, data: PastoralData, fetchImpl: typeof fetch, deps: SmsDeps = {}): Promise<void> {
  if (!smsRepliesEnabled(env)) {
    logEvent("sms_demo_ignored", { demo: true });
    return;
  }
  if (!message.body && !message.media.length) return;
  const admitted = await demoAdmit(env, "text", message.from);
  if (!admitted.ok) {
    if (admitted.notify) await sendSms(env, message.to, message.from, withCampaignPrefix(admitted.reason === "number" ? DEMO_TEXT_NUMBER_FULL : DEMO_TEXT_FULL), fetchImpl);
    logEvent("sms_demo_refused", { demo: true, reason: admitted.reason ?? "none" });
    return;
  }
  const guest: CallerRecord = { ...caller };
  const email = emailIn(message.body);
  if (email) guest.email = email;
  let mailer: Mailer | undefined = deps.mailer ? new DemoMailer(deps.mailer, DEMO_EMAIL_LABEL, async () => (await demoAdmit(env, "email", message.from)).ok) : undefined;
  if (!mailer) {
    try {
      mailer = createDemoMailer(env, DEMO_EMAIL_LABEL, fetchImpl, async () => (await demoAdmit(env, "email", message.from)).ok);
    } catch {
      mailer = undefined;
    }
  }
  const question = (email ? message.body.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ") : message.body).replace(/\s+/g, " ").trim();
  let answer: string;
  try {
    if (message.media.length) {
      answer = await demoPhotoAnswer(env, guest, message, question, data, fetchImpl, { ...deps, mailer });
    } else if (question.replace(/[^A-Za-z]/g, "").length >= 2) {
      answer = await answerText(env, guest, question, data, fetchImpl, { ...deps, mailer });
    } else {
      answer = email
        ? "Got your email. Text a question or ask for a meeting guide, and put your email in the same text, and I'll send a report labeled as a demo."
        : "Ask me about the demo church's calendar, look someone up, or ask a theology question.";
    }
  } catch {
    logEvent("sms_demo_failed", { demo: true });
    answer = "I could not finish that one. Try asking a shorter question.";
  }
  const text = admitted.first ? `${DEMO_TEXT_INTRO} ${answer}` : answer;
  await sendSms(env, message.to, message.from, withCampaignPrefix(withoutAiPrayer(text)), fetchImpl);
  logEvent("sms_reply", { channel: "sms", known: false, demo: true, media: message.media.length });
  await recordCallerUsage(env, guest.churchId, guest.personId, "Demo texts", message.media.length ? "photo" : "text", fetchImpl);
}

/** Read the first readable photo for the demo and answer from it. The picture is not saved. */
async function demoPhotoAnswer(env: Env, caller: CallerRecord, message: InboundSms, question: string, data: PastoralData, fetchImpl: typeof fetch, deps: SmsDeps): Promise<string> {
  for (const item of message.media.slice(0, 2)) {
    if (!READABLE.has(item.contentType)) continue;
    const bytes = await fetchMedia(env, item.url, fetchImpl);
    if (!bytes || bytes.byteLength > MAX_MEDIA_BYTES) continue;
    const reading = await readMedia(env, bytes, item.contentType, question, fetchImpl).catch(() => null);
    if (!reading) continue;
    logEvent("sms_demo_photo", { demo: true, kind: reading.kind.replace(/[^a-z_]/g, "").slice(0, 20) || "other" });
    const seen = `A photo they texted. What it shows: ${reading.summary.slice(0, 400)} Text in it: ${reading.text.slice(0, 2_500)}`;
    const ask = question
      ? `${question}\n\n${seen}`
      : `They texted a photo with no words. Say in a sentence what it shows, then offer one helpful thing you could do with it, like explaining a verse or turning notes into a study outline.\n\n${seen}`;
    return answerText(env, caller, ask, data, fetchImpl, deps);
  }
  return "I got your photo but could not read it. Try a clearer picture, a JPEG or PNG.";
}

function describeRow(row: PendingRow): string {
  const receipt = row.vendor || row.amount != null ? ` Receipt: ${[row.vendor, row.receipt_date, row.amount != null ? `$${row.amount}` : null].filter(Boolean).join(", ")}.` : "";
  return `${row.summary ?? "A picture."}${receipt}`;
}

async function saveMedia(
  env: Env,
  store: InboxStore,
  caller: CallerRecord,
  message: InboundSms,
  item: InboundMedia,
  index: number,
  fetchImpl: typeof fetch,
): Promise<{ id: string; line: string } | null> {
  const bytes = await fetchMedia(env, item.url, fetchImpl);
  if (!bytes) return null;
  const type = item.contentType || "application/octet-stream";
  const ext = type.split("/")[1]?.replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const path = `${caller.churchId}/${caller.personId ?? "caller"}/${message.messageSid || crypto.randomUUID()}-${index}.${ext}`;
  await store.upload(path, bytes, type);
  let reading: Reading | null = null;
  if (READABLE.has(type)) {
    try {
      reading = await readMedia(env, bytes, type, message.body, fetchImpl);
    } catch {
      logEvent("sms_vision_failed");
      reading = null;
    }
  }
  const id = await store.insert({
    church_id: caller.churchId!,
    person_id: caller.personId,
    message_sid: message.messageSid || null,
    item_type: "media",
    body: message.body || null,
    storage_path: path,
    content_type: type,
    kind: reading?.kind ?? null,
    extracted_text: reading?.text?.slice(0, 20_000) ?? null,
    summary: reading?.summary?.slice(0, 500) ?? null,
    vendor: reading?.vendor ?? null,
    receipt_date: reading?.date ?? null,
    amount: reading?.amount ?? null,
    currency: reading?.currency ?? null,
    status: reading ? "awaiting_instruction" : "unreadable",
  });
  if (!reading) return { id, line: "I saved the file but could not read it." };
  const receipt =
    reading.kind === "receipt"
      ? ` Receipt: ${[reading.vendor, reading.date, reading.amount != null ? `$${reading.amount.toFixed(2)}` : null].filter(Boolean).join(", ") || "no details found"}.`
      : "";
  return { id, line: `${reading.summary}${receipt}` };
}

/** Twilio media URLs are fetched with the account SID and auth token. Nothing is logged but the size. */
export async function fetchMedia(env: Env, url: string, fetchImpl: typeof fetch): Promise<Uint8Array | null> {
  const sid = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN ?? "";
  if (!sid || !token) {
    logEvent("sms_media_failed", { reason: "no_twilio_auth" });
    return null;
  }
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { authorization: `Basic ${btoa(`${sid}:${token}`)}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    logEvent("sms_media_failed", { reason: "unreachable" });
    return null;
  }
  if (!response.ok) {
    logEvent("sms_media_failed", { reason: `http_${response.status}` });
    return null;
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > MAX_MEDIA_BYTES) {
    logEvent("sms_media_failed", { reason: "too_large" });
    return null;
  }
  return buffer;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const READ_PROMPT = [
  "A pastor texted this to his assistant. Read it carefully, including handwriting.",
  "Return JSON only, no prose, with these keys:",
  '{"kind": "receipt" | "handwritten_note" | "document" | "photo" | "other",',
  ' "summary": "one plain sentence on what this is",',
  ' "text": "all readable text, transcribed",',
  ' "vendor": string or null, "date": "YYYY-MM-DD" or null, "amount": number or null (the total paid), "currency": "USD" or another code or null}',
  "Fill vendor, date, and amount only for a receipt or invoice. Never guess a value you cannot read; use null. Do not use an em dash.",
].join("\n");

export function parseReading(raw: string): Reading | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  const str = (key: string) => (typeof value[key] === "string" && (value[key] as string).trim() ? (value[key] as string).trim() : null);
  const date = str("date");
  const amount = typeof value.amount === "number" && Number.isFinite(value.amount) ? Math.round(value.amount * 100) / 100 : null;
  const kinds = ["receipt", "handwritten_note", "document", "photo", "other"];
  return {
    kind: kinds.includes(str("kind") ?? "") ? (str("kind") as string) : "other",
    summary: (str("summary") ?? "A picture.").replace(/\u2014/g, ", "),
    text: str("text") ?? "",
    vendor: str("vendor"),
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    amount,
    currency: str("currency"),
  };
}

export async function anthropic(env: Env, body: Record<string, unknown>, fetchImpl: typeof fetch): Promise<{ content?: Array<Record<string, unknown>>; stop_reason?: string }> {
  const key = env.ANTHROPIC_API_KEY ?? "";
  if (!key) throw new Error("anthropic_not_configured");
  const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
    body: JSON.stringify({ model: agentModel(env, "anthropic"), output_config: { effort: "low" }, ...body }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`anthropic_http_${response.status}`);
  return (await response.json()) as { content?: Array<Record<string, unknown>>; stop_reason?: string };
}

export function textOf(content: Array<Record<string, unknown>> | undefined): string {
  return (content ?? [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("")
    .trim();
}

export async function readMedia(env: Env, bytes: Uint8Array, type: string, caption: string, fetchImpl: typeof fetch): Promise<Reading | null> {
  const source = { type: "base64", media_type: type, data: toBase64(bytes) };
  const part = type === "application/pdf" ? { type: "document", source } : { type: "image", source };
  const prompt = caption ? `${READ_PROMPT}\nHis text with it: ${caption.slice(0, 500)}` : READ_PROMPT;
  const result = await anthropic(env, { max_tokens: 2_000, messages: [{ role: "user", content: [part, { type: "text", text: prompt }] }] }, fetchImpl);
  return parseReading(textOf(result.content));
}

const INSTRUCTION_PROMPT = [
  "A pastor texted pictures to his assistant and was asked what to do with them. Read his reply and choose one action.",
  "Return JSON only: {\"action\": \"keep\" | \"email\" | \"add_note\" | \"other\", \"person\": string or null, \"note\": string or null, \"reply\": string}",
  "keep: just save it (for example \"keep this\", \"save\", \"file it\").",
  "email: email him a summary.",
  "add_note: add it to a person's notes. person is the name he gave. note is a short factual note built from the picture.",
  "other: anything else. reply says, in one or two plain sentences, that it is saved and what you understood.",
  "reply is always one or two short plain sentences for him. Do not use an em dash. Never invent facts that are not in the summaries. You are an AI: never say you pray or will pray, and never add a blessing.",
].join("\n");

export interface Instruction {
  action: "keep" | "email" | "add_note" | "other";
  person: string | null;
  note: string | null;
  reply: string;
}

export function parseInstruction(raw: string): Instruction {
  const fallback: Instruction = { action: "keep", person: null, note: null, reply: "Saved." };
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return fallback;
  try {
    const value = JSON.parse(match[0]) as Record<string, unknown>;
    const action = ["keep", "email", "add_note", "other"].includes(String(value.action)) ? (value.action as Instruction["action"]) : "keep";
    const str = (key: string) => (typeof value[key] === "string" && (value[key] as string).trim() ? (value[key] as string).trim() : null);
    return { action, person: str("person"), note: str("note"), reply: (str("reply") ?? "Saved.").replace(/\u2014/g, ", ") };
  } catch {
    return fallback;
  }
}

export async function handleInstruction(
  env: Env,
  store: InboxStore,
  caller: CallerRecord,
  ids: string[],
  text: string,
  summaries: string[],
  fetchImpl: typeof fetch,
  mailer?: Mailer,
): Promise<string> {
  const keyword = /^\s*(keep( this| it)?|save( this| it)?|file( this| it)?|store( this| it)?)\s*[.!]?\s*$/i.test(text);
  let decision: Instruction;
  if (keyword) decision = { action: "keep", person: null, note: null, reply: "Saved." };
  else {
    try {
      const result = await anthropic(
        env,
        { max_tokens: 400, system: INSTRUCTION_PROMPT, messages: [{ role: "user", content: `Pictures:\n${summaries.join("\n")}\n\nHis reply: ${text.slice(0, 1_000)}` }] },
        fetchImpl,
      );
      decision = parseInstruction(textOf(result.content));
    } catch {
      decision = { action: "other", person: null, note: null, reply: "Saved. I could not work out the rest just now." };
    }
  }
  const handled = new Date().toISOString();
  if (decision.action === "email") {
    if (!caller.email) {
      await store.update(ids, { status: "kept", instruction: text, handled_at: handled });
      return "Saved. There is no email on file for you, so I could not send it.";
    }
    const rows = await store.byIds(ids);
    const body = rows
      .map((row, i) => [`Item ${i + 1}: ${describeRow(row)}`, row.extracted_text ? `Text:\n${row.extracted_text}` : ""].filter(Boolean).join("\n"))
      .join("\n\n");
    const send = mailer ?? createCallerMailer(env, fetchImpl);
    await send.send({ to: caller.email, subject: "Two Hats: what you texted in", text: sanitizePlan(body || summaries.join("\n")) });
    await store.update(ids, { status: "emailed", instruction: text, handled_at: handled });
    logEvent("sms_action", { action: "email" });
    return "Emailed you a summary.";
  }
  if (decision.action === "add_note") {
    const match = decision.person ? await store.findPerson(caller.churchId!, decision.person) : [];
    if (match.length !== 1 || !caller.personId) {
      logEvent("sms_action", { action: "add_note_unmatched", matches: match.length });
      return match.length > 1
        ? `More than one person matches ${decision.person}. Text back the full name and I will add it.`
        : `I don't have notes on that person yet, so I could not add it. Text back the full name of someone on file.`;
    }
    await store.addNote(caller.churchId!, match[0]!, caller.personId, (decision.note ?? summaries.join(" ")).slice(0, 2_000));
    await store.update(ids, { status: "noted", instruction: text, handled_at: handled });
    logEvent("sms_action", { action: "add_note" });
    return decision.reply || "Added to his notes.";
  }
  await store.update(ids, { status: "kept", instruction: text, handled_at: handled });
  logEvent("sms_action", { action: decision.action });
  return decision.action === "keep" ? "Saved." : decision.reply;
}

/** A text question, answered with the same tools as the phone. PIN-protected callers get teaching only by text. */
export async function answerText(env: Env, caller: CallerRecord, question: string, data: PastoralData, fetchImpl: typeof fetch, deps: SmsDeps = {}): Promise<string> {
  const pinOk = caller.known && !caller.pinHash;
  const system = `${agentSystemPrompt(caller, pinOk, "sms")}\n\nThis question came in by text message. For a teaching, doctrine, sermon, or resources question, call search_teaching once with the question and then wait; the text reply and any source report are written for you. For meeting prep or a DRIVER plan, call email_report. Otherwise answer in plain text, at most four short sentences. Do not list sources, titles, or authors in a text. Mention an emailed report only if a tool has already confirmed it was sent. A PIN cannot be keyed by text.`;
  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [{ role: "user", content: question.slice(0, 1_500) }];
  for (let round = 0; round < 4; round += 1) {
    const result = await anthropic(env, { max_tokens: 800, system, tools: AGENT_TOOL_SCHEMAS, messages }, fetchImpl);
    const uses = (result.content ?? []).filter((part) => part.type === "tool_use");
    if (!uses.length || result.stop_reason !== "tool_use") return textOf(result.content) || "I could not find an answer to that.";
    const teaching = teachingQuestionFromTools(uses, question);
    if (teaching) {
      const composed = await composeTeachingReply({
        env,
        caller,
        question: teaching,
        data,
        fetchImpl,
        complete: deps.complete,
        mailer: deps.mailer,
        to: reportRecipient(env, caller),
      });
      return composed.sms;
    }
    messages.push({ role: "assistant", content: result.content });
    const results = [];
    for (const use of uses) {
      const output = await runTool(String(use.name), (use.input as Record<string, unknown>) ?? {}, { env, caller, pinOk, data, fetchImpl, channel: "sms" });
      results.push({ type: "tool_result", tool_use_id: use.id, content: output });
    }
    messages.push({ role: "user", content: results });
  }
  return "I could not finish that one. Try asking a shorter question.";
}

function teachingQuestionFromTools(uses: Array<Record<string, unknown>>, fallback: string): string | null {
  for (const use of uses) {
    const name = String(use.name ?? "");
    const input = (use.input as Record<string, unknown> | undefined) ?? {};
    if (name === "search_teaching") {
      return String(input.query ?? fallback).trim().slice(0, 500) || fallback;
    }
    if (name === "email_report") {
      const request = parseReportRequest(input);
      if (request && request.kind === "study") return request.topic || fallback;
    }
  }
  return null;
}

/** Texts back when the campaign is approved, otherwise emails the caller, otherwise only stores. */
export async function reply(env: Env, caller: CallerRecord, message: InboundSms, text: string, fetchImpl: typeof fetch, deps: SmsDeps = {}): Promise<string> {
  text = withCampaignPrefix(withoutAiPrayer(text));
  const mailer = deps.mailer;
  if (smsRepliesEnabled(env)) {
    const sid = await sendSms(env, message.to, message.from, text, fetchImpl);
    logEvent("sms_reply", { channel: "sms", known: true });
    if (sid && caller.email) {
      const delivered = await smsWasDelivered(env, sid, fetchImpl, deps.sleep);
      if (!delivered) await emailUndelivered(env, caller, text, fetchImpl, mailer);
    }
    return "sms";
  }
  if (caller.email) {
    const send = mailer ?? createCallerMailer(env, fetchImpl);
    await send.send({
      to: caller.email,
      subject: "Two Hats: reply to your text",
      text: sanitizePlan(`${text}\n\nReply by texting the Two Hats number. Texted replies from Two Hats turn on once carrier registration is approved.`),
    });
    logEvent("sms_reply", { channel: "email", known: true });
    return "email";
  }
  logEvent("sms_reply", { channel: "stored", known: true });
  return "stored";
}

/** Texts the approved welcome once, then stamps sms_welcome_sent_at so it does not repeat. */
export async function sendWelcome(
  env: Env,
  caller: CallerRecord,
  message: InboundSms,
  store: InboxStore,
  fetchImpl: typeof fetch,
): Promise<void> {
  const texts = welcomeTexts(caller.firstName, caller.line?.photos !== false);
  for (const text of texts) {
    await sendSms(env, message.to, message.from, text, fetchImpl);
  }
  try {
    await store.markWelcomeSent(message.from);
  } catch {
    logEvent("sms_welcome_unmarked");
  }
  caller.smsWelcomeSentAt = new Date().toISOString();
  logEvent("sms_welcome", { photos: caller.line?.photos !== false });
}

/** Turn kebab-case titles like "the-offer" into readable words. */
export function formatOutboundSms(text: string): string {
  return text
    .replace(/"([a-z0-9]+(?:-[a-z0-9]+)+)"/g, (_, slug: string) => `"${titleFromSlug(slug)}"`)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1_500);
}

/** Replies start with the campaign name, matching the registered A2P samples. Welcome texts are left alone. */
export function withCampaignPrefix(text: string): string {
  const cleaned = formatOutboundSms(text);
  if (!cleaned || /two hats/i.test(cleaned)) return cleaned;
  return `Two Hats: ${cleaned}`.slice(0, 1_500);
}

function titleFromSlug(slug: string): string {
  return slug.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export async function sendSms(env: Env, from: string, to: string, text: string, fetchImpl: typeof fetch): Promise<string> {
  const sid = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN ?? "";
  if (!sid || !token || !from || !to) throw new Error("sms_not_configured");
  const params = new URLSearchParams({ To: to, Body: formatOutboundSms(text) });
  const messagingService = env.TWILIO_MESSAGING_SERVICE_SID?.trim() ?? "";
  if (messagingService) {
    params.set("MessagingServiceSid", messagingService);
    params.set("From", from);
  } else {
    params.set("From", from);
  }
  const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { authorization: `Basic ${btoa(`${sid}:${token}`)}`, "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`twilio_sms_http_${response.status}`);
  try {
    const body = (await response.json()) as { sid?: string };
    return (body.sid ?? "").trim();
  } catch {
    return "";
  }
}

const FAILED_SMS = new Set(["undelivered", "failed"]);
const FINAL_SMS = new Set(["delivered", "undelivered", "failed", "canceled"]);

/** Wait briefly for a delivery receipt. Carriers often reject a filtered message within a couple of seconds. */
async function smsWasDelivered(env: Env, messageSid: string, fetchImpl: typeof fetch, sleep: (ms: number) => Promise<void> = sleepMs): Promise<boolean> {
  const sid = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN ?? "";
  const safe = messageSid.replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  if (!sid || !token || !safe) return true;
  let status = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await sleep(2_000);
    try {
      const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages/${encodeURIComponent(safe)}.json`, {
        headers: { authorization: `Basic ${btoa(`${sid}:${token}`)}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) continue;
      const body = (await response.json()) as { status?: string };
      status = (body.status ?? "").trim().toLowerCase();
      if (FINAL_SMS.has(status)) return !FAILED_SMS.has(status);
    } catch {
      // Try again. A missed check should not email a text that may still be on its way.
    }
  }
  return !FAILED_SMS.has(status);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function emailUndelivered(env: Env, caller: CallerRecord, text: string, fetchImpl: typeof fetch, mailer?: Mailer): Promise<void> {
  if (!caller.email) return;
  try {
    const send = mailer ?? createCallerMailer(env, fetchImpl);
    await send.send({
      to: caller.email,
      subject: "Two Hats: your text reply",
      text: sanitizePlan(`${formatOutboundSms(text)}

This is the reply I tried to text you. It didn't go through, so I'm sending it here.`),
    });
    logEvent("sms_reply", { channel: "email_fallback", known: true });
  } catch {
    logEvent("sms_fallback_failed");
  }
}

interface PendingRow {
  id: string;
  summary: string | null;
  vendor: string | null;
  receipt_date: string | null;
  amount: number | null;
  extracted_text?: string | null;
}

/** PostgREST and Storage writes for the inbox. service_role only. */
export class InboxStore {
  env: Env;
  fetchImpl: typeof fetch;
  constructor(env: Env, fetchImpl: typeof fetch) {
    this.env = env;
    // Called as a free function: a Workers fetch called as this.fetchImpl() throws Illegal invocation.
    this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => fetchImpl(input, init);
  }
  private base(): string {
    const origin = (this.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
    if (!origin || !this.env.SUPABASE_AGENT_KEY) throw new Error("supabase_not_configured");
    return origin;
  }
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.env.SUPABASE_AGENT_KEY ?? "";
    return { apikey: key, authorization: `Bearer ${key}`, "accept-profile": "twohats", "content-profile": "twohats", "content-type": "application/json", ...extra };
  }
  private async call(path: string, init: RequestInit): Promise<unknown> {
    const response = await this.fetchImpl(`${this.base()}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`supabase_http_${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
  async upload(path: string, bytes: Uint8Array, type: string): Promise<void> {
    const key = this.env.SUPABASE_AGENT_KEY ?? "";
    const safe = path.split("/").map(encodeURIComponent).join("/");
    const response = await this.fetchImpl(`${this.base()}/storage/v1/object/${INBOX_BUCKET}/${safe}`, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": type, "x-upsert": "true" },
      body: bytes as unknown as BodyInit,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`storage_http_${response.status}`);
  }
  async findByMessageSid(sid: string): Promise<{ id: string; body: string | null; storage_path: string | null } | null> {
    if (!sid) return null;
    try {
      const rows = ((await this.call(`/rest/v1/inbox_items?message_sid=eq.${encodeURIComponent(sid)}&select=id,body,storage_path&limit=1`, { headers: this.headers() })) ?? []) as { id: string; body: string | null; storage_path: string | null }[];
      return rows[0] ?? null;
    } catch {
      return null;
    }
  }
  async existsByMessageSid(sid: string): Promise<boolean> {
    return Boolean(await this.findByMessageSid(sid));
  }
  async insert(row: Record<string, unknown>): Promise<string> {

    const rows = (await this.call("/rest/v1/inbox_items?select=id", {
      method: "POST",
      headers: this.headers({ prefer: "return=representation" }),
      body: JSON.stringify(row),
    })) as { id: string }[];
    return rows[0]!.id;
  }
  async update(ids: string[], patch: Record<string, unknown>): Promise<void> {
    if (!ids.length) return;
    await this.call(`/rest/v1/inbox_items?id=in.(${ids.map(encodeURIComponent).join(",")})`, {
      method: "PATCH",
      headers: this.headers({ prefer: "return=minimal" }),
      body: JSON.stringify(patch),
    });
  }
  async pending(caller: CallerRecord): Promise<PendingRow[]> {
    if (!caller.churchId || !caller.personId) return [];
    const since = new Date(Date.now() - PENDING_HOURS * 3_600_000).toISOString();
    return ((await this.call(
      `/rest/v1/inbox_items?church_id=eq.${encodeURIComponent(caller.churchId)}&person_id=eq.${encodeURIComponent(caller.personId)}&status=eq.awaiting_instruction&created_at=gte.${encodeURIComponent(since)}&select=id,summary,vendor,receipt_date,amount&order=created_at.desc&limit=5`,
      { headers: this.headers() },
    )) ?? []) as PendingRow[];
  }
  async byIds(ids: string[]): Promise<PendingRow[]> {
    if (!ids.length) return [];
    return ((await this.call(`/rest/v1/inbox_items?id=in.(${ids.map(encodeURIComponent).join(",")})&select=id,summary,vendor,receipt_date,amount,extracted_text`, {
      headers: this.headers(),
    })) ?? []) as PendingRow[];
  }
  async findPerson(churchId: string, name: string): Promise<string[]> {
    const words = name.split(/\s+/).map((w) => w.replace(/[^A-Za-z'-]/g, "")).filter((w) => w.length >= 2).slice(0, 2);
    if (!words.length) return [];
    const like = (column: string, word: string) => `${column}.ilike.*${encodeURIComponent(word)}*`;
    const filter = words.length === 1 ? `or=(${like("first_name", words[0]!)},${like("last_name", words[0]!)})` : `and=(${like("first_name", words[0]!)},${like("last_name", words[1]!)})`;
    const rows = ((await this.call(`/rest/v1/people?church_id=eq.${encodeURIComponent(churchId)}&${filter}&select=id&limit=3`, { headers: this.headers() })) ?? []) as { id: string }[];
    return rows.map((row) => row.id);
  }
  async addNote(churchId: string, personId: string, authorId: string, body: string): Promise<void> {
    await this.call("/rest/v1/pastoral_notes", {
      method: "POST",
      headers: this.headers({ prefer: "return=minimal" }),
      body: JSON.stringify({ church_id: churchId, person_id: personId, author_id: authorId, body, visibility: "leaders" }),
    });
  }
  async markWelcomeSent(phone: string): Promise<void> {
    const normalized = normalizePhone(phone);
    if (!normalized) return;
    await this.call(`/rest/v1/agent_callers?phone=eq.${encodeURIComponent(normalized)}`, {
      method: "PATCH",
      headers: this.headers({ prefer: "return=minimal" }),
      body: JSON.stringify({ sms_welcome_sent_at: new Date().toISOString() }),
    });
  }
}
