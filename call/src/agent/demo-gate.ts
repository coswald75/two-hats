// Daily caps for the judge demo line, kept in one Durable Object so counts are exact.
// Numbers are stored only as a short salted hash. Counts reset each Chicago day.
import type { Env } from "../env.ts";
import { normalizePhone } from "../directory.ts";
import { chicagoDate } from "./church.ts";
import { logEvent } from "./log.ts";
import { DEMO_CALL_SECONDS } from "./demo.ts";

export type DemoKind = "call" | "text" | "email";

export interface DemoLimits {
  callsPerNumber: number;
  textsPerNumber: number;
  emailsPerNumber: number;
  callSecondsPerDay: number;
  textsPerDay: number;
  emailsPerDay: number;
}

export interface Admission {
  ok: boolean;
  /** "number" when this number is at its own cap, "global" when the whole demo is. */
  reason?: "number" | "global";
  /** True the first time this number uses this kind today (texts use it for the intro line). */
  first?: boolean;
  /** True only the first time a refusal is sent today, so a blocked number is not answered again and again. */
  notify?: boolean;
}

function positive(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function demoLimits(env: Partial<Record<string, string | undefined>>): DemoLimits {
  return {
    callsPerNumber: positive(env.DEMO_CALLS_PER_NUMBER, 3),
    textsPerNumber: positive(env.DEMO_TEXTS_PER_NUMBER, 20),
    emailsPerNumber: positive(env.DEMO_EMAILS_PER_NUMBER, 5),
    callSecondsPerDay: positive(env.DEMO_CALL_MINUTES_PER_DAY, 60) * 60,
    textsPerDay: positive(env.DEMO_TEXTS_PER_DAY, 300),
    emailsPerDay: positive(env.DEMO_EMAILS_PER_DAY, 100),
  };
}

interface Usage {
  calls: number;
  texts: number;
  emails: number;
  refusedCall?: boolean;
  refusedText?: boolean;
  refusedEmail?: boolean;
}

export interface GateState {
  day: string;
  numbers: Record<string, Usage>;
  calls: number;
  callSeconds: number;
  texts: number;
  emails: number;
  refused: number;
  /** Seconds held for a call still in progress, keyed by CallSid. */
  pending: Record<string, number>;
  /** Open web demo emails, counted separately from the phone demo line. */
  webEmails?: number;
  webVisitors?: Record<string, number>;
}

export function emptyState(day: string): GateState {
  return { day, numbers: {}, calls: 0, callSeconds: 0, texts: 0, emails: 0, refused: 0, pending: {}, webEmails: 0, webVisitors: {} };
}

/** Open web demo emails: 2 per visitor (hashed IP) and 20 for the whole demo per Chicago day. */
export const WEB_DEMO_EMAILS_PER_VISITOR = 2;
export const WEB_DEMO_EMAILS_PER_DAY = 20;

export function admitWebEmail(state: GateState, visitor: string, visitorCap = WEB_DEMO_EMAILS_PER_VISITOR, dayCap = WEB_DEMO_EMAILS_PER_DAY): Admission {
  const visitors = (state.webVisitors ??= {});
  state.webEmails ??= 0;
  const mine = visitors[visitor] ?? 0;
  if (mine >= visitorCap) return { ok: false, reason: "number" };
  if (state.webEmails >= dayCap) return { ok: false, reason: "global" };
  visitors[visitor] = mine + 1;
  state.webEmails += 1;
  return { ok: true, first: mine === 0 };
}

/** Give back a turn when the send then failed, so a broken request does not use up the cap. */
export function refundWebEmail(state: GateState, visitor: string): void {
  const visitors = (state.webVisitors ??= {});
  state.webEmails ??= 0;
  const mine = visitors[visitor] ?? 0;
  if (mine > 0) visitors[visitor] = mine - 1;
  if (state.webEmails > 0) state.webEmails -= 1;
}

/** Pure counting rule, so it can be tested without a Durable Object. */
export function admit(state: GateState, kind: DemoKind, who: string, limits: DemoLimits, callSid?: string): Admission {
  const mine = (state.numbers[who] ??= { calls: 0, texts: 0, emails: 0 });
  const refuse = (reason: "number" | "global", flag: "refusedCall" | "refusedText" | "refusedEmail"): Admission => {
    state.refused += 1;
    const notify = !mine[flag];
    mine[flag] = true;
    return { ok: false, reason, notify };
  };
  if (kind === "call") {
    if (callSid && state.pending[callSid] !== undefined) return { ok: true, first: false };
    if (mine.calls >= limits.callsPerNumber) return refuse("number", "refusedCall");
    if (state.callSeconds + 60 > limits.callSecondsPerDay) return refuse("global", "refusedCall");
    mine.calls += 1;
    state.calls += 1;
    state.callSeconds += DEMO_CALL_SECONDS;
    if (callSid) state.pending[callSid] = DEMO_CALL_SECONDS;
    return { ok: true, first: mine.calls === 1 };
  }
  if (kind === "text") {
    if (mine.texts >= limits.textsPerNumber) return refuse("number", "refusedText");
    if (state.texts >= limits.textsPerDay) return refuse("global", "refusedText");
    mine.texts += 1;
    state.texts += 1;
    return { ok: true, first: mine.texts === 1 };
  }
  if (mine.emails >= limits.emailsPerNumber) return refuse("number", "refusedEmail");
  if (state.emails >= limits.emailsPerDay) return refuse("global", "refusedEmail");
  mine.emails += 1;
  state.emails += 1;
  return { ok: true, first: mine.emails === 1 };
}

/** A finished call gives back the part of its five-minute hold it did not use. */
export function endCall(state: GateState, callSid: string, seconds: number): void {
  const held = state.pending[callSid];
  if (held === undefined) return;
  delete state.pending[callSid];
  const used = Math.min(Math.max(Math.round(seconds) || 0, 0), held);
  state.callSeconds = Math.max(0, state.callSeconds - held + used);
}

export class DemoGate implements DurableObject {
  private ctx: DurableObjectState;
  private env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  private async state(): Promise<GateState> {
    const today = chicagoDate(new Date());
    const saved = await this.ctx.storage.get<GateState>("state");
    return saved && saved.day === today ? saved : emptyState(today);
  }

  async fetch(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => ({}))) as { op?: string; kind?: DemoKind; who?: string; callSid?: string; seconds?: number };
    const state = await this.state();
    if (body.op === "admit" && body.who && (body.kind === "call" || body.kind === "text" || body.kind === "email")) {
      const result = admit(state, body.kind, body.who, demoLimits(this.env as unknown as Record<string, string>), body.callSid);
      await this.ctx.storage.put("state", state);
      return Response.json(result);
    }
    if (body.op === "end" && body.callSid) {
      endCall(state, body.callSid, Number(body.seconds ?? 0));
      await this.ctx.storage.put("state", state);
      return Response.json({ ok: true });
    }
    if (body.op === "admit_web_email" && body.who) {
      const result = admitWebEmail(state, body.who);
      await this.ctx.storage.put("state", state);
      return Response.json(result);
    }
    if (body.op === "refund_web_email" && body.who) {
      refundWebEmail(state, body.who);
      await this.ctx.storage.put("state", state);
      return Response.json({ ok: true });
    }
    if (body.op === "stats") {
      return Response.json({ day: state.day, numbers: Object.keys(state.numbers).length, calls: state.calls, callMinutes: Math.round(state.callSeconds / 60), texts: state.texts, emails: state.emails, webEmails: state.webEmails ?? 0, refused: state.refused });
    }
    return Response.json({ error: "unknown op" }, { status: 400 });
  }
}

