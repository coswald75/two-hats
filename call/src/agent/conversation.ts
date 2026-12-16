import { type CallFacts } from "./church.ts";
import { onTheLine } from "./route.ts";
import { pinMatches } from "./pin.ts";
import { admitsGap, isMissingInfo, lastAsked, offersPassAlong, passAlongAnswer, PASS_ALONG_NO, PASS_ALONG_OFFER, PASS_ALONG_YES } from "./pass-along.ts";
import { agentSystemPrompt, isTeachingSpeech } from "./prompt.ts";
import { spokenText, TokenBuffer } from "./speak.ts";
import type { CallerRecord, ChatMessage, PastoralData, ToolCall } from "./types.ts";
import { isToolName, unknownCaller } from "./types.ts";
import { logEvent } from "./log.ts";
import { MESSAGE_HANDOFF, MESSAGE_UNKNOWN } from "./message.ts";
import { DEMO_CALL_SECONDS, DEMO_END_HANDOFF, DEMO_GREETING, DEMO_QUIET_END, DEMO_SILENCE_PROMPTS, DEMO_STILL_THERE, DEMO_WARN, DEMO_WARN_SECONDS, DEMO_WRAP } from "./demo.ts";

export interface Outbound {
  text(token: string, last: boolean): void;
  /** End the relay session and hand the call back to TwiML with this data. */
  end?(handoffData: string): void;
}

export interface RelayInbound {
  type?: string;
  from?: string;
  callSid?: string;
  voicePrompt?: string;
  last?: boolean;
  digit?: string;
  utteranceUntilInterrupt?: string;
  connectionType?: string;
  customParameters?: { opening?: string };
}

export interface StreamResult {
  text: string;
  toolCalls: ToolCall[];
  stop: "end" | "tool_use";
}

export interface ToolExtras {
  facts?: CallFacts | null;
  already?: Set<string>;
}

export interface ConversationDeps {
  data: PastoralData;
  stream: (system: string, messages: ChatMessage[], onText: (delta: string) => void, signal: AbortSignal, speed?: "fast" | "default", demo?: boolean) => Promise<StreamResult>;
  runTool: (name: string, input: Record<string, unknown>, caller: CallerRecord, pinOk: boolean, extras?: ToolExtras) => Promise<string>;
  prefetch?: (churchId: string | null) => Promise<CallFacts>;
  /** Stores a yes for the pastor to review. Must not email, text, or message anyone. */
  savePassAlong?: (caller: CallerRecord, question: string) => Promise<void>;
  /** How long to wait after a tool is chosen before speaking a filler. Tests can shorten this. */
  fillerDelayMs?: number;
  /** Clock for the demo call limit. Tests can move it. */
  now?: () => number;
  /** Pause after the demo wrap-up line before the call is ended, so it is heard. */
  wrapDelayMs?: number;
}

export const TOOL_FILLERS = ["Let me pull that up.", "One moment.", "I'll check.", "Give me a second.", "Looking that up now."];

/** Speak a filler only if the answer is not ready by this time after a tool is chosen. */
export const FILLER_DELAY_MS = 1_500;

export function toolFiller(index = 0): string {
  return TOOL_FILLERS[Math.abs(index) % TOOL_FILLERS.length];
}

export interface Snapshot {
  caller: CallerRecord;
  phone: string | null;
  pinOk: boolean;
  digits: string;
  pinAttempts: number;
  messages: ChatMessage[];
  toolsUsed: string[];
  partial: string;
  logged: boolean;
  facts?: CallFacts | null;
  callSid?: string | null;
  /** Demo calls only: when the call connected, and whether the one-minute notice was given. */
  startedAt?: number | null;
  warned?: boolean;
  ended?: boolean;
  /** Set after the dead-end offer, until he says yes or no or asks something else. */
  passAlong?: { question: string } | null;
}

const MAX_MESSAGES = 24;
const MAX_SPEECH = 2_000;

