// Sign-in pages for /authorize. Fidelis styling; everything from the client is escaped.
import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";
import type { AuthMode } from "@two-hats/shared/identity";

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const STYLE = `
@font-face { font-family: "Source Serif 4"; font-weight: 500; src: url(/fonts/source-serif-4-500.woff2) format("woff2"); }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
  background: #fbf8f1; color: #22272b; font: 16px/1.5 Inter, system-ui, sans-serif; }
main { width: 100%; max-width: 420px; }
.eyebrow { margin: 0 0 12px; color: #14546f; font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: 0; font: 500 28px/1.2 "Source Serif 4", Georgia, serif; }
hr { width: 40px; margin: 16px 0; border: 0; border-top: 2px solid #b8472f; }
p { color: #3b434b; }
.who { padding: 12px 0; border-top: 1px solid #e8e2d4; border-bottom: 1px solid #e8e2d4; font-size: 14px; }
.warn { padding: 12px; background: #f6ecd0; color: #22272b; font-size: 14px; }
.error { color: #b8472f; font-weight: 500; }
label { display: block; margin: 16px 0 4px; font-size: 14px; font-weight: 500; }
input { width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid #e8e2d4; border-radius: 6px; background: #fff; font: inherit; }
.actions { display: flex; gap: 12px; margin-top: 20px; }
button { min-height: 44px; padding: 8px 20px; border: 1px solid #14546f; border-radius: 6px; font: inherit; font-weight: 500; cursor: pointer; }
.primary { background: #14546f; color: #fff; }
.primary:hover { background: #0f4258; }
.quiet { background: transparent; color: #14546f; }
details { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e8e2d4; font-size: 14px; }
summary { min-height: 44px; color: #14546f; cursor: pointer; }
`;

function html(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · Two Hats</title><style>${STYLE}</style></head><body><main>
<p class="eyebrow">Two Hats</p><h1>${escape(title)}</h1><hr>${body}</main></body></html>`;
}

// frame-ancestors stops clickjacking. No form-action: Chrome applies it to the redirect back to the client.
export function pageResponse(body: string, headers = new Headers(), status = 200) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(body, { status, headers });
}

export function signInPage(details: ConsentDescription, handle: string, mode: AuthMode, passcodeFallback: boolean, error?: string) {
  const loopback = details.redirectIsLoopback
    ? `<p class="warn">This sends access to an app on your computer. Continue only if you just started signing in from it.</p>`
    : "";
  const passcode = mode === "passcode"
    ? `<label for="passcode">Passcode</label><input id="passcode" name="passcode" type="password" autocomplete="current-password" required>`
    : "";
  const fallback = mode === "supabase" && passcodeFallback
    ? `<details><summary>Use the passcode instead (sample church only)</summary>
  <label for="passcode">Passcode</label><input id="passcode" name="passcode" type="password" autocomplete="current-password">
  <div class="actions"><button class="quiet" name="decision" value="passcode">Sign in with passcode</button></div></details>`
    : "";
  return html("Sign in to the board", `
<p class="who"><strong>${escape(details.clientName)}</strong> is asking to use your board. Access will be sent to <strong>${escape(details.redirectHost)}</strong>. Continue only if you just started this from there.</p>
${loopback}${error ? `<p class="error">${escape(error)}</p>` : ""}
<form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
  ${passcode}
  <div class="actions"><button class="primary" name="decision" value="approve">${mode === "passcode" ? "Sign in" : "Email me a code"}</button>
  <button class="quiet" name="decision" value="deny" formnovalidate>Cancel</button></div>
  ${fallback}
</form>`);
}

export function codePage(state: string, email: string, error?: string) {
  return html("Enter your code", `
<p>We sent a 6-digit code to <strong>${escape(email)}</strong>. Enter it here, in this same window.</p>
${error ? `<p class="error">${escape(error)}</p>` : ""}
<form method="post" action="/authorize/verify?state=${encodeURIComponent(state)}">
  <label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" required autofocus>
  <div class="actions"><button class="primary">Sign in</button></div>
</form>`);
}

export const messagePage = (title: string, message: string) => html(title, `<p>${escape(message)}</p>`);
