// The default handler: /authorize and its code step, plus public fonts and the fake-data preview.
// Consent and the email-code step use the library's browser-bound transactions, so a link or a
// form posted from another browser can't complete someone else's sign-in.
import { AuthorizationError, CimdFetchError, type AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Env, Props } from "../env";
import { FONT_ROUTES, previewResponse } from "../ui";
import {
  authMode,
  clearFailures,
  hasPasscode,
  isLeaderEmail,
  isLockedOut,
  leaderProps,
  mockLeaderProps,
  passcodeLeaderProps,
  normalizeEmail,
  NOT_A_LEADER,
  passcodeMatches,
  recordFailure,
  sendEmailCode,
  verifyEmailCode,
} from "@two-hats/shared/identity";
import { codePage, messagePage, pageResponse, signInPage } from "./pages";

const LOCKED = "Too many failed attempts. Wait 15 minutes, then start again from Claude.";
const SIGN_IN_FAILED = "That didn't match. Check it and try again.";

const denied = (headers?: Headers) => pageResponse(messagePage("Not available", NOT_A_LEADER), headers, 403);

async function finish(env: Env, request: AuthRequest, props: Props, headers: Headers) {
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request,
    userId: props.user_id,
    metadata: { label: props.email },
    scope: request.scope,
    props,
  });
  headers.set("Location", redirectTo);
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 302, headers });
}

async function showSignIn(request: Request, env: Env) {
  const mode = authMode(env);
  const open = env.AUTH_MODE === "open" && !env.SUPABASE_SERVICE_ROLE_KEY && !!env.LEADER_EMAIL;
  if (mode === "unconfigured" && !open) {
    return pageResponse(messagePage("Not set up yet", "This board's sign-in hasn't been configured."), undefined, 503);
  }
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  // Registration is open, as Claude requires, so the redirect is the check that matters: tokens
  // only ever go to hosts on this list, whatever a client registered.
  const allowed = env.ALLOWED_REDIRECT_ORIGINS.split(",").map((origin) => origin.trim());
  if (!allowed.includes(new URL(details.redirectUri).origin)) {
    return pageResponse(messagePage("Not available", `Two Hats doesn't send access to ${details.redirectHost}.`), undefined, 403);
  }
  // Dev period only: AUTH_MODE=open completes the grant as the demo leader with no form, passcode
  // or cookie. Refused whenever the Supabase service key is set, so it can only reach mock data.
  if (open) {
    return finish(env, authRequest, mockLeaderProps(normalizeEmail(env.LEADER_EMAIL!)), new Headers());
  }
  const consent = await oauth.beginConsent(authRequest);
  return pageResponse(signInPage(details, consent.handle, mode, hasPasscode(env)), consent.headers);
}

// The consent handle is single use and approveConsent has already spent it, so a failed attempt
// needs a fresh handle on a new form. Otherwise Back + retry reads "expired or was already used".
async function retrySignIn(env: Env, authRequest: AuthRequest, headers: Headers, error: string, status: number) {
  const oauth = env.OAUTH_PROVIDER;
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.forEach((value, name) => { if (name.toLowerCase() === "set-cookie") headers.append(name, value); });
  return pageResponse(signInPage(details, consent.handle, authMode(env), hasPasscode(env), error), headers, status);
}

async function submitSignIn(request: Request, env: Env) {
  const form = await request.formData();
  const handle = String(form.get("handle"));
  const oauth = env.OAUTH_PROVIDER;
  const decision = form.get("decision");
  if (decision !== "approve" && decision !== "passcode") {
    const { redirectTo, headers } = await oauth.denyConsent(request, handle);
    headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers });
  }
  const { request: authRequest, headers } = await oauth.approveConsent(request, handle);
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!isLeaderEmail(env, email)) return denied(headers);
  if (await isLockedOut(env, email)) return pageResponse(messagePage("Please wait", LOCKED), headers, 429);

  if (authMode(env) === "passcode" || decision === "passcode") {
    if (!hasPasscode(env) || !(await passcodeMatches(env, String(form.get("passcode") ?? "")))) {
      await recordFailure(env, email);
      return retrySignIn(env, authRequest, headers, "That passcode didn't match. Check it and try again.", 401);
    }
    await clearFailures(env, email);
    const props = await passcodeLeaderProps(env, email);
    if (!props) return retrySignIn(env, authRequest, headers, NOT_A_LEADER, 403);
    return finish(env, authRequest, props, headers);
  }

  try {
    await sendEmailCode(env, email);
  } catch (error) {
    console.error("email code failed", error instanceof Error ? error.message : "unknown");
    return pageResponse(messagePage("No code sent", "We couldn't email a code just now. Start again from Claude in a few minutes."), headers, 502);
  }
  const { state } = await oauth.beginUpstream(authRequest, { data: { email }, headers });
  return pageResponse(codePage(state, email), headers);
}

async function submitCode(request: Request, env: Env) {
  const form = await request.formData();
  const oauth = env.OAUTH_PROVIDER;
  const { request: authRequest, data, headers } = await oauth.finishUpstream<{ email: string }>(request);
  const { email } = data;
  if (await isLockedOut(env, email)) return pageResponse(messagePage("Please wait", LOCKED), headers, 429);

  const userId = await verifyEmailCode(env, email, String(form.get("code") ?? "").trim());
  if (!userId) {
    await recordFailure(env, email);
    // The state is single use, so a retry needs a fresh one.
    const { state } = await oauth.beginUpstream(authRequest, { data: { email }, headers });
    return pageResponse(codePage(state, email, SIGN_IN_FAILED), headers, 401);
  }
  await clearFailures(env, email);
  const props = await leaderProps(env, userId, email);
  if (!props) return denied(headers);
  return finish(env, authRequest, props, headers);
}

async function route(request: Request, env: Env) {
  const { pathname } = new URL(request.url);
  if (pathname === "/authorize" && request.method === "GET") return showSignIn(request, env);
  if (pathname === "/authorize" && request.method === "POST") return submitSignIn(request, env);
  if (pathname === "/authorize/verify" && request.method === "POST") return submitCode(request, env);
  const font = FONT_ROUTES[pathname];
  if (font) {
    return new Response(font, {
      headers: { "Content-Type": "font/woff2", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=31536000, immutable" },
    });
  }
  if (pathname === "/") return previewResponse(request);
  return new Response("Not found", { status: 404 });
}

export const authHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        const message = error instanceof AuthorizationError ? error.description : "This app could not be verified.";
        return pageResponse(messagePage("Sign-in stopped", message || "This sign-in expired. Start again from Claude."), undefined, 400);
      }
      console.error("authorize failed", error instanceof Error ? error.message : "unknown");
      return pageResponse(messagePage("Something went wrong", "Sign-in failed on our side. Please try again from Claude."), undefined, 500);
    }
  },
};