export function callSummary(tools: string[]): string {
  const used = tools.filter((name) => isToolName(name));
  return used.length ? `Live conversation. Tools: ${used.join(", ")}. No transcript stored.` : "Live conversation. No transcript stored.";
}

export class Conversation {
  caller: CallerRecord = unknownCaller();
  phone: string | null = null;
  pinOk = false;
  digits = "";
  pinAttempts = 0;
  messages: ChatMessage[] = [];
  toolsUsed: string[] = [];
  partial = "";
  logged = false;
  facts: CallFacts | null = null;
  callSid: string | null = null;
  startedAt: number | null = null;
  warned = false;
  ended = false;
  /** Check-ins in a row with nothing heard. Reset when the caller speaks or presses a key. */
  quietPrompts = 0;
  /** What the line said last, so the silence timer can wait until it has finished speaking. */
  lastSpoken = "";
  /** The question waiting on a yes or no after the dead-end offer. */
  passAlong: { question: string } | null = null;
  private cancel = 0;
  private deps: ConversationDeps;

  constructor(deps: ConversationDeps) {
    this.deps = deps;
  }

  snapshot(): Snapshot {
    return {
      caller: this.caller,
      phone: this.phone,
      pinOk: this.pinOk,
      digits: this.digits,
      pinAttempts: this.pinAttempts,
      messages: this.messages,
      toolsUsed: this.toolsUsed,
      partial: this.partial,
      logged: this.logged,
      facts: this.facts,
      callSid: this.callSid,
      startedAt: this.startedAt,
      warned: this.warned,
      ended: this.ended,
      passAlong: this.passAlong,
    };
  }

  restore(snapshot: Snapshot): void {
    this.caller = snapshot.caller;
    this.phone = snapshot.phone;
    this.pinOk = snapshot.pinOk;
    this.digits = snapshot.digits;
    this.pinAttempts = snapshot.pinAttempts;
    this.messages = snapshot.messages;
    this.toolsUsed = snapshot.toolsUsed;
    this.partial = snapshot.partial;
    this.logged = snapshot.logged;
    this.facts = snapshot.facts ?? null;
    this.callSid = snapshot.callSid ?? null;
    this.startedAt = snapshot.startedAt ?? null;
    this.warned = snapshot.warned ?? false;
    this.ended = snapshot.ended ?? false;
    this.passAlong = snapshot.passAlong ?? null;
  }

  private clock(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /** Seconds since a demo call connected. Zero for a real caller. */
  demoSeconds(): number {
    if (!this.caller.demo || this.startedAt === null) return 0;
    return Math.max(0, (this.clock() - this.startedAt) / 1000);
  }

  /** Say the demo wrap-up, then end the session so the call hangs up. */
  async wrapUp(outbound: Outbound): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.say(outbound, DEMO_WRAP);
    logEvent("demo_call_wrap", { demo: true });
    const delay = this.deps.wrapDelayMs ?? 6_000;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    outbound.end?.(DEMO_END_HANDOFF);
  }

  /** Stop the in-flight reply and keep only what the caller actually heard. */
  interrupt(utterance: string): void {
    this.cancel += 1;
    this.quietPrompts = 0;
    const heard = utterance.trim();
    logEvent("agent_interrupt", { heardChars: heard.length, demo: Boolean(this.caller.demo) });
    const source = this.partial;
    if (!source && !heard) return;
    let kept = heard || source;
    if (heard && source) {
      const at = source.indexOf(heard);
      kept = at >= 0 ? source.slice(0, at + heard.length) : heard;
    }
    this.commitPartial(kept);
  }

  async handle(message: RelayInbound, outbound: Outbound, signal: AbortSignal): Promise<void> {
    if (message.type === "setup") {
      await this.setup(message, outbound, signal);
      return;
    }
    if (message.type === "prompt") {
      if (message.last === false) return;
      const speech = (message.voicePrompt ?? "").trim();
      // Length only, never the words.
      logEvent("agent_heard", { chars: speech.length, words: speech ? speech.split(/\s+/).length : 0, demo: Boolean(this.caller.demo) });
      if (!speech) return;
      this.quietPrompts = 0;
      await this.turn(speech, outbound, signal);
      return;
    }
    if (message.type === "dtmf") {
      this.quietPrompts = 0;
      await this.digit(message.digit ?? "", outbound);
    }
  }

