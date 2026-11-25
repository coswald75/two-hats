// One Durable Object per call. The transcript stays in memory and in this object's
// storage until the call ends, then it is deleted. call_logs gets a one-line record only.
import { normalizePhone } from "../directory.ts";
import type { Env } from "../env.ts";
import { createChurchInfo } from "./church.ts";
import { Conversation, callSummary, type RelayInbound, type Snapshot } from "./conversation.ts";
import { createPastoralData } from "./data.ts";
import { streamAgentTurn } from "./llm.ts";
import { logEvent } from "./log.ts";
import { runTool } from "./tools.ts";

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
      stream: (system, messages, onText, signal, speed) => streamAgentTurn(this.env, system, messages, { onText, signal, speed }),
      runTool: (name, input, caller, pinOk, extras) =>
        runTool(name, input, { env: this.env, caller, pinOk, data, defer: (work) => this.ctx.waitUntil(work), facts: extras?.facts, already: extras?.already }),
      prefetch: (churchId) => createChurchInfo(this.env).prefetch(churchId),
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

  private async run(ws: WebSocket, convo: Conversation, message: RelayInbound, signal: AbortSignal): Promise<void> {
    try {
      await convo.handle(
        message,
        {
          text(token, last) {
            if (signal.aborted) return;
            if (ws.readyState !== WebSocket.OPEN) return;
            ws.send(JSON.stringify({ type: "text", token, last, interruptible: true }));
          },
          end(handoffData) {
            if (ws.readyState !== WebSocket.OPEN) return;
            ws.send(JSON.stringify({ type: "end", handoffData }));
          },
        },
        signal,
      );
    } catch {
      logEvent("agent_turn_failed", { reason: "run" });
    }
    await this.save(convo);
  }
}
