// Who may use the board, and neither way in is open. With Supabase, an emailed code, with the church
// taken from the leader's membership. A long passcode also works while it's set: with Supabase it
// signs the one leader email into the church where that address is a leader (found by his email on
// file), and without Supabase it only ever reaches the fake demo church.
import { DEMO_CHURCH_ID, DEMO_LEADER_ID, DEMO_MAN_ID } from "./seed.ts";
import { serviceClient, supabaseConfigured, type SupabaseEnv } from "./supabase.ts";

/** What sign-in needs from a Worker's bindings. */
export interface IdentityEnv extends SupabaseEnv {
  OAUTH_KV: KVNamespace;
  /** The one address allowed to sign in. A secret, so it stays out of the repo. */
  LEADER_EMAIL?: string;
  /** Sign-in to the fake demo church with a long random passcode. Delete it once email codes work. */
  LEADER_PASSCODE?: string;
  /** The one address allowed into the men's iPhone app. A secret, so it stays out of the repo. */
  MAN_EMAIL?: string;
  /** The men's app sign-in, a long random passcode. It only ever reaches the fake demo church. */
  MAN_PASSCODE?: string;
  /** A made-up church for screenshots and the demo video. Its own leader, passcode and team password. */
  DEMO_CHURCH_ID?: string;
  DEMO_LEADER_EMAIL?: string;
  DEMO_LEADER_PASSCODE?: string;
  /** "on" opens the demo church with no sign-in: /demo signs any visitor in as its leader. Demo church only. */
  DEMO_OPEN?: string;
}

/** Who is signed in. Every action reads church_id from here, never from input. */
export interface Props extends Record<string, unknown> {
  user_id: string;
  person_id: string;
  church_id: string;
  role: "leader";
  email: string;
}

export const NOT_A_LEADER = "This connector is for church leaders.";
const MIN_PASSCODE_LENGTH = 24;
const PASSCODE_USER_ID = "mock-leader";
/** A passcode sign-in to a real church, re-checked against the leader's membership on every call. */
const PASSCODE_LEADER_ID = "passcode-leader";

/** The demo church's passcode leader: signs in only to DEMO_CHURCH_ID, re-checked on every call. */
const DEMO_PASSCODE_LEADER_ID = "demo-passcode-leader";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AuthMode = "supabase" | "passcode" | "unconfigured";

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export const hasPasscode = (env: IdentityEnv) => (env.LEADER_PASSCODE?.length ?? 0) >= MIN_PASSCODE_LENGTH;

export function authMode(env: IdentityEnv): AuthMode {
  if (!env.LEADER_EMAIL) return "unconfigured";
  if (supabaseConfigured(env)) return "supabase";
  return hasPasscode(env) ? "passcode" : "unconfigured";
}

export const isLeaderEmail = (env: IdentityEnv, email: string) => !!env.LEADER_EMAIL && normalizeEmail(email) === normalizeEmail(env.LEADER_EMAIL);

/** The demo church's id, when it's a real id. */
export const demoChurchId = (env: IdentityEnv) => (UUID.test(env.DEMO_CHURCH_ID?.trim() ?? "") ? env.DEMO_CHURCH_ID!.trim() : null);

/** Off unless Supabase, the demo church, its leader email and a long passcode are all set. */
export const demoLeaderOpen = (env: IdentityEnv) =>
  supabaseConfigured(env) && !!demoChurchId(env) && !!env.DEMO_LEADER_EMAIL?.trim() && (env.DEMO_LEADER_PASSCODE?.length ?? 0) >= MIN_PASSCODE_LENGTH;

/** Never the real leader's address, so neither passcode can stand in for the other. */
export const isDemoLeaderEmail = (env: IdentityEnv, email: string) =>
  demoLeaderOpen(env) && !isLeaderEmail(env, email) && normalizeEmail(email) === normalizeEmail(env.DEMO_LEADER_EMAIL!);

/** The open demo leader: no sign-in, the demo church only, re-checked on every call. */
const DEMO_OPEN_LEADER_ID = "demo-open-leader";