  /** Seconds the silence timer should wait: roughly how long the last line takes to say, plus the quiet gap. */
  silenceDelayMs(quietSeconds: number): number {
    const words = this.lastSpoken.trim() ? this.lastSpoken.trim().split(/\s+/).length : 0;
    return Math.round((words / 2.6 + quietSeconds) * 1000);
  }

  /** The caller has said nothing for a while on a demo call: check in, never leave dead air. False when it should not. */
  async stillThere(outbound: Outbound): Promise<boolean> {
    if (!this.caller.demo || this.ended || this.demoSeconds() >= DEMO_CALL_SECONDS) return false;
    if (this.quietPrompts >= DEMO_SILENCE_PROMPTS) {
      // Still nothing after the check-ins: end politely rather than hold the line open in silence.
      this.ended = true;
      logEvent("agent_silence_end", { demo: true });
      this.say(outbound, DEMO_QUIET_END);
      const delay = this.deps.wrapDelayMs ?? 6_000;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      outbound.end?.(DEMO_END_HANDOFF);
      return false;
    }
    this.quietPrompts += 1;
    logEvent("agent_silence_prompt", { demo: true, count: this.quietPrompts });
    this.say(outbound, DEMO_STILL_THERE);
    return true;
  }

  private async setup(message: RelayInbound, outbound: Outbound, signal: AbortSignal): Promise<void> {
    const from = message.from?.trim() || "";
    if (from) this.phone = from;
    if (message.callSid) this.callSid = message.callSid;
    const found = from ? onTheLine(await this.deps.data.findCaller(from), "calls") : null;
    const next = found ?? unknownCaller();
    const samePerson = Boolean(next.personId && next.personId === this.caller.personId);
    this.caller = next;
    if (!samePerson) this.pinOk = next.known && !next.pinHash;
    if (next.demo && this.startedAt === null) this.startedAt = this.clock();
    if (next.demo && message.connectionType !== "reconnect") this.lastSpoken = DEMO_GREETING;
    if (message.connectionType === "reconnect") return;
    if (this.deps.prefetch) {
      try {
        this.facts = await this.deps.prefetch(this.caller.churchId);
      } catch {
        this.facts = null;
      }
    }
    const opening = message.customParameters?.opening?.trim();
    if (opening) await this.turn(opening, outbound, signal);
  }

  private async digit(digit: string, outbound: Outbound): Promise<void> {
    // The menu: 1 before the conversation starts (and outside PIN entry) means an emailed report.
    // The relay stays up and asks for the topic; email_report does the rest.
    if (digit === "1" && !this.messages.length && !this.digits && this.caller.line?.pressOne !== false) {
      logEvent("agent_report_key", { known: this.caller.known });
      if (!this.caller.known) {
        this.say(outbound, "Reports are for the pastors on the team list. You can ask what's coming up at Providence.");
        return;
      }
      const ask = "Sure. What should the report be about?";
      this.messages.push({ role: "user", content: "(I pressed 1 for an emailed report.)" }, { role: "assistant", content: ask });
      this.say(outbound, ask);
      return;
    }
    if (digit === "2" && !this.messages.length && !this.digits) {
      logEvent("agent_message_key", { known: this.caller.known });
      if (!this.caller.known) {
        this.say(outbound, MESSAGE_UNKNOWN);
        return;
      }
      outbound.end?.(MESSAGE_HANDOFF);
      return;
    }
    if (!this.caller.pinHash || this.pinOk || this.pinAttempts >= 5) return;
    if (digit === "*" || digit === "#") {
      this.digits = "";
      return;
    }
    if (!/^[0-9]$/.test(digit)) return;
    this.digits += digit;
    if (this.digits.length < 4) return;
    const attempt = this.digits;
    this.digits = "";
    const ok = await pinMatches(attempt, this.caller.pinHash);
    if (ok) {
      this.pinOk = true;
      this.pinAttempts = 0;
      this.say(outbound, "Thank you.");
      logEvent("agent_pin", { ok: true });
      return;
    }
    this.pinAttempts += 1;
    this.say(outbound, this.pinAttempts >= 5 ? "That PIN didn't match. I can still help with a teaching question." : "That PIN didn't match. Please try again.");
    logEvent("agent_pin", { ok: false });
  }

