// The board's Web Bot asks the call worker, which answers with the same church data and tools as the
// phone line. The man's caller ID comes from his signed-in session on the board, never the browser.
import type { CallAnnouncementEnv } from "./call-announcement.ts";
import type { ChatTurn } from "./team.ts";

export const webChatConfigured = (env: CallAnnouncementEnv) => Boolean((env.CALL_WORKER || env.CALL_WORKER_URL?.trim()) && env.ANNOUNCE_TOKEN?.trim());

export class WebChatError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function askWebBot(env: CallAnnouncementEnv, input: { church_id: string; phone: string; messages: ChatTurn[]; open_demo?: boolean; visitor?: string }): Promise<string> {
  if (!webChatConfigured(env)) throw new WebChatError(503, "The Web Bot isn't connected yet.");
  const origin = (env.CALL_WORKER_URL?.trim() || "https://two-hats-call.internal").replace(/\/+$/, "");
  const init: RequestInit = {
    method: "POST",
    headers: { authorization: `Bearer ${env.ANNOUNCE_TOKEN!.trim()}`, "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(180_000),
  };
  let response: Response;
  try {
    response = await (env.CALL_WORKER ? env.CALL_WORKER.fetch(`${origin}/webchat`, init) : fetch(`${origin}/webchat`, init));
  } catch {
    throw new WebChatError(502, "Couldn't reach the Web Bot just now. Try again.");
  }
  const data = (await response.json().catch(() => null)) as { reply?: string; error?: string } | null;
  if (response.ok && typeof data?.reply === "string") return data.reply;
  if (data?.error === "not_on_line") throw new WebChatError(403, "The Web Bot answers for men on the church's call line. Ask your pastor to add you.");
  throw new WebChatError(502, "The Web Bot couldn't answer just now. Try again.");
}
