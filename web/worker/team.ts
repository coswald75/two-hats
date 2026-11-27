// Team men's home pages: sign-in with the email on the call line plus one shared password (temporary,
// a Worker secret), each man's own page, and the Web Bot on it. Real data only: with no Supabase, or
// no password, or no team church, it's off.
import { demoChurchId, normalizeEmail, recordFailure, clearFailures, isLockedOut, secretMatches, type IdentityEnv, type Props } from "@two-hats/shared/identity";
import { serviceClient, supabaseConfigured } from "@two-hats/shared/supabase";
import { assignHandles, CHAT_TURN_MAX, CHAT_TURNS_MAX, churchPathSlug, homePath, parseHomePath, type ChatTurn } from "@two-hats/shared/team";
import { askWebBot, WebChatError } from "@two-hats/shared/web-chat";
import type { CallAnnouncementEnv } from "@two-hats/shared/call-announcement";
import type { MemberProps } from "./session";
import { recordUsage } from "./usage";

export interface TeamEnv extends IdentityEnv, CallAnnouncementEnv {
  /** The shared team password. A secret; temporary until each man has his own sign-in. */
  TEAM_PASSWORD?: string;
  /** Comma-separated church ids whose call-line men may sign in with it. */
  TEAM_CHURCH_IDS?: string;
  /** The made-up demo church's own team password. Never opens a real church; the real one never opens it. */
  DEMO_TEAM_PASSWORD?: string;
  /** Where Prep King report requests go. Tests point it at a local stand-in. */
  PREPKING_URL?: string;
}

export class TeamRefusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_PASSWORD = 16;
const SIGN_IN_FAILED = "That email or password didn't match.";
const LOCKED = "Too many failed attempts. Wait 15 minutes, then try again.";
// Cost guards for the Web Bot (loosened Nov 27 for long studies): per man per hour and per day,
// and per church per day.
const CHATS_PER_HOUR = 60;
const CHATS_PER_DAY = 150;
const CHURCH_CHATS_PER_DAY = 800;

export const teamChurches = (env: TeamEnv) => (env.TEAM_CHURCH_IDS ?? "").split(",").map((id) => id.trim()).filter((id) => UUID.test(id));
export const teamOpen = (env: TeamEnv) => supabaseConfigured(env) && (env.TEAM_PASSWORD?.length ?? 0) >= MIN_PASSWORD && teamChurches(env).length > 0;

/** The demo church, when its password is set and it isn't also one of the real team churches. */
export function demoTeam(env: TeamEnv): string | null {
  const id = demoChurchId(env);
  return id && supabaseConfigured(env) && (env.DEMO_TEAM_PASSWORD?.length ?? 0) >= MIN_PASSWORD && !teamChurches(env).includes(id) ? id : null;
}

/** Every church whose men may sign in: the real team churches, then the demo church. */
export const memberChurches = (env: TeamEnv) => [...(teamOpen(env) ? teamChurches(env) : []), ...(demoTeam(env) ? [demoTeam(env)!] : [])];

export const teamSignInOpen = (env: TeamEnv) => memberChurches(env).length > 0;

/** Each church's own password: the demo one opens only the demo church. */
const passwordFor = (env: TeamEnv, churchId: string) => (churchId === demoTeam(env) ? env.DEMO_TEAM_PASSWORD! : env.TEAM_PASSWORD!);

export interface TeamMan {
  person_id: string;
  first_name: string;
  last_name: string;
  handle: string;
  email: string;
  phone: string;
}

export interface Roster {
  church_id: string;
  church_name: string;
  church_slug: string;
  men: TeamMan[];
}

