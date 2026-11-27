// The open demo: /demo signs any visitor in as Demo Community Church's made-up leader, with no
// password. The session can only ever name the demo church (identity.ts re-checks it on every call).
// What a visitor may do there:
// - Read everything a leader reads: the board, every man's page (view as), podcasts, Activity, Bots.
// - Use the AI tools (Web Bot, Get feedback, Build your own), each under a tight per-visitor and
//   per-day cap. Build your own drafts are kept per visitor and expire in a day.
// - Nothing else writes. Approving, sending, publishing, Ship it, settings and connectors
//   are simulated or refused, so nothing reaches a real person and every visitor sees the same church.
// - Prep King shows an email field but is not sent: the outside service would mail the brief itself,
//   and we can't mark it as fictional Demo Community Church data.
import type { IdentityEnv } from "@two-hats/shared/identity";
import { chicagoDay } from "./home";
import type { CallAnnouncement } from "@two-hats/shared/call-announcement";
import { currentWeekStart, parseIcs, sampleCalendarIcs, spokenCalendar } from "./ical";
import { addDays } from "./connectors";

export const DEMO_READ_ONLY = "That's turned off in the demo, so the made-up church looks the same for every visitor. Nothing was saved or sent.";
export const DEMO_PREPKING = "Prep King isn't available in the demo. The brief is sent by an outside service, and we can't mark it as fictional Demo Community Church data, so nothing will be sent.";
export const DEMO_DRAFT = "Demo: on a real church this would go to the men's app. Nothing was saved or sent.";

/**
 * What Connect does on a real church, for the open demo, which never connects anything. Google Calendar
 * and Planning Center only; ElevenLabs and the calendar link keep the plain refusal.
 */
export function demoConnectorNote(provider: string | undefined, action: string | undefined): string {
  const name = provider === "google-calendar" ? "Google" : provider === "planning-center" ? "Planning Center" : null;
  if (!name || action !== "connect") return DEMO_READ_ONLY;
  return `Demo: on a real church, Connect opens ${name}'s sign-in so the pastor can let Two Hats read the church calendar. Demo Community Church uses a sample calendar instead, so nothing connects here.`;
}

/** What each draft button would have done on a real church. The demo board answers with this and changes nothing. */
export function demoDraftNote(action: string | undefined): string {
  if (action === "approve") return "Demo: approved. On a real church it would now go to the men's app and show on This Week. Nothing was sent. Reload the page to bring the sample draft back.";
  if (action === "discard") return "Demo: discarded. On a real church the draft would be gone. Nothing was changed. Reload the page to bring it back.";
  if (action === "edit") return "Demo: your changes would be saved to the draft on a real church. Nothing was saved here.";
  return DEMO_DRAFT;
}

export type DemoSpend = "chat" | "feedback" | "byo-script" | "byo-voice";

/** Per visitor (by IP) per Chicago day, and for the whole demo per day. */
export const DEMO_CAPS: Record<DemoSpend, { visitor: number; total: number; label: string; one: string }> = {
  chat: { visitor: 25, total: 250, label: "Web Bot questions", one: "Web Bot question" },
  feedback: { visitor: 8, total: 80, label: "feedback requests", one: "feedback request" },
  "byo-script": { visitor: 3, total: 25, label: "scripts", one: "script" },
  // Nov 27 QA: a judge can try a couple; the whole demo still stops at 25 a day.
  "byo-voice": { visitor: 3, total: 25, label: "voiced drafts", one: "voiced draft" },
};

const capKeys = (spend: DemoSpend, visitor: string, day = chicagoDay()) => ({
  mine: `th:demo-cap:${spend}:${visitor}:${day}`,
  all: `th:demo-cap:${spend}:all:${day}`,
});

