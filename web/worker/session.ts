// A signed-in browser: a random token in an HttpOnly cookie, and the leader's props in KV under the
// token's hash, so a read of KV can't be replayed as a cookie. Deleting the row ends the session.
import type { IdentityEnv, ManProps, Props } from "@two-hats/shared/identity";

const COOKIE = "th_session";
const MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

async function keyFor(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return `th:web-session:${hex(new Uint8Array(digest))}`;
}

function tokenFrom(request: Request) {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const pair = cookies.map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1) || null;
}

function cookie(request: Request, value: string, maxAge: number) {
  // Plain http only happens on localhost, where Safari would drop a Secure cookie.
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/** Returns the Set-Cookie value for the new session. */
export async function startSession(env: IdentityEnv, request: Request, props: Props) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.OAUTH_KV.put(await keyFor(token), JSON.stringify(props), { expirationTtl: MAX_AGE_SECONDS });
  return cookie(request, token, MAX_AGE_SECONDS);
}

export async function readSession(env: IdentityEnv, request: Request): Promise<Props | null> {
  const token = tokenFrom(request);
  if (!token) return null;
  return env.OAUTH_KV.get<Props>(await keyFor(token), "json");
}

// The men's app sends its token in a header, not a cookie, so no other site's page can send it for him,
// and it's kept under its own prefix, so it can never be read as a leader's session.
const manKeyFor = async (token: string) => `th:man-session:${(await keyFor(token)).slice("th:web-session:".length)}`;

function bearerFrom(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ?? null;
}

/** Returns the token for the app to keep. */
export async function startManSession(env: IdentityEnv, props: ManProps) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.OAUTH_KV.put(await manKeyFor(token), JSON.stringify(props), { expirationTtl: MAX_AGE_SECONDS });
  return token;
}

export async function readManSession(env: IdentityEnv, request: Request): Promise<ManProps | null> {
  const token = bearerFrom(request);
  return token ? env.OAUTH_KV.get<ManProps>(await manKeyFor(token), "json") : null;
}

export async function endManSession(env: IdentityEnv, request: Request) {
  const token = bearerFrom(request);
  if (token) await env.OAUTH_KV.delete(await manKeyFor(token));
}

/** Returns the Set-Cookie value that clears it. */
export async function endSession(env: IdentityEnv, request: Request) {
  const token = tokenFrom(request);
  if (token) await env.OAUTH_KV.delete(await keyFor(token));
  return cookie(request, "", 0);
}

// A team man's own home page: its own cookie and KV prefix, so it can never be read as a leader's
// session and opens no leader route.
const MEMBER_COOKIE = "th_member";
const memberKeyFor = async (token: string) => `th:member-session:${(await keyFor(token)).slice("th:web-session:".length)}`;

export interface MemberProps extends Record<string, unknown> {
  role: "member";
  person_id: string;
  church_id: string;
  email: string;
}

function memberTokenFrom(request: Request) {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const pair = cookies.map((c) => c.trim()).find((c) => c.startsWith(`${MEMBER_COOKIE}=`));
  return pair?.slice(MEMBER_COOKIE.length + 1) || null;
}

function memberCookie(request: Request, value: string, maxAge: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${MEMBER_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

export async function startMemberSession(env: IdentityEnv, request: Request, props: MemberProps) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.OAUTH_KV.put(await memberKeyFor(token), JSON.stringify(props), { expirationTtl: MAX_AGE_SECONDS });
  return memberCookie(request, token, MAX_AGE_SECONDS);
}

export async function readMemberSession(env: IdentityEnv, request: Request): Promise<MemberProps | null> {
  const token = memberTokenFrom(request);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const props = await env.OAUTH_KV.get<MemberProps>(await memberKeyFor(token), "json");
  return props?.role === "member" ? props : null;
}

export async function endMemberSession(env: IdentityEnv, request: Request) {
  const token = memberTokenFrom(request);
  if (token) await env.OAUTH_KV.delete(await memberKeyFor(token));
  return memberCookie(request, "", 0);
}
