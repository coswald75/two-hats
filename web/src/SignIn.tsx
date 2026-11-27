// The board's own sign-in: the same two ways in as the Claude connector, an emailed code first and,
// where it's set, a passcode that only reaches the sample church.
import { useState } from "preact/hooks";
import { api, ApiError, type Session } from "./api";
import { MARK_SRC } from "./Brand";

function Field({ label, ...input }: { label: string } & preact.InputHTMLAttributes<HTMLInputElement>) {
  return <label class="field"><span>{label}</span><input {...input} /></label>;
}

export function SignIn({ methods, onSignedIn, onTeam }: { methods: Session["sign_in"]; onSignedIn: () => void; onTeam?: () => void }) {
  const [email, setEmail] = useState("");
  const [passcode, setPasscode] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [usePasscode, setUsePasscode] = useState(!methods.email_code);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = (action: () => Promise<void>) => async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const panel = () => {
    if (!methods.email_code && !methods.passcode) return <p class="body">Sign-in hasn't been set up on this board yet.</p>;
    if (codeSent) {
      return (
        <form onSubmit={attempt(async () => { await api.verifyCode(email, code); onSignedIn(); })}>
          <p class="body">We sent a code to <strong>{email}</strong>. Enter it here, in this same window.</p>
          <Field label="Code" value={code} inputMode="numeric" autoComplete="one-time-code" required autoFocus onInput={(e) => setCode(e.currentTarget.value)} />
          <div class="actions">
            <button class="primary wide" disabled={busy}>{busy ? "Checking…" : "Sign in"}</button>
          </div>
          <button type="button" class="text-link" onClick={() => { setCodeSent(false); setCode(""); setError(null); }}>Use a different email</button>
        </form>
      );
    }
    if (usePasscode) {
      return (
        <form onSubmit={attempt(async () => { await api.signInWithPasscode(email, passcode); onSignedIn(); })}>
          <Field label="Email" type="email" value={email} autoComplete="email" required autoFocus onInput={(e) => setEmail(e.currentTarget.value)} />
          <Field label="Passcode" type="password" value={passcode} autoComplete="current-password" required onInput={(e) => setPasscode(e.currentTarget.value)} />
          <div class="actions">
            <button class="primary wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          </div>
          {methods.email_code && <button type="button" class="text-link" onClick={() => { setUsePasscode(false); setError(null); }}>Email me a code instead</button>}
          <p class="hint">The passcode is for the church leader.</p>
        </form>
      );
    }
    return (
      <form onSubmit={attempt(async () => { await api.requestCode(email); setCodeSent(true); })}>
        <Field label="Email" type="email" value={email} autoComplete="email" required autoFocus onInput={(e) => setEmail(e.currentTarget.value)} />
        <div class="actions">
          <button class="primary wide" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
        </div>
        {methods.passcode && <button type="button" class="text-link" onClick={() => { setUsePasscode(true); setError(null); }}>Use the passcode instead</button>}
      </form>
    );
  };

  return (
    <main class="signin">
      <div class="signin-panel">
        <a class="signin-mark" href="/" aria-label="Two Hats"><img src={MARK_SRC} alt="" width="64" height="64" /></a>
        <p class="wordmark">Two Hats</p>
        <p class="tagline">Behind the scenes, before the Lord.</p>
        <hr class="rule" />
        <h1>Sign in to your board</h1>
        <p class="body">For the pastors who shepherd the men.</p>
        {error && <p class="error" role="alert">{error}</p>}
        {panel()}
        {onTeam && <button type="button" class="text-link" onClick={onTeam}>On a church team? Sign in to your page</button>}
      </div>
    </main>
  );
}