/** The men on a church's call line, each with his page handle. Server side only: emails and phones never leave. */
export async function roster(env: TeamEnv, churchId: string): Promise<Roster> {
  const db = serviceClient(env);
  const { data: church, error: churchFailed } = await db.from("churches").select("name").eq("id", churchId).maybeSingle();
  if (churchFailed) throw new Error(`Church read failed (${churchFailed.code}).`);
  const { data: callers, error } = await db.from("agent_callers").select("person_id, phone, email, created_at").eq("church_id", churchId).not("person_id", "is", null).order("created_at").limit(200);
  if (error) throw new Error(`Caller list read failed (${error.code}).`);
  const rows = (callers ?? []) as { person_id: string; phone: string | null; email: string | null; created_at: string }[];
  const ids = rows.map((r) => r.person_id);
  const names = new Map<string, { first_name: string | null; last_name: string | null }>();
  if (ids.length) {
    const { data: people, error: failed } = await db.from("people").select("id, first_name, last_name").eq("church_id", churchId).in("id", ids);
    if (failed) throw new Error(`People read failed (${failed.code}).`);
    for (const p of (people ?? []) as { id: string; first_name: string | null; last_name: string | null }[]) names.set(p.id, p);
  }
  const ordered = rows
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.person_id.localeCompare(b.person_id))
    .map((r) => ({ ...r, first_name: names.get(r.person_id)?.first_name ?? null, last_name: names.get(r.person_id)?.last_name ?? null }));
  const name = (church as { name: string } | null)?.name ?? "";
  return {
    church_id: churchId,
    church_name: name,
    church_slug: churchPathSlug(name),
    men: assignHandles(ordered).map((m) => ({ person_id: m.person_id, first_name: m.first_name?.trim() || "friend", last_name: m.last_name?.trim() ?? "", handle: m.handle, email: normalizeEmail(m.email ?? ""), phone: m.phone ?? "" })),
  };
}

const pathOf = (r: Roster, man: TeamMan) => homePath(r.church_slug, man.handle);

/** A wrong address and a wrong password read the same, and both count toward the lockout. */
export async function signInTeam(env: TeamEnv, rawEmail: string, password: string): Promise<{ props: MemberProps; path: string }> {
  if (!teamSignInOpen(env)) throw new TeamRefusal(503, "Team sign-in isn't set up yet.");
  const email = normalizeEmail(rawEmail);
  if (!email.includes("@")) throw new TeamRefusal(401, SIGN_IN_FAILED);
  if (await isLockedOut(env, email)) throw new TeamRefusal(429, LOCKED);
  let found: { r: Roster; man: TeamMan } | null = null;
  for (const churchId of memberChurches(env)) {
    const r = await roster(env, churchId);
    const man = r.men.find((m) => m.email && m.email === email);
    if (man) {
      found = { r, man };
      break;
    }
  }
  // Unknown address: still compare against something, so it takes as long as a known one.
  const matches = await secretMatches(password, found ? passwordFor(env, found.r.church_id) : (env.TEAM_PASSWORD ?? env.DEMO_TEAM_PASSWORD ?? ""));
  if (!found || !matches) {
    await recordFailure(env, email);
    throw new TeamRefusal(401, SIGN_IN_FAILED);
  }
  await clearFailures(env, email);
  return { props: { role: "member", person_id: found.man.person_id, church_id: found.r.church_id, email }, path: pathOf(found.r, found.man) };
}

/** The member's session, re-checked on every call: still on the line, same email, password still set. */
export async function currentMember(env: TeamEnv, props: MemberProps | null): Promise<{ r: Roster; man: TeamMan } | null> {
  if (!props || !memberChurches(env).includes(props.church_id)) return null;
  const r = await roster(env, props.church_id);
  const man = r.men.find((m) => m.person_id === props.person_id && m.email === props.email);
  return man ? { r, man } : null;
}

export type Viewer = { kind: "member"; r: Roster; man: TeamMan } | { kind: "leader"; r: Roster; man: TeamMan | null; props: Props };

export async function leaderViewer(env: TeamEnv, props: Props): Promise<Viewer> {
  if (!supabaseConfigured(env)) return { kind: "leader", r: { church_id: props.church_id, church_name: "", church_slug: "church", men: [] }, man: null, props };
  const r = await roster(env, props.church_id);
  return { kind: "leader", r, man: r.men.find((m) => m.person_id === props.person_id) ?? null, props };
}

export function meView(viewer: Viewer) {
  return {
    kind: viewer.kind,
    first_name: viewer.man?.first_name ?? null,
    church_name: viewer.r.church_name,
    path: viewer.man ? pathOf(viewer.r, viewer.man) : null,
  };
}

/** The fictional faces made for the demo church. Never shown for any other church. */
const DEMO_FACES: Record<string, string> = {
  "dan mercer": "dan-mercer",
  "walt hammond": "walt-hammond",
  "ray delgado": "ray-delgado",
  "marcus bell": "marcus-bell",
  "tom whitaker": "tom-whitaker",
  "luke chen": "luke-chen",
};

/** A demo man's face, by his fictional name; null for every real church and every other name. */
export function demoFace(env: TeamEnv, churchId: string, first: string, last: string): string | null {
  if (churchId !== demoChurchId(env)) return null;
  const slug = DEMO_FACES[`${first} ${last}`.trim().toLowerCase().replace(/\s+/g, " ")];
  return slug ? `/demo/avatars/${slug}-96.png` : null;
}