export async function phoneKey(phone: string): Promise<string> {
  const normalized = normalizePhone(phone) || phone.trim();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`two-hats-demo:${normalized}`));
  return [...new Uint8Array(digest)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function gateStub(env: Pick<Env, "DEMO_GATE">) {
  if (!env.DEMO_GATE) return null;
  return env.DEMO_GATE.get(env.DEMO_GATE.idFromName("demo-line"));
}

/** Ask the gate. Without a gate binding (tests), everything is allowed. A gate error also allows, and is logged. */
export async function demoAdmit(env: Pick<Env, "DEMO_GATE">, kind: DemoKind, phone: string, callSid?: string): Promise<Admission> {
  const stub = gateStub(env);
  if (!stub) return { ok: true, first: true };
  try {
    const response = await stub.fetch("https://demo-gate/", { method: "POST", body: JSON.stringify({ op: "admit", kind, who: await phoneKey(phone), callSid }) });
    const result = (await response.json()) as Admission;
    logEvent("demo_usage", { demo: true, kind, ok: result.ok, reason: result.reason ?? "none" });
    return result;
  } catch {
    logEvent("demo_gate_failed", { kind });
    return { ok: true, first: false };
  }
}

export async function demoCallEnded(env: Pick<Env, "DEMO_GATE">, callSid: string, seconds: number): Promise<void> {
  const stub = gateStub(env);
  if (!stub) return;
  try {
    await stub.fetch("https://demo-gate/", { method: "POST", body: JSON.stringify({ op: "end", callSid, seconds }) });
    logEvent("demo_call_ended", { demo: true, seconds: Math.round(seconds) });
  } catch {
    logEvent("demo_gate_failed", { kind: "end" });
  }
}

/** Caps for emailed reports from the open web demo, keyed by the visitor hash (not a phone). */
export async function demoWebEmailAdmit(env: Pick<Env, "DEMO_GATE">, visitor: string): Promise<Admission> {
  const stub = gateStub(env);
  if (!stub) return { ok: true, first: true };
  try {
    const response = await stub.fetch("https://demo-gate/", { method: "POST", body: JSON.stringify({ op: "admit_web_email", who: visitor }) });
    const result = (await response.json()) as Admission;
    logEvent("demo_usage", { demo: true, kind: "web_email", ok: result.ok, reason: result.reason ?? "none" });
    return result;
  } catch {
    logEvent("demo_gate_failed", { kind: "web_email" });
    return { ok: true, first: false };
  }
}

export async function demoWebEmailRefund(env: Pick<Env, "DEMO_GATE">, visitor: string): Promise<void> {
  const stub = gateStub(env);
  if (!stub) return;
  try {
    await stub.fetch("https://demo-gate/", { method: "POST", body: JSON.stringify({ op: "refund_web_email", who: visitor }) });
  } catch {
    logEvent("demo_gate_failed", { kind: "web_email_refund" });
  }
}
