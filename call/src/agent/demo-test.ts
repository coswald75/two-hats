// Self-test for the judge demo line. Off unless the DEMO_TEST_TOKEN secret is set (32+ characters),
// and every request needs that token. It places a scripted test call or text from one of our own
// Twilio numbers, reads back the result, and checks that the team's numbers still route as before.
// It never returns a team member's phone number, and it never calls or texts a team member.
import type { Env } from "../env.ts";
import { normalizePhone } from "../directory.ts";
import { createPastoralData } from "./data.ts";
import { greetingFor } from "./route.ts";
import { processDemoSms, type InboundSms } from "./sms.ts";
import { logEvent } from "./log.ts";

const LINE = "+19135132698";
const TWILIO = "https://api.twilio.com/2010-04-01";

async function tokenOk(env: Env, header: string | null): Promise<boolean> {
  const want = env.DEMO_TEST_TOKEN ?? "";
  if (want.length < 32 || !header?.startsWith("Bearer ")) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(header.slice(7))), crypto.subtle.digest("SHA-256", enc.encode(want))]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

function twilioAuth(env: Env): { account: string; header: string } {
  const account = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  return { account, header: `Basic ${btoa(`${account}:${env.TWILIO_AUTH_TOKEN ?? ""}`)}` };
}

async function twilio(env: Env, path: string, form?: Record<string, string>): Promise<unknown> {
  const { account, header } = twilioAuth(env);
  const response = await fetch(`${TWILIO}/Accounts/${account}${path}`, {
    method: form ? "POST" : "GET",
    headers: { authorization: header, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`twilio_${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Our own numbers only, and never one that is on the team's caller list. */
async function ownTestNumber(env: Env, from: string): Promise<string> {
  const number = normalizePhone(from);
  const owned = (await twilio(env, `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}`)) as { incoming_phone_numbers?: unknown[] };
  if (!owned.incoming_phone_numbers?.length) throw new Error("not_our_number");
  const caller = await createPastoralData(env).findCaller(number);
  if (caller?.known && !caller.demo) throw new Error("team_number");
  return number;
}

const SCRIPT = [
  "What's on the calendar this week?",
  "What's the phone number for Walt Hammond?",
  "What does total depravity mean?",
];

function scriptTwiml(lines: string[]): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<Response><Pause length="16"/>${lines
    .map((line) => {
      const digits = /^DTMF:([0-9w#*]{1,12})$/.exec(line);
      return digits ? `<Play digits="${digits[1]}"/><Pause length="5"/>` : `<Say voice="Polly.Matthew">${esc(line)}</Say><Pause length="14"/>`;
    })
    .join("")}<Say voice="Polly.Matthew">Thanks, goodbye.</Say><Pause length="2"/><Hangup/></Response>`;
}

async function deepgram(env: Env, bytes: ArrayBuffer): Promise<string | null> {
  const key = env.DEEPGRAM_API_KEY?.trim();
  if (!key) return null;
  const response = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&diarize=true", {
    method: "POST",
    headers: { authorization: `Token ${key}`, "content-type": "audio/mpeg" },
    body: bytes,
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> } };
  return data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? null;
}

