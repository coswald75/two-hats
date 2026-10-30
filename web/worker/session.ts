// A signed-in browser: a random token in an HttpOnly cookie, and the leader's props in KV under the
// token's hash, so a read of KV can't be replayed as a cookie. Deleting the row ends the session.
import type { IdentityEnv, Props } from "@two-hats/shared/identity";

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

/** Returns the Set-Cookie value that clears it. */
export async function endSession(env: IdentityEnv, request: Request) {
  const token = tokenFrom(request);
  if (token) await env.OAUTH_KV.delete(await keyFor(token));
  return cookie(request, "", 0);
}