  private say(outbound: Outbound, line: string): void {
    const text = spokenText(line);
    if (text) this.lastSpoken = text;
    if (text) outbound.text(text, false);
    outbound.text("", true);
  }

  private commitPartial(text: string): void {
    const clean = spokenText(text).trim();
    this.partial = "";
    if (!clean) return;
    const last = this.messages.at(-1);
    if (last?.role === "assistant" && last.content === clean) return;
    this.messages.push({ role: "assistant", content: clean });
    this.trim();
  }

  /** Yes saves the question for review and says so. No stays on the call. Anything else is a new question. */
  private async answerPassAlong(speech: string, outbound: Outbound): Promise<boolean> {
    if (!this.passAlong) return false;
    const answer = passAlongAnswer(speech);
    if (answer === "yes") {
      const question = this.passAlong.question;
      this.passAlong = null;
      try {
        await this.deps.savePassAlong?.(this.caller, question);
      } catch {
        logEvent("pass_along_unsaved", { reason: "save" });
      }
      this.messages.push({ role: "assistant", content: PASS_ALONG_YES });
      this.say(outbound, PASS_ALONG_YES);
      return true;
    }
    if (answer === "no") {
      this.passAlong = null;
      this.messages.push({ role: "assistant", content: PASS_ALONG_NO });
      this.say(outbound, PASS_ALONG_NO);
      return true;
    }
    this.passAlong = null;
    return false;
  }

  private offerPassAlong(outbound: Outbound, question: string): void {
    this.passAlong = { question };
    this.messages.push({ role: "assistant", content: PASS_ALONG_OFFER });
    this.say(outbound, PASS_ALONG_OFFER);
    this.partial = "";
    this.trim();
  }

