import { handleAgent, handleRelay } from "./agent/route.ts";
import { handleAnnouncement } from "./agent/announce.ts";
import { handleSms } from "./agent/sms.ts";
import { handleDemoTest } from "./agent/demo-test.ts";
import { handleWebChat } from "./agent/webchat.ts";
import { handlePodcastScript } from "./agent/podcast-script.ts";
import { handleExamFeedback } from "./agent/exam-feedback.ts";
import { CallSession } from "./agent/session.ts";
import { DemoGate } from "./agent/demo-gate.ts";
import type { Env } from "./env.ts";
import { handleVoice } from "./voice.ts";

export { CallSession, DemoGate };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "")) {
      return new Response("Two Hats call line. POST /voice is the Twilio voice webhook. POST /agent is the live assistant. POST /sms is the messaging webhook.\n", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === "/agent") return handleAgent(request, env, { waitUntil: (work) => ctx.waitUntil(work) });
    if (url.pathname === "/announcement") return handleAnnouncement(request, env);
    if (url.pathname === "/sms") return handleSms(request, env, ctx);
    if (url.pathname === "/webchat") return handleWebChat(request, env);
    if (url.pathname === "/podcast-script") return handlePodcastScript(request, env);
    if (url.pathname === "/exam-feedback") return handleExamFeedback(request, env);
    if (url.pathname === "/demo-test") return handleDemoTest(request, env);
    if (url.pathname.startsWith("/relay/")) return handleRelay(request, env);
    return handleVoice(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
