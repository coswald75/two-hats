// Twilio voice webhook. The TwiML goes back immediately. The plan is written and
// emailed in ctx.waitUntil so the call is not held open for the model.
import type { Caller } from "./directory.ts";
import { identifyCaller, meetingSentence } from "./directory.ts";
import { buildDriverPrompt, completeWithLlm, safetyFlags } from "./driver.ts";
import type { Env } from "./env.ts";
import { expandVerses } from "./esv.ts";
import { createMailer, fixedRecipient, sendPlan, type Mailer } from "./mail.ts";
import { escapeXml, gatherAction, say, twimlDocument, twimlResponse, twilioSignatureValid } from "./twilio.ts";

const MAX_BODY = 64 * 1024;
const MAX_SPEECH = 4_000;

export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export interface VoiceDeps {
  now?: () => Date;
  complete?: (prompt: { system: string; user: string }) => Promise<string>;
  mailer?: Mailer;
  fetch?: typeof fetch;
}

/** Event names only. A string is kept only when it is a short error code, never a transcript, plan, phone number, or key. */
function logEvent(event: string, fields: Record<string, number | boolean | string> = {}) {
  const safe: Record<string, number | boolean | string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") {
      safe[key] = /^[a-z0-9_]{1,80}$/.test(value) ? value : "unknown";
    } else {
      safe[key] = value;
    }
  }
  const line = JSON.stringify({ event, ...safe });
  if (event === "signature_rejected" || event === "plan_failed") console.error(line);
  else console.log(line);
}

async function readForm(request: Request): Promise<URLSearchParams | "too_large"> {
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

function greeting(caller: Caller): string {
  const hello = caller.matched
    ? `Hello, ${caller.firstName}.`
    : `Hello, ${caller.firstName}. This number is not on the sample list, so this call continues as the demo leader.`;
  return `${hello} ${meetingSentence(caller.meeting)}`;
}

/** Spoken immediately before <Gather>. This gather does not play a beep. */
const START_TALKING =
  "There's no beep, so just start talking whenever you're ready. Tell me who you're meeting and what it's about.";

function closing(caller: Caller, emergency: boolean, minorAbuse: boolean): string {
  const lines: string[] = [];
  if (emergency) {
    lines.push("If someone is in danger, hang up and call 911. If this is a mental health crisis, call or text 988. Tell your elders.");
  }
  if (minorAbuse) {
    lines.push("If this involves abuse of a minor, mandatory reporting may apply. Involve your elders right away.");
  }
  lines.push(`Thanks, ${caller.firstName}. Your DRIVER plan is on its way by email. Goodbye.`);
  return lines.join(" ");
}

function unavailable(caller: Caller, emergency: boolean, minorAbuse: boolean): string {
  const lines: string[] = [];
  if (emergency) {
    lines.push("If someone is in danger, hang up and call 911. If this is a mental health crisis, call or text 988. Tell your elders.");
  }
  if (minorAbuse) {
    lines.push("If this involves abuse of a minor, mandatory reporting may apply. Involve your elders right away.");
  }
  lines.push(`${caller.firstName}, I can't send the written plan just yet. Please try the call again later. Goodbye.`);
  return lines.join(" ");
}

function canDeliver(env: Env, deps: VoiceDeps): boolean {
  try {
    fixedRecipient(env.TEST_EMAIL_TO);
  } catch {
    return false;
  }
  if (deps.complete && deps.mailer) return true;
  if (!env.AGENTMAIL_API_KEY || !env.AGENTMAIL_INBOX_ID) return false;
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  if (provider === "openai") return Boolean(env.OPENAI_API_KEY);
  if (provider === "anthropic") return Boolean(env.ANTHROPIC_API_KEY);
  if (provider) return false;
  return Boolean(env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY);
}

async function deliver(env: Env, caller: Caller, speech: string, deps: VoiceDeps): Promise<void> {
  const safety = safetyFlags(speech);
  const prompt = buildDriverPrompt({
    churchName: caller.churchName,
    callerName: caller.name,
    speech,
    upcoming: caller.meeting ? meetingSentence(caller.meeting) : null,
    emergency: safety.emergency,
    minorAbuse: safety.minorAbuse,
  });
  // Workers rejects an unbound `fetch` passed as a callback (Illegal invocation).
  const fetchImpl = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const complete = deps.complete ?? ((built) => completeWithLlm(env, built, fetchImpl));
  const mailer = deps.mailer ?? createMailer(env, fetchImpl);
  const written = await complete(prompt);
  const body = await expandVerses(written, env.ESV_API_KEY, fetchImpl);
  await sendPlan(mailer, env.TEST_EMAIL_TO, { callerName: caller.name, churchName: caller.churchName, body });
  logEvent("plan_sent", { emergency: safety.emergency, minor_abuse: safety.minorAbuse });
}

export async function handleVoice(request: Request, env: Env, ctx: WaitUntil, deps: VoiceDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "")) {
    return new Response("Two Hats call line. POST /voice is the Twilio voice webhook.\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  if (url.pathname !== "/voice") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const form = await readForm(request);
  if (form === "too_large") return new Response("Payload too large", { status: 413 });

  const valid = await twilioSignatureValid(env.TWILIO_AUTH_TOKEN ?? "", request.url, form, request.headers.get("X-Twilio-Signature"));
  if (!valid) {
    logEvent("signature_rejected");
    return new Response("Forbidden", { status: 403 });
  }

  const now = deps.now?.() ?? new Date();
  const caller = identifyCaller(form.get("From"), now);
  const speech = (form.get("SpeechResult") ?? "").trim().slice(0, MAX_SPEECH);
  const heard = url.searchParams.get("step") === "heard" || speech.length > 0;

  if (!heard) {
    logEvent("greeting", { matched: caller.matched });
    const xml = twimlDocument(
      say(greeting(caller)) +
        say(START_TALKING) +
        `<Gather input="speech" action="${escapeXml(gatherAction(request.url))}" method="POST" speechTimeout="auto" language="en-US" timeout="8"></Gather>` +
        say("I didn't catch that. You can call again when you're ready. Goodbye.") +
        "<Hangup/>",
    );
    return twimlResponse(xml);
  }

  if (!speech) {
    logEvent("greeting", { matched: caller.matched, empty_speech: true });
    return twimlResponse(twimlDocument(say("I didn't catch that. You can call again when you're ready. Goodbye.") + "<Hangup/>"));
  }

  const safety = safetyFlags(speech);
  if (!canDeliver(env, deps)) {
    logEvent("plan_unavailable", { emergency: safety.emergency, minor_abuse: safety.minorAbuse });
    return twimlResponse(twimlDocument(say(unavailable(caller, safety.emergency, safety.minorAbuse)) + "<Hangup/>"));
  }

  const task = deliver(env, caller, speech, deps).catch((err: unknown) => {
    const reason = err instanceof Error ? err.message : "unknown";
    logEvent("plan_failed", { reason });
  });
  ctx.waitUntil(task);
  logEvent("plan_started", { emergency: safety.emergency, minor_abuse: safety.minorAbuse });
  return twimlResponse(twimlDocument(say(closing(caller, safety.emergency, safety.minorAbuse)) + "<Hangup/>"));
}
