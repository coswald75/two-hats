// The phone line's announcement, read and set from a leader's board. The call worker holds the
// data; this sends the church from the leader's session, never from input, with a shared token.
export interface CallAnnouncementEnv {
  /** Service binding to the call worker. Workers on one account can't reach each other over workers.dev. */
  CALL_WORKER?: { fetch: (input: string, init?: RequestInit) => Promise<Response> };
  /** Origin of the call worker, like https://two-hats-call.example.workers.dev. */
  CALL_WORKER_URL?: string;
  /** Shared secret, also set on the call worker. */
  ANNOUNCE_TOKEN?: string;
}

export interface CallAnnouncement {
  church_id: string;
  /** The leader's text, or null when the line reads the AA Bot schedule. */
  body: string | null;
  source: "dashboard" | "provbot" | "calendar" | "none";
  spoken: string;
  preview: string;
  updated_at?: string | null;
  updated_by?: string | null;
  max?: number;
}

export const CALL_ANNOUNCEMENT_MAX = 600;

export const callAnnouncementConfigured = (env: CallAnnouncementEnv) => Boolean((env.CALL_WORKER || env.CALL_WORKER_URL?.trim()) && env.ANNOUNCE_TOKEN?.trim());

async function send(env: CallAnnouncementEnv, init: RequestInit, query = ""): Promise<CallAnnouncement> {
  if (!callAnnouncementConfigured(env)) throw new Error("The call line isn't connected to this board yet.");
  const origin = (env.CALL_WORKER_URL?.trim() || "https://two-hats-call.internal").replace(/\/+$/, "");
  const binding = env.CALL_WORKER;
  const go = (url: string, init: RequestInit) => (binding ? binding.fetch(url, init) : fetch(url, init));
  let response: Response;
  try {
    response = await go(`${origin}/announcement${query}`, {
      ...init,
      headers: { authorization: `Bearer ${env.ANNOUNCE_TOKEN!.trim()}`, "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new Error("Couldn't reach the call line. Try again.");
  }
  const data = (await response.json().catch(() => null)) as (CallAnnouncement & { error?: string }) | null;
  if (!response.ok || !data) {
    if (data?.error === "too_long") throw new Error(`Keep it under ${CALL_ANNOUNCEMENT_MAX} characters.`);
    throw new Error("The call line didn't take that. Try again.");
  }
  return data;
}

/** The signed-in leader's session. The church is only ever taken from here. */
export interface Leader {
  church_id: string;
  email?: string;
}

export const getCallAnnouncement = (env: CallAnnouncementEnv, leader: Leader) => send(env, { method: "GET" }, `?church_id=${encodeURIComponent(leader.church_id)}`);

export const setCallAnnouncement = (env: CallAnnouncementEnv, leader: Leader, text: string | null, via: string) =>
  send(env, { method: "PUT", body: JSON.stringify({ church_id: leader.church_id, body: text?.trim() ? text.trim() : null, updated_by: leader.email || via }) });