/**
 * Every man's page in the leader's church, so the board's team cards can link to them, plus his role
 * line when one is set and, for the demo church only, his fictional face. Leaders only.
 */
export async function rosterPaths(env: TeamEnv, viewer: Viewer): Promise<{ paths: Record<string, string>; roles: Record<string, string>; photos: Record<string, string> }> {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can do that.");
  const r = viewer.r;
  const roles: Record<string, string> = {};
  const ids = r.men.map((m) => m.person_id);
  if (ids.length) {
    // A role line is a nicety: if it can't be read, the cards still show.
    const { data, error } = await serviceClient(env).from("team_profiles").select("person_id, role_title").eq("church_id", r.church_id).in("person_id", ids).limit(500);
    if (!error) for (const row of (data ?? []) as { person_id: string; role_title: string | null }[]) if (row.role_title?.trim()) roles[row.person_id] = row.role_title.trim();
  }
  const photos: Record<string, string> = {};
  for (const m of r.men) {
    const face = demoFace(env, r.church_id, m.first_name, m.last_name);
    if (face) photos[m.person_id] = face;
  }
  return { paths: Object.fromEntries(r.men.map((m) => [m.person_id, pathOf(r, m)])), roles, photos };
}

/** A man may open only his own page; a leader, any page in his church. */
export function pageMan(viewer: Viewer, pathname: string): TeamMan {
  const parsed = parseHomePath(pathname);
  if (!parsed) throw new TeamRefusal(404, "That page wasn't found.");
  if (viewer.kind === "member" && pathname.replace(/\/$/, "") !== pathOf(viewer.r, viewer.man)) throw new TeamRefusal(403, "That page belongs to someone else.");
  const man = parsed.church === viewer.r.church_slug ? viewer.r.men.find((m) => m.handle === parsed.handle) : undefined;
  if (!man) throw new TeamRefusal(404, "That page wasn't found.");
  return man;
}

export function pageView(viewer: Viewer, pathname: string) {
  const man = pageMan(viewer, pathname);
  return {
    first_name: man.first_name,
    church_name: viewer.r.church_name,
    path: pathOf(viewer.r, man),
    own: viewer.man?.person_id === man.person_id,
    viewer: viewer.kind,
    // Only the signed-in man's own name and email, for the Prep King form he sends as himself.
    requester: requester(viewer),
  };
}

function requester(viewer: Viewer) {
  const email = viewer.kind === "member" ? viewer.man.email : viewer.man?.email || viewer.props.email;
  const name = viewer.man ? `${viewer.man.first_name} ${viewer.man.last_name}`.trim() : "";
  return { name, email };
}

const PREPKING_DEFAULT = "https://getprepking.com/api/report-request";
const PREPKING_PER_HOUR = 5;

export interface PrepKingAsk {
  passage: string;
  sunday?: string;
  notes?: string;
}

const PREPKING_USER_AGENT = "TwoHats/1.0 (providence)";
const PREPKING_LIMITS = { name: 100, email: 254, passage: 200, notes: 2000 } as const;

/** The JSON body Prep King's report-request endpoint takes. No honeypot field, and sunday only when set. */
export function prepKingBody(who: { name: string; email: string }, ask: { passage: string; sunday: string; notes: string }): Record<string, string> {
  const body: Record<string, string> = {
    name: who.name.slice(0, PREPKING_LIMITS.name),
    email: who.email.slice(0, PREPKING_LIMITS.email),
    passage: ask.passage.slice(0, PREPKING_LIMITS.passage),
  };
  if (ask.sunday) body.sunday = ask.sunday;
  if (ask.notes) body.notes = ask.notes.slice(0, PREPKING_LIMITS.notes);
  return body;
}