  private trim(): void {
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES);
  }

  private async turn(speech: string, outbound: Outbound, signal: AbortSignal): Promise<void> {
    if (this.caller.demo && (this.ended || this.demoSeconds() >= DEMO_CALL_SECONDS)) {
      await this.wrapUp(outbound);
      return;
    }
    const token = this.cancel;
    const still = () => token === this.cancel && !signal.aborted;
    this.messages.push({ role: "user", content: speech.slice(0, MAX_SPEECH) });
    this.trim();
    if (await this.answerPassAlong(speech, outbound)) return;
    let streamed = "";
    const buffer = new TokenBuffer();
    let fillerTimer: ReturnType<typeof setTimeout> | undefined;
    let fillerSpoken = false;
    const clearFiller = () => {
      if (fillerTimer) {
        clearTimeout(fillerTimer);
        fillerTimer = undefined;
      }
    };
    const armFiller = () => {
      if (fillerTimer || fillerSpoken || streamed.trim()) return;
      const delay = this.deps.fillerDelayMs ?? FILLER_DELAY_MS;
      fillerTimer = setTimeout(() => {
        fillerTimer = undefined;
        if (!still() || streamed.trim() || fillerSpoken) return;
        fillerSpoken = true;
        this.say(outbound, toolFiller(this.toolsUsed.length + this.cancel));
      }, delay);
    };
    const flush = (delta: string, last: boolean) => {
      if (!still()) return;
      if (delta) {
        clearFiller();
        streamed += delta;
        this.partial = spokenText(streamed).trim();
        outbound.text(delta, false);
      }
      if (last) outbound.text("", true);
    };
    const teaching = isTeachingSpeech(speech) || this.toolsUsed.includes("search_teaching");
    try {
    for (let round = 0; round < 4 && still(); round++) {
      let result: StreamResult;
      const speed = teaching || this.toolsUsed.includes("search_teaching") ? "default" : "fast";
      try {
        result = await this.deps.stream(
          agentSystemPrompt(this.caller, this.pinOk, "voice", this.facts),
          this.messages,
          (delta) => {
            const piece = buffer.push(delta);
            if (piece) flush(piece, false);
          },
          signal,
          speed,
          this.caller.demo,
        );
      } catch (error) {
        if (!still() || (error instanceof Error && error.name === "AbortError")) return;
        logEvent("agent_turn_failed", { reason: "stream" });
        this.say(outbound, "I lost my place. Please say that again.");
        return;
      }
      if (!still()) return;
      const tail = buffer.finish();
      if (tail) flush(tail, false);
      if (result.toolCalls.length) {
        if (streamed.trim()) flush("", true);
        else armFiller();
        const blocks: Extract<ChatMessage, { role: "assistant" }>["content"] = spokenText(result.text).trim()
          ? [{ type: "text", text: spokenText(result.text) }, ...result.toolCalls.map((call) => ({ type: "tool_use" as const, id: call.id, name: call.name, input: call.input }))]
          : result.toolCalls.map((call) => ({ type: "tool_use" as const, id: call.id, name: call.name, input: call.input }));
        this.messages.push({ role: "assistant", content: blocks });
        const already = new Set<string>();
        const jobs = result.toolCalls.map((call) => {
          const repeat = call.name === "church_info" && already.has("church_info");
          already.add(call.name);
          return { call, repeat };
        });
        const results = await Promise.all(
          jobs.map(async ({ call, repeat }) => {
            let content = "That tool is not available.";
            if (!still()) return { type: "tool_result" as const, tool_use_id: call.id, content };
            if (repeat) {
              content = "You already have that church fact from earlier in this call. Answer from it. Do not call church_info again.";
            } else {
              try {
                content = await this.deps.runTool(call.name, call.input, this.caller, this.pinOk, { facts: this.facts, already });
                if (isToolName(call.name) && !this.toolsUsed.includes(call.name)) this.toolsUsed.push(call.name);
              } catch {
                content = "That lookup is not available right now.";
                logEvent("agent_tool_failed", { tool: isToolName(call.name) ? call.name : "unknown" });
              }
            }
            return { type: "tool_result" as const, tool_use_id: call.id, content: content.slice(0, MAX_SPEECH) };
          }),
        );
        if (!still()) return;
        this.messages.push({ role: "user", content: results });
        if (results.length > 0 && results.every((row) => isMissingInfo(row.content))) {
          clearFiller();
          this.offerPassAlong(outbound, lastAsked(this.messages));
          return;
        }
        streamed = "";
        this.partial = "";
        continue;
      }
      const spoken = spokenText(result.text).trim() || spokenText(streamed).trim();
      const heard = spokenText(streamed).trim();
      if (spoken && offersPassAlong(spoken)) {
        this.passAlong = { question: lastAsked(this.messages) };
        if (!heard) {
          this.messages.push({ role: "assistant", content: PASS_ALONG_OFFER });
          this.say(outbound, PASS_ALONG_OFFER);
          flush("", true);
          this.partial = "";
          this.trim();
          return;
        }
      } else if (spoken && admitsGap(spoken)) {
        this.passAlong = { question: lastAsked(this.messages) };
        if (heard) this.messages.push({ role: "assistant", content: spoken });
        this.messages.push({ role: "assistant", content: PASS_ALONG_OFFER });
        this.say(outbound, PASS_ALONG_OFFER);
        flush("", true);
        this.partial = "";
        this.trim();
        return;
      }
      if (spoken) this.lastSpoken = spoken;
      if (spoken) this.messages.push({ role: "assistant", content: spoken });
      flush("", true);
      this.partial = "";
      this.trim();
      if (this.caller.demo && !this.warned && this.demoSeconds() >= DEMO_WARN_SECONDS && still()) {
        this.warned = true;
        this.say(outbound, DEMO_WARN);
      }
      return;
    }
    } finally {
      clearFiller();
    }
  }
}