/** What this visitor has left today, and what the whole demo has left. Reads two counters, writes nothing. */
export async function demoLeft(env: IdentityEnv, visitor: string, spend: DemoSpend): Promise<{ mine: number; all: number }> {
  const cap = DEMO_CAPS[spend];
  const { mine, all } = capKeys(spend, visitor);
  const [used, total] = (await Promise.all([env.OAUTH_KV.get(mine), env.OAUTH_KV.get(all)])).map((v) => Number(v ?? 0) || 0);
  return { mine: Math.max(0, cap.visitor - used!), all: Math.max(0, cap.total - total!) };
}

/** A demo voicing stays short: about a minute and a half of audio. */
export const DEMO_VOICE_CHARS_MAX = 1_500;

const SPENDS: Record<string, DemoSpend> = {
  "/api/team/chat": "chat",
  "/api/team/study/feedback": "feedback",
  "/api/team/podcast/byo/script": "byo-script",
  "/api/team/podcast/byo/voice": "byo-voice",
};

export type DemoRule = { kind: "spend"; spend: DemoSpend } | { kind: "refuse"; message: string };

/** What an open demo visitor's POST to a team route may do. Anything not listed is refused. */
export function demoTeamPost(pathname: string): DemoRule {
  const spend = SPENDS[pathname];
  if (spend) return { kind: "spend", spend };
  return { kind: "refuse", message: DEMO_READ_ONLY };
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** A short, stable id for the visitor's network. The address itself is never stored. */
export async function demoVisitor(request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip")?.trim() || "local";
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`two-hats-demo:${ip}`))).slice(0, 16);
}

export class DemoCapReached extends Error {}

/**
 * Counts one use for this visitor and for the demo, or refuses once either cap is reached. Returns a
 * refund, for when the call then fails, so a refused or broken request doesn't use up a visitor's turn.
 */
export async function demoSpend(env: IdentityEnv, visitor: string, spend: DemoSpend): Promise<() => Promise<void>> {
  const cap = DEMO_CAPS[spend];
  const { mine, all } = capKeys(spend, visitor);
  const [used, total] = (await Promise.all([env.OAUTH_KV.get(mine), env.OAUTH_KV.get(all)])).map((v) => Number(v ?? 0) || 0);
  if (total! >= cap.total) throw new DemoCapReached(`Everyone trying the demo has used today's ${cap.total} ${cap.label}. It resets tomorrow.`);
  if (used! >= cap.visitor) throw new DemoCapReached(`That's the demo's limit of ${cap.visitor} ${cap.visitor === 1 ? cap.one : cap.label} a day for one visitor. It resets tomorrow.`);
  await Promise.all([
    env.OAUTH_KV.put(mine, String(used! + 1), { expirationTtl: 2 * 24 * 3600 }),
    env.OAUTH_KV.put(all, String(total! + 1), { expirationTtl: 2 * 24 * 3600 }),
  ]);
  return async () => {
    const [now, nowTotal] = (await Promise.all([env.OAUTH_KV.get(mine), env.OAUTH_KV.get(all)])).map((v) => Number(v ?? 0) || 0);
    await Promise.all([
      env.OAUTH_KV.put(mine, String(Math.max(0, now! - 1)), { expirationTtl: 2 * 24 * 3600 }),
      env.OAUTH_KV.put(all, String(Math.max(0, nowTotal! - 1)), { expirationTtl: 2 * 24 * 3600 }),
    ]);
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Format-only check for the open demo's email fields. The address is not stored. */
export function validDemoEmail(value: unknown): boolean {
  const text = String(value ?? "").trim();
  return Boolean(text) && text.length <= 254 && EMAIL.test(text);
}

/**
 * The call line has nothing on file for the made-up church, so the demo's announcement preview reads
 * the same sample calendar the demo board shows. Only for the open demo; real churches are unchanged.
 */
export function demoCallAnnouncement(current: CallAnnouncement, now = new Date()): CallAnnouncement {
  if (current.body?.trim() || current.spoken?.trim()) return current;
  const week = currentWeekStart(now);
  const spoken = spokenCalendar(parseIcs(sampleCalendarIcs(now), week, addDays(week, 7)), week);
  return { ...current, source: "calendar", spoken, preview: `When a caller asks what is coming up: ${spoken}` };
}