/** Off unless DEMO_OPEN is "on", Supabase and the demo church are set, and the demo address isn't the real leader's. */
export const demoOpen = (env: IdentityEnv) =>
  env.DEMO_OPEN?.trim() === "on" && supabaseConfigured(env) && !!demoChurchId(env) && !!env.DEMO_LEADER_EMAIL?.trim() && !isLeaderEmail(env, env.DEMO_LEADER_EMAIL!);

/** A session /demo started for an anonymous visitor. */
export const isOpenDemo = (props: Props | null | undefined) => props?.user_id === DEMO_OPEN_LEADER_ID;

/** The demo leader for an anonymous visitor, only if his address leads the demo church and nothing else. */
export async function openDemoLeaderProps(env: IdentityEnv): Promise<Props | null> {
  if (!demoOpen(env)) return null;
  const found = await leaderByEmail(env, env.DEMO_LEADER_EMAIL!);
  return found && found.church_id === demoChurchId(env) ? { ...found, user_id: DEMO_OPEN_LEADER_ID } : null;
}

/** The real leader's church (LEADER_EMAIL), looked up the same way sign-in does. Null when unset or ambiguous. */
export async function leaderChurchId(env: IdentityEnv): Promise<string | null> {
  const email = env.LEADER_EMAIL?.trim();
  if (!email || !supabaseConfigured(env)) return null;
  const found = await leaderByEmail(env, email);
  return found?.church_id ?? null;
}

export const demoPasscodeMatches = (env: IdentityEnv, passcode: string) => secretMatches(passcode, env.DEMO_LEADER_PASSCODE!);

/** The demo leader, only if his address leads the demo church and nothing else. */
export async function demoLeaderProps(env: IdentityEnv, email: string): Promise<Props | null> {
  const found = await leaderByEmail(env, email);
  return found && found.church_id === demoChurchId(env) ? { ...found, user_id: DEMO_PASSCODE_LEADER_ID } : null;
}

export async function sendEmailCode(env: IdentityEnv, email: string) {
  const { error } = await serviceClient(env).auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw new Error(`Supabase couldn't send the code (${error.status ?? "no status"}).`);
}

/** Null when the code is wrong or expired. */
export async function verifyEmailCode(env: IdentityEnv, email: string, token: string): Promise<string | null> {
  const { data, error } = await serviceClient(env).auth.verifyOtp({ email, token, type: "email" });
  return error ? null : (data.user?.id ?? null);
}

