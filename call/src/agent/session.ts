// One Durable Object per call. The transcript stays in memory and in this object's
// storage until the call ends, then it is deleted. call_logs gets a one-line record only.
import { normalizePhone } from "../directory.ts";
import type { Env } from "../env.ts";
import { createChurchInfo } from "./church.ts";
import { Conversation, callSummary, type RelayInbound, type Snapshot } from "./conversation.ts";
import { createPastoralData } from "./data.ts";
import { streamAgentTurn } from "./llm.ts";
import { logEvent } from "./log.ts";
import { DEMO_CALL_SECONDS, DEMO_SILENCE_SECONDS, demoFacts, demoLineChurchId } from "./demo.ts";
import { demoCallEnded } from "./demo-gate.ts";
import { savePassAlongRequest } from "./pass-along.ts";
import { DEMO_VOICE_TOOL_SCHEMAS, runTool } from "./tools.ts";

const STORAGE = "session";

function parseMessage(raw: string | ArrayBuffer): RelayInbound | null {
  try {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    const value = JSON.parse(text) as RelayInbound;
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export class CallSession implements DurableObject {
  private ctx: DurableObjectState;
  private env: Env;
  private convo: Conversation | null = null;
  private loading: Promise<Conversation> | null = null;
  private abort: AbortController | null = null;
  private wrapTimer: ReturnType<typeof setTimeout> | null = null;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const message = parseMessage(raw);
    if (!message?.type) return;
    if (message.type === "error") {
      logEvent("agent_relay_error", { reason: "relay" });
      return;
    }
    // Anything from the caller's side means the line is not sitting in silence.
    this.clearQuiet();
    const convo = await this.load();
    if (message.type === "interrupt") {
      this.abort?.abort();
      convo.interrupt(message.utteranceUntilInterrupt ?? "");
      this.ctx.waitUntil(this.save(convo));
      return;
    }
    const abort = new AbortController();
    this.abort = abort;
    this.ctx.waitUntil(
      this.ctx.storage.deleteAlarm().then(() => this.run(ws, convo, message, abort.signal)),
    );
  }

  async webSocketClose(): Promise<void> {
    this.abort?.abort();
    this.clearQuiet();
    if (this.wrapTimer) clearTimeout(this.wrapTimer);
    this.wrapTimer = null;
    const convo = this.convo;
    if (convo?.caller.demo && convo.callSid && convo.startedAt !== null) {
      // Gives back the unused part of the five-minute hold on the daily demo minutes.
      await demoCallEnded(this.env, convo.callSid, convo.demoSeconds());
    }
    await this.ctx.storage.setAlarm(Date.now() + 20_000);
  }

  async alarm(): Promise<void> {
    const snap = await this.ctx.storage.get<Snapshot>(STORAGE);
    if (!snap || snap.logged) {
      await this.ctx.storage.deleteAll();
      return;
    }
    try {
      await createPastoralData(this.env).recordCall({
        churchId: snap.caller.churchId,
        personId: snap.caller.known ? snap.caller.personId : null,
        phone: snap.phone ? normalizePhone(snap.phone) : null,
        summary: callSummary(snap.toolsUsed),
      });
    } catch {
      logEvent("agent_log_failed", { reason: "record" });
    }
    await this.ctx.storage.deleteAll();
  }

  private create(): Conversation {
    const data = createPastoralData(this.env);
    return new Conversation({
      data,
      stream: (system, messages, onText, signal, speed, demo) =>
        streamAgentTurn(this.env, system, messages, { onText, signal, speed, tools: demo ? DEMO_VOICE_TOOL_SCHEMAS : undefined }),
      runTool: (name, input, caller, pinOk, extras) =>
        runTool(name, input, { env: this.env, caller, pinOk, data, defer: (work) => this.ctx.waitUntil(work), facts: extras?.facts, already: extras?.already }),
      savePassAlong: (caller, question) => savePassAlongRequest(this.env, caller, question).then(() => undefined),
      // The demo church's facts are the made-up sample, never ProvBot's service times or a live calendar.
      prefetch: (churchId) => (churchId && churchId === demoLineChurchId(this.env) ? Promise.resolve(demoFacts(new Date())) : createChurchInfo(this.env).prefetch(churchId)),
    });
  }

  private load(): Promise<Conversation> {
    if (this.convo) return Promise.resolve(this.convo);
    if (!this.loading) {
      this.loading = (async () => {
        const convo = this.create();
        const snap = await this.ctx.storage.get<Snapshot>(STORAGE);
        if (snap) convo.restore(snap);
        this.convo = convo;
        return convo;
      })();
    }
    return this.loading;
  }

  private async save(convo: Conversation): Promise<void> {
    await this.ctx.storage.put(STORAGE, convo.snapshot());
  }

  private outbound(ws: WebSocket, signal?: AbortSignal) {
    return {
      text(token: string, last: boolean) {
        if (signal?.aborted) return;
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: "text", token, last, interruptible: true }));
      },
      end(handoffData: string) {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: "end", handoffData }));
      },
    };
  }

  /** A demo call that goes quiet still gets the polite wrap-up at five minutes. Twilio's time limit is the backstop. */
  private armDemoTimer(ws: WebSocket, convo: Conversation): void {
    if (this.wrapTimer || !convo.caller.demo || convo.startedAt === null || convo.ended) return;
    const left = Math.max(1_000, DEMO_CALL_SECONDS * 1000 - convo.demoSeconds() * 1000);
    this.wrapTimer = setTimeout(() => {
      this.wrapTimer = null;
      this.ctx.waitUntil(convo.wrapUp(this.outbound(ws)).then(() => this.save(convo)));
    }, left);
  }

  private clearQuiet(): void {
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = null;
  }

  /** On a demo call, if the caller says nothing after the line finishes talking, check in instead of leaving dead air. */
  private armQuiet(ws: WebSocket, convo: Conversation): void {
    this.clearQuiet();
    if (!convo.caller.demo || convo.ended || ws.readyState !== WebSocket.OPEN) return;
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      if (ws.readyState !== WebSocket.OPEN) return;
      this.ctx.waitUntil(
        convo.stillThere(this.outbound(ws)).then((again) => {
          if (again) this.armQuiet(ws, convo);
          return this.save(convo);
        }),
      );
    }, convo.silenceDelayMs(DEMO_SILENCE_SECONDS));
  }

  private async run(ws: WebSocket, convo: Conversation, message: RelayInbound, signal: AbortSignal): Promise<void> {
    try {
      await convo.handle(message, this.outbound(ws, signal), signal);
    } catch {
      logEvent("agent_turn_failed", { reason: "run" });
    }
    this.armDemoTimer(ws, convo);
    // Only after a full reply (or the greeting): a newer message clears this timer when it arrives.
    if (!signal.aborted && this.abort?.signal === signal) this.armQuiet(ws, convo);
    await this.save(convo);
  }
}
