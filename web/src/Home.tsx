// A team man's own page (the home base in ./home) and the team sign-in form.
import { useState } from "preact/hooks";
import { api, ApiError } from "./api";

import { HomeBase } from "./home/HomeBase";

export function Home({ path, onSignedOut }: { path: string; onSignedOut: () => void }) {
  const signOut = async () => {
    await api.teamSignOut().catch(() => {});
    onSignedOut();
  };
  return <HomeBase path={path} onSignedOut={onSignedOut} signOut={signOut} />;
}

export function TeamSignIn({ onSignedIn, onLeader }: { onSignedIn: (path: string) => void; onLeader?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { path } = await api.teamSignIn(email, password);
      onSignedIn(path);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="signin">
      <div class="signin-panel">
        <p class="wordmark">Two Hats</p>
        <hr class="rule" />
        <h1>Sign in to your page</h1>
        <p class="body">Use the email the church has for you, and the team password.</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form onSubmit={submit}>
          <label class="field"><span>Email</span><input type="email" value={email} autoComplete="email" required autoFocus onInput={(e) => setEmail(e.currentTarget.value)} /></label>
          <label class="field"><span>Team password</span><input type="password" value={password} autoComplete="current-password" required onInput={(e) => setPassword(e.currentTarget.value)} /></label>
          <div class="actions">
            <button class="primary wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          </div>
        </form>
        {onLeader && <button type="button" class="text-link" onClick={onLeader}>Church leader? Sign in to the board</button>}
      </div>
    </main>
  );
}
