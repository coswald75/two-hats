// Leader dashboard read and write of the call announcement. Only the dashboard worker holds
// ANNOUNCE_TOKEN, and it always sends the church from the signed-in leader's session.
import type { Env } from "../env.ts";
import { ANNOUNCEMENT_MAX, createChurchInfo, type ChurchInfo } from "./church.ts";
import { logEvent } from "./log.ts";
import { clearAnnouncementCache } from "./route.ts";

const previewLine = (spoken: string) => (spoken ? `When a caller asks what is coming up: ${spoken}` : "No upcoming events are on file.");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 8 * 1024;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!;
  return diff === 0;
}

export async function handleAnnouncement(request: Request, env: Env, church: ChurchInfo = createChurchInfo(env)): Promise<Response> {
  const token = env.ANNOUNCE_TOKEN?.trim();
  if (!token) return json({ error: "not_configured" }, 503);
  const auth = request.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!given || !(await sameSecret(given, token))) {
    logEvent("announcement_rejected");
    return json({ error: "forbidden" }, 403);
  }
  const url = new URL(request.url);
  if (request.method === "GET") {
    const churchId = url.searchParams.get("church_id") ?? "";
    if (!UUID.test(churchId)) return json({ error: "bad_church" }, 400);
    const current = await church.announcement(churchId);
    return json({
      church_id: churchId,
      body: current.body,
      source: current.source,
      spoken: current.spoken,
      preview: previewLine(current.spoken),
      updated_at: current.updatedAt,
      updated_by: current.updatedBy,
      max: ANNOUNCEMENT_MAX,
    });
  }
  if (request.method === "PUT") {
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_BODY) return json({ error: "too_large" }, 413);
    let input: { church_id?: unknown; body?: unknown; updated_by?: unknown };
    try {
      input = (await request.json()) as typeof input;
    } catch {
      return json({ error: "bad_json" }, 400);
    }
    const churchId = typeof input.church_id === "string" ? input.church_id : "";
    if (!UUID.test(churchId)) return json({ error: "bad_church" }, 400);
    const body = typeof input.body === "string" ? input.body : null;
    if (body && body.length > ANNOUNCEMENT_MAX) return json({ error: "too_long", max: ANNOUNCEMENT_MAX }, 400);
    const by = typeof input.updated_by === "string" && input.updated_by.trim() ? input.updated_by.trim() : "dashboard";
    await church.setAnnouncement(churchId, body, by);
    clearAnnouncementCache();
    logEvent("announcement_updated", { cleared: !body?.trim() });
    const current = await church.announcement(churchId);
    return json({ church_id: churchId, body: current.body, source: current.source, spoken: current.spoken, preview: previewLine(current.spoken) });
  }
  return json({ error: "method" }, 405);
}
