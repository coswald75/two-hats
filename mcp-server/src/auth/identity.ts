// Who may use the board. Two modes, and neither is open: Supabase email codes once a project is
// connected, and a long passcode before that, so the mock board can sit behind real OAuth.
import { createClient } from "@supabase/supabase-js";
import type { Env, Props } from "../env";
import { DEMO_CHURCH_ID, DEMO_LEADER_ID } from "../store/seed";

export const NOT_A_LEADER = "This connector is for church leaders.";
const MIN_PASSCODE_LENGTH = 24;

export type AuthMode = "supabase" | "passcode" | "unconfigured";

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function authMode(env: Env): AuthMode {
  if (!env.LEADER_EMAIL) return "unconfigured";
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) return "supabase";
  if ((env.LEADER_PASSCODE?.length ?? 0) >= MIN_PASSCODE_LENGTH) return "passcode";
  return "unconfigured";
}

export const isLeaderEmail = (env: Env, email: string) => !!env.LEADER_EMAIL && normalizeEmail(email) === normalizeEmail(env.LEADER_EMAIL);

// Both clients are per call and keep no session. verifyOtp leaves the signed-in user on its client,
// so membership lookups must never share a client with it.
function supabase(env: Env) {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function sendEmailCode(env: Env, email: string) {
  const { error } = await supabase(env).auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw new Error(`Supabase couldn't send the code (${error.status ?? "no status"}).`);
}

/** Null when the code is wrong or expired. */
export async function verifyEmailCode(env: Env, email: string, token: string): Promise<string | null> {
  const { data, error } = await supabase(env).auth.verifyOtp({ email, token, type: "email" });
  return error ? null : (data.user?.id ?? null);
}

/** Null when this sign-in isn't a leader of any church. */
export async function leaderProps(env: Env, userId: string, email: string): Promise<Props | null> {
  const { data, error } = await supabase(env).from("memberships").select("church_id, person_id, role").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Supabase membership lookup failed (${error.code}).`);
  if (data?.role !== "leader") return null;
  return { user_id: userId, person_id: data.person_id, church_id: data.church_id, role: "leader", email };
}

export async function passcodeMatches(env: Env, passcode: string) {
  // Comparing fixed-length digests byte by byte, without an early exit, leaks nothing useful.
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [given, expected] = await Promise.all([digest(passcode), digest(env.LEADER_PASSCODE!)]);
  return given.reduce((difference, byte, i) => difference | (byte ^ expected[i]!), 0) === 0;
}

/** The passcode leader acts on the fake demo church, because the mock data is all there is. */
export const mockLeaderProps = (email: string): Props => ({
  user_id: "mock-leader",
  person_id: DEMO_LEADER_ID,
  church_id: DEMO_CHURCH_ID,
  role: "leader",
  email,
});

/** Re-checked on every tool call, so removing a leader cuts access without waiting for token expiry. */
export async function stillLeader(env: Env, props: Props) {
  if (!isLeaderEmail(env, props.email)) return false;
  const mode = authMode(env);
  if (mode === "passcode") return props.church_id === DEMO_CHURCH_ID;
  if (mode === "unconfigured") return false;
  const current = await leaderProps(env, props.user_id, props.email);
  return current?.church_id === props.church_id;
}

// Failed-attempt limit per address. It stops code guessing, which matters because every attempt
// reaches Supabase from the Worker, not from the guesser's own IP.
const MAX_FAILURES = 5;
const LOCK_SECONDS = 900;
const attemptsKey = (email: string) => `th:signin-failures:${normalizeEmail(email)}`;

export async function isLockedOut(env: Env, email: string) {
  return Number((await env.OAUTH_KV.get(attemptsKey(email))) ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(env: Env, email: string) {
  const failures = Number((await env.OAUTH_KV.get(attemptsKey(email))) ?? 0) + 1;
  await env.OAUTH_KV.put(attemptsKey(email), String(failures), { expirationTtl: LOCK_SECONDS });
}

export const clearFailures = (env: Env, email: string) => env.OAUTH_KV.delete(attemptsKey(email));