/** One report request to Prep King, sent server-side only when the man presses the button. Name and email come from his session. */
export async function prepKing(env: TeamEnv, viewer: Viewer, ask: PrepKingAsk): Promise<{ sent: true }> {
  const { name, email } = requester(viewer);
  if (!email) throw new TeamRefusal(400, "There's no email on file for you, so the brief would have nowhere to go.");
  if (email.length > PREPKING_LIMITS.email) throw new TeamRefusal(400, "The email on file is too long for Prep King.");
  const passage = ask.passage.trim();
  if (!passage || passage.length > PREPKING_LIMITS.passage) throw new TeamRefusal(400, "Enter the passage, like Romans 8:28-39.");
  const sunday = ask.sunday?.trim() ?? "";
  if (sunday && (!/^\d{4}-\d{2}-\d{2}$/.test(sunday) || sunday < "2025-01-01" || sunday > "2028-12-31")) throw new TeamRefusal(400, "That Sunday date wasn't valid.");
  const notes = (ask.notes ?? "").trim();
  if (notes.length > PREPKING_LIMITS.notes) throw new TeamRefusal(400, "Keep the notes under 2,000 characters.");
  const who = viewer.man?.person_id ?? (viewer.kind === "leader" ? viewer.props.person_id : "unknown");
  const key = `th:prepking-count:${who}:${Math.floor(Date.now() / 3_600_000)}`;
  const used = Number((await env.OAUTH_KV.get(key)) ?? 0);
  if (used >= PREPKING_PER_HOUR) throw new TeamRefusal(429, "That's several requests this hour. Try again a little later.");
  await env.OAUTH_KV.put(key, String(used + 1), { expirationTtl: 3_700 });
  const body = prepKingBody({ name: name.trim(), email }, { passage, sunday, notes });
  let response: Response;
  try {
    response = await fetch(env.PREPKING_URL?.trim() || PREPKING_DEFAULT, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": PREPKING_USER_AGENT },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new TeamRefusal(502, "Couldn't reach Prep King just now. Try again in a few minutes.");
  }
  const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: unknown } | null;
  if (!response.ok || !result?.ok) {
    console.error("prepking request failed", response.status);
    // Prep King's own words, as it sent them, when it gave any.
    const said = typeof result?.error === "string" && result.error.trim() ? result.error.trim().slice(0, 300) : null;
    // 400 and 429 pass through; anything else (a 401 would read as "signed out" here) becomes 502.
    const status = response.status === 400 || response.status === 429 ? response.status : 502;
    throw new TeamRefusal(status, said ?? "Prep King didn't take that request. Try again in a few minutes.");
  }
  if (who !== "unknown") await recordUsage(env, viewer.r.church_id, who, "Prep King");
  return { sent: true };
}

export function cleanTurns(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-CHAT_TURNS_MAX)
    .filter((t): t is ChatTurn => !!t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && !!t.content.trim())
    .map((t) => ({ role: t.role, content: t.content.trim().slice(0, CHAT_TURN_MAX) }));
}

/** The chat always answers as the signed-in man himself, whichever page he's looking at. */
export async function chat(env: TeamEnv, viewer: Viewer, rawMessages: unknown, demo?: { visitor: string }): Promise<{ reply: string }> {
  if (!viewer.man?.phone) throw new TeamRefusal(403, "The Web Bot answers for men on the church's call line. Add yourself on the AA Bot page first.");
  const messages = cleanTurns(rawMessages);
  if (!messages.length || messages.at(-1)!.role !== "user") throw new TeamRefusal(400, "Type a question first.");
  const key = `th:webchat-count:${viewer.man.person_id}:${Math.floor(Date.now() / 3_600_000)}`;
  const day = Math.floor(Date.now() / 86_400_000);
  const dayKey = `th:webchat-day:${viewer.man.person_id}:${day}`;
  const churchKey = `th:webchat-church-day:${viewer.r.church_id}:${day}`;
  const [used, usedToday, churchToday] = (await Promise.all([env.OAUTH_KV.get(key), env.OAUTH_KV.get(dayKey), env.OAUTH_KV.get(churchKey)])).map((v) => Number(v ?? 0));
  if (used! >= CHATS_PER_HOUR) throw new TeamRefusal(429, "That's a lot of questions for one hour. Try again a little later.");
  if (usedToday! >= CHATS_PER_DAY || churchToday! >= CHURCH_CHATS_PER_DAY) throw new TeamRefusal(429, "The Web Bot has hit today's limit. It resets tomorrow.");
  await Promise.all([
    env.OAUTH_KV.put(key, String(used! + 1), { expirationTtl: 3_700 }),
    env.OAUTH_KV.put(dayKey, String(usedToday! + 1), { expirationTtl: 90_000 }),
    env.OAUTH_KV.put(churchKey, String(churchToday! + 1), { expirationTtl: 90_000 }),
  ]);
  try {
    const reply = await askWebBot(env, { church_id: viewer.r.church_id, phone: viewer.man.phone, messages, ...(demo ? { open_demo: true, visitor: demo.visitor } : {}) });
    await recordUsage(env, viewer.r.church_id, viewer.man.person_id, "Web Bot");
    return { reply };
  } catch (error) {
    if (error instanceof WebChatError) throw new TeamRefusal(error.status, error.message);
    throw error;
  }
}