export async function handleDemoTest(request: Request, env: Env): Promise<Response> {
  if (!(await tokenOk(env, request.headers.get("authorization")))) return new Response("Not found", { status: 404 });
  const body = (request.method === "POST" ? await request.json().catch(() => ({})) : {}) as Record<string, unknown>;
  const op = String(body.op ?? new URL(request.url).searchParams.get("op") ?? "");
  logEvent("demo_test", { op: op.replace(/[^a-z_]/g, "").slice(0, 20) || "none" });
  try {
    if (op === "numbers") {
      const data = (await twilio(env, "/IncomingPhoneNumbers.json?PageSize=20")) as { incoming_phone_numbers?: { phone_number: string; friendly_name: string }[] };
      return Response.json({ numbers: (data.incoming_phone_numbers ?? []).map((n) => ({ phone: n.phone_number, name: n.friendly_name })) });
    }
    if (op === "call") {
      const from = await ownTestNumber(env, String(body.from ?? ""));
      const lines = Array.isArray(body.lines) && body.lines.length ? body.lines.map((l) => String(l).slice(0, 200)).slice(0, 6) : SCRIPT;
      const call = (await twilio(env, "/Calls.json", { From: from, To: LINE, Twiml: scriptTwiml(lines), Record: "true", TimeLimit: "330" })) as { sid: string };
      return Response.json({ sid: call.sid });
    }
    if (op === "call_result") {
      const sid = String(body.sid ?? "");
      if (!/^CA[0-9a-f]{32}$/i.test(sid)) return Response.json({ error: "bad sid" }, { status: 400 });
      const call = (await twilio(env, `/Calls/${sid}.json`)) as { status: string; duration: string | null };
      const recs = (await twilio(env, `/Calls/${sid}/Recordings.json`)) as { recordings?: { sid: string; duration: string }[] };
      const rec = recs.recordings?.[0];
      let transcript: string | null = null;
      if (rec && body.transcribe !== false) {
        const { account, header } = twilioAuth(env);
        const audio = await fetch(`${TWILIO}/Accounts/${account}/Recordings/${rec.sid}.mp3`, { headers: { authorization: header } });
        if (audio.ok) transcript = await deepgram(env, await audio.arrayBuffer());
      }
      return Response.json({ status: call.status, duration: call.duration, recording: rec?.sid ?? null, transcript });
    }
    if (op === "delete_recording") {
      const sid = String(body.recording ?? "");
      if (!/^RE[0-9a-f]{32}$/i.test(sid)) return Response.json({ error: "bad sid" }, { status: 400 });
      const { account, header } = twilioAuth(env);
      const gone = await fetch(`${TWILIO}/Accounts/${account}/Recordings/${sid}.json`, { method: "DELETE", headers: { authorization: header } });
      return Response.json({ deleted: gone.status === 204 });
    }
    if (op === "sms") {
      const from = await ownTestNumber(env, String(body.from ?? ""));
      const sent = (await twilio(env, "/Messages.json", { From: from, To: LINE, Body: String(body.body ?? "").slice(0, 600) })) as { sid: string };
      return Response.json({ sid: sent.sid });
    }
    if (op === "inbox") {
      const to = await ownTestNumber(env, String(body.number ?? ""));
      const list = (await twilio(env, `/Messages.json?To=${encodeURIComponent(to)}&PageSize=8`)) as { messages?: { body: string; date_created: string; status: string; from: string }[] };
      return Response.json({ messages: (list.messages ?? []).map((m) => ({ at: m.date_created, status: m.status, from: m.from, body: m.body })) });
    }
    if (op === "sms_dry") {
      // Runs the demo text path with a made-up number and returns the reply instead of sending it.
      const replies: string[] = [];
      const intercept: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("api.twilio.com") && url.endsWith("/Messages.json") && init?.method === "POST") {
          replies.push(new URLSearchParams(String(init.body)).get("Body") ?? "");
          return Response.json({ sid: "SMdry", status: "queued" });
        }
        return fetch(input, init);
      };
      const from = String(body.from ?? "+15005550006");
      const caller = await createPastoralData(env, intercept).findCaller(from);
      if (!caller?.demo) return Response.json({ error: "not a demo number" }, { status: 400 });
      const message: InboundSms = { messageSid: `SMdry${Date.now()}`, from, to: LINE, body: String(body.body ?? "").slice(0, 1_600), media: [] };
      const started = Date.now();
      await processDemoSms(message, env, caller, createPastoralData(env, intercept), intercept);
      return Response.json({ ms: Date.now() - started, replies });
    }
    if (op === "route_check") {
      // The team's own numbers: each must still be a known team caller with his usual greeting.
      const base = (env.SUPABASE_URL ?? "").replace(/\/+$/, "");
      const key = env.SUPABASE_AGENT_KEY ?? "";
      const rows = (await (await fetch(`${base}/rest/v1/agent_callers?select=phone,church_id&church_id=neq.${env.DEMO_LINE_CHURCH_ID ?? ""}&limit=50`, { headers: { apikey: key, authorization: `Bearer ${key}`, "accept-profile": "twohats" } })).json()) as { phone: string }[];
      const data = createPastoralData(env);
      const results = [];
      for (const row of rows) {
        const caller = await data.findCaller(row.phone);
        const greeting = await greetingFor(env, row.phone, { data });
        results.push({ first: caller?.firstName ?? null, known: Boolean(caller?.known), demo: Boolean(caller?.demo), greeting: greeting.text.slice(0, 60) });
      }
      return Response.json({ count: results.length, results });
    }
    if (op === "recent_calls") {
      // Calls to the line. Only the last four digits of the caller, so a team number never comes back whole.
      const list = (await twilio(env, `/Calls.json?To=${encodeURIComponent(LINE)}&PageSize=12`)) as { calls?: { sid: string; from: string; start_time: string; duration: string; status: string }[] };
      return Response.json({ calls: (list.calls ?? []).map((c) => ({ sid: c.sid, from: `...${c.from.slice(-4)}`, start: c.start_time, duration: c.duration, status: c.status })) });
    }
    if (op === "call_events") {
      // The webhooks Twilio sent for one call: path, step, status, and the relay's session fields. No speech text.
      const sid = String(body.sid ?? "");
      if (!/^CA[0-9a-f]{32}$/i.test(sid)) return Response.json({ error: "bad sid" }, { status: 400 });
      const data = (await twilio(env, `/Calls/${sid}/Events.json?PageSize=50`)) as { events?: { request?: { url?: string; parameters?: Record<string, string> }; response?: { response_code?: number; content_type?: string; response_body?: string } }[] };
      const keep = /^(CallStatus|SessionStatus|SessionDuration|HandoffData|ErrorCode|ErrorMessage|Digits|RecordingDuration|direction|CallDuration|SpeechResult)$/;
      const events = (data.events ?? []).map((e) => {
        const params: Record<string, string> = {};
        for (const [k, v] of Object.entries(e.request?.parameters ?? {})) if (keep.test(k)) params[k] = k === "SpeechResult" ? `${String(v).length} chars` : String(v).slice(0, 200);
        const url = e.request?.url ?? "";
        return { path: url.replace(/^https:\/\/[^/]+/, "").slice(0, 80), params, code: e.response?.response_code ?? null, body: (e.response?.response_body ?? "").replace(/<Say[^>]*>[\s\S]*?<\/Say>/g, "<Say/>").replace(/welcomeGreeting="[^"]*"/, 'welcomeGreeting="..."').slice(0, 600) };
      });
      const notices = (await twilio(env, `/Notifications.json?PageSize=20`).catch(() => ({ notifications: [] }))) as { notifications?: { call_sid: string; error_code: string; message_text: string; date_created: string }[] };
      return Response.json({ events, notifications: (notices.notifications ?? []).filter((n) => n.call_sid === sid).map((n) => ({ code: n.error_code, at: n.date_created, text: decodeURIComponent(n.message_text ?? "").slice(0, 300) })) });
    }
    if (op === "insights") {
      const sid = String(body.sid ?? "");
      if (!/^CA[0-9a-f]{32}$/i.test(sid)) return Response.json({ error: "bad sid" }, { status: 400 });
      const { header } = twilioAuth(env);
      const r = await fetch(`https://insights.twilio.com/v1/Voice/${sid}/Summary`, { headers: { authorization: header } });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      return Response.json({ status: r.status, tags: j.tags ?? null, properties: j.properties ?? null, carrier_edge: j.carrier_edge ?? null, from_carrier: (j.from as Record<string, unknown> | undefined)?.carrier ?? null, call_type: j.call_type ?? null });
    }
    if (op === "stats") {
      if (!env.DEMO_GATE) return Response.json({ error: "no gate" });
      const stub = env.DEMO_GATE.get(env.DEMO_GATE.idFromName("demo-line"));
      return stub.fetch("https://demo-gate/", { method: "POST", body: JSON.stringify({ op: "stats" }) });
    }
    return Response.json({ error: "unknown op" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message.slice(0, 300) : "failed" }, { status: 500 });
  }
}