/** Null when this sign-in isn't a leader of any church. */
export async function leaderProps(env: IdentityEnv, userId: string, email: string): Promise<Props | null> {
  const { data, error } = await serviceClient(env).from("memberships").select("church_id, person_id, role").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Supabase membership lookup failed (${error.code}).`);
  if (data?.role !== "leader") return null;
  return { user_id: userId, person_id: data.person_id, church_id: data.church_id, role: "leader", email };
}

export async function secretMatches(given: string, secret: string) {
  // Comparing fixed-length digests byte by byte, without an early exit, leaks nothing useful.
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(secret)]);
  return a.reduce((difference, byte, i) => difference | (byte ^ b[i]!), 0) === 0;
}

export const passcodeMatches = (env: IdentityEnv, passcode: string) => secretMatches(passcode, env.LEADER_PASSCODE!);

/** Who is signed in to the men's app. No role in it opens a leader route: it lives under its own key and header. */
export interface ManProps {
  person_id: string;
  church_id: string;
  role: "man";
  email: string;
}

/** Off without both secrets, and off beside Supabase, where the fake church it reaches isn't the real board's. */
export const manSignInOpen = (env: IdentityEnv) => !!env.MAN_EMAIL && (env.MAN_PASSCODE?.length ?? 0) >= MIN_PASSCODE_LENGTH && !supabaseConfigured(env);

export const isManEmail = (env: IdentityEnv, email: string) => !!env.MAN_EMAIL && normalizeEmail(email) === normalizeEmail(env.MAN_EMAIL);

export const manPasscodeMatches = (env: IdentityEnv, passcode: string) => secretMatches(passcode, env.MAN_PASSCODE!);

/** The demo man acts only on the fake demo church, never on a real one. */
export const mockManProps = (email: string): ManProps => ({ person_id: DEMO_MAN_ID, church_id: DEMO_CHURCH_ID, role: "man", email });

/** Re-checked on every call, so deleting either secret ends the sessions it started. */
export const stillMan = (env: IdentityEnv, props: ManProps) => manSignInOpen(env) && isManEmail(env, props.email) && props.church_id === DEMO_CHURCH_ID;

/** The passcode leader acts only on the fake demo church, never on a real one. */
export const mockLeaderProps = (email: string): Props => ({
  user_id: PASSCODE_USER_ID,
  person_id: DEMO_LEADER_ID,
  church_id: DEMO_CHURCH_ID,
  role: "leader",
  email,
});

/** The church where this address is a leader: exactly one leader membership, or none. */
async function leaderByEmail(env: IdentityEnv, email: string): Promise<Props | null> {
  const db = serviceClient(env);
  const pattern = normalizeEmail(email).replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data: people, error } = await db.from("people").select("id").ilike("email", pattern).limit(5);
  if (error) throw new Error(`Supabase people lookup failed (${error.code}).`);
  const ids = (people ?? []).map((row: { id: string }) => row.id);
  if (!ids.length) return null;
  const { data: rows, error: failed } = await db.from("memberships").select("church_id, person_id, role").in("person_id", ids).eq("role", "leader").limit(2);
  if (failed) throw new Error(`Supabase membership lookup failed (${failed.code}).`);
  if (rows?.length !== 1) return null;
  const row = rows[0] as { church_id: string; person_id: string };
  return { user_id: PASSCODE_LEADER_ID, person_id: row.person_id, church_id: row.church_id, role: "leader", email: normalizeEmail(email) };
}

/** Who the passcode signs in: with Supabase, the leader email's own church; without, the demo church. */
export async function passcodeLeaderProps(env: IdentityEnv, email: string): Promise<Props | null> {
  if (!supabaseConfigured(env)) return mockLeaderProps(email);
  return leaderByEmail(env, email);
}

/** Re-checked on every tool call, so removing a leader cuts access without waiting for token expiry. */
export async function stillLeader(env: IdentityEnv, props: Props) {
  if (props.user_id === DEMO_OPEN_LEADER_ID) {
    // Never anything but the demo church: turning DEMO_OPEN off ends every open session at once.
    if (!demoOpen(env) || props.church_id !== demoChurchId(env) || normalizeEmail(props.email) !== normalizeEmail(env.DEMO_LEADER_EMAIL!)) return false;
    const current = await leaderByEmail(env, props.email);
    return current?.church_id === props.church_id && current.person_id === props.person_id;
  }
  if (props.user_id === DEMO_PASSCODE_LEADER_ID) {
    if (!isDemoLeaderEmail(env, props.email) || props.church_id !== demoChurchId(env)) return false;
    const current = await leaderByEmail(env, props.email);
    return current?.church_id === props.church_id && current.person_id === props.person_id;
  }
  if (!isLeaderEmail(env, props.email)) return false;
  // Deleting the passcode secret also ends the sessions it started.
  if (props.user_id === PASSCODE_USER_ID) return hasPasscode(env) && props.church_id === DEMO_CHURCH_ID;
  if (props.user_id === PASSCODE_LEADER_ID) {
    if (!hasPasscode(env) || !supabaseConfigured(env)) return false;
    const current = await leaderByEmail(env, props.email);
    return current?.church_id === props.church_id && current.person_id === props.person_id;
  }
  if (!supabaseConfigured(env)) return false;
  const current = await leaderProps(env, props.user_id, props.email);
  return current?.church_id === props.church_id && current.person_id === props.person_id;
}

// Failed-attempt limit per address. It stops code guessing, which matters because every attempt
// reaches Supabase from the Worker, not from the guesser's own IP.
const MAX_FAILURES = 5;
const LOCK_SECONDS = 900;
const attemptsKey = (email: string) => `th:signin-failures:${normalizeEmail(email)}`;

export async function isLockedOut(env: IdentityEnv, email: string) {
  return Number((await env.OAUTH_KV.get(attemptsKey(email))) ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(env: IdentityEnv, email: string) {
  const failures = Number((await env.OAUTH_KV.get(attemptsKey(email))) ?? 0) + 1;
  await env.OAUTH_KV.put(attemptsKey(email), String(failures), { expirationTtl: LOCK_SECONDS });
}

export const clearFailures = (env: IdentityEnv, email: string) => env.OAUTH_KV.delete(attemptsKey(email));
