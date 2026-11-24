// A team man's own page: a greeting, the Web Bot front and center, and room for what comes next.
// Big type and plain buttons, for men who'd rather call than click.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, type ChatTurn, type TeamPage } from "./api";

const STARTERS = ["What time is Sunday service?", "What's coming up at church this week?", "What's the church office phone number?"];

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function Chat({ firstName, own }: { firstName: string; own: boolean }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView({ block: "nearest" }), [turns, busy]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const next = [...turns, { role: "user" as const, content: text }];
    setTurns(next);
    setDraft("");
    setBusy(true);
    setError(null);
    try {
      const { reply } = await api.teamChat(next);
      setTurns([...next, { role: "assistant", content: reply }]);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Something went wrong. Please try again.");
      setTurns(turns);
      setDraft(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="home-chat" aria-labelledby="chat-title">
      <h2 id="chat-title">Ask the Web Bot</h2>
      <p class="body">Ask about service times, events, phone numbers and addresses at church. {own ? "" : `This is ${firstName}'s page; the bot answers as you.`}</p>
      <div class="chat-log" aria-live="polite">
        {turns.length === 0 && (
          <div class="chat-starters">
            {STARTERS.map((s) => (
              <button type="button" class="quiet chat-starter" key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <p class={t.role === "user" ? "chat-turn mine" : "chat-turn bot"} key={i}>
            <span class="chat-who">{t.role === "user" ? "You" : "Web Bot"}</span>
            {t.content}
          </p>
        ))}
        {busy && <p class="chat-turn bot" aria-busy="true"><span class="chat-who">Web Bot</span>Looking that up…</p>}
        <div ref={end} />
      </div>
      {error && <p class="error" role="alert">{error}</p>}
      <form class="chat-form" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <label class="field">
          <span>Your question</span>
          <textarea rows={2} value={draft} maxLength={1500} onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(draft); } }} />
        </label>
        <button class="primary wide" disabled={busy || !draft.trim()}>{busy ? "Asking…" : "Ask"}</button>
      </form>
    </section>
  );
}

/** Request a Prep King brief. Sent only when he presses the button; his name and email come from his sign-in. */
function PrepKing({ requester }: { requester: TeamPage["requester"] }) {
  const [passage, setPassage] = useState("");
  const [sunday, setSunday] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy || !passage.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.prepKing({ passage, sunday: sunday || undefined, notes: notes || undefined });
      setSent(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Couldn't send that. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="home-more home-prepking" id="prep-king" aria-labelledby="prepking-title">
      <h2 id="prepking-title">Request a Prep King report</h2>
      <p class="body">Name your Sunday text and get a written sermon-prep brief, built for you.</p>
      {sent ? (
        <>
          <p class="body prepking-sent" role="status">Sent to Prep King. Your brief will come by email.</p>
          <button type="button" class="quiet" onClick={() => { setSent(false); setPassage(""); setSunday(""); setNotes(""); }}>Request another</button>
        </>
      ) : (
        <form onSubmit={submit}>
          <label class="field"><span>Passage</span><input type="text" value={passage} required maxLength={200} placeholder="e.g. Romans 8:28-39" onInput={(e) => setPassage(e.currentTarget.value)} /></label>
          <label class="field"><span>Sunday date (optional)</span><input type="date" value={sunday} min="2025-01-01" max="2028-12-31" onInput={(e) => setSunday(e.currentTarget.value)} /></label>
          <label class="field"><span>Notes (optional)</span><textarea rows={3} value={notes} maxLength={2000} placeholder="Series, audience, anything Prep King should know" onInput={(e) => setNotes(e.currentTarget.value)} /></label>
          <p class="hint">Sending as {requester.name || "you"}{requester.email ? ` (${requester.email})` : ""}. The brief comes to that email.</p>
          {error && <p class="error" role="alert">{error}</p>}
          <button class="primary wide" disabled={busy || !passage.trim()}>{busy ? "Sending…" : "Send to Prep King"}</button>
        </form>
      )}
    </section>
  );
}

export function Home({ path, onSignedOut }: { path: string; onSignedOut: () => void }) {
  const [page, setPage] = useState<TeamPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.teamPage(path).then((p) => {
      setPage(p);
      document.title = `${p.first_name} · Two Hats`;
    }).catch((failure) => {
      if (failure instanceof ApiError && failure.status === 401) onSignedOut();
      setError(failure instanceof ApiError ? failure.message : "Something went wrong.");
    });
  }, [path, onSignedOut]);

  const signOut = async () => {
    await api.teamSignOut().catch(() => {});
    if (page?.viewer === "leader") window.location.assign("/");
    else onSignedOut();
  };

  return (
    <main class="home">
      <header class="home-head">
        <p class="wordmark">Two Hats</p>
        <div class="home-account">
          {page?.viewer === "leader" && <a class="text-link" href="/">Back to the board</a>}
          {page?.viewer === "member" && <button class="text-link" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      {error && <p class="error" role="alert">{error}</p>}
      {!page && !error && <div class="loading" aria-busy="true"><div class="skeleton heading" /></div>}
      {page && (
        <>
          <p class="eyebrow">{page.church_name}</p>
          <h1>{greeting()}, {page.first_name}.</h1>
          <hr class="rule" />
          <Chat firstName={page.first_name} own={page.own} />
          <PrepKing requester={page.requester} />
          <section class="home-more" aria-labelledby="more-title">
            <h2 id="more-title">More coming</h2>
            <p class="body">More will show up here soon.</p>
          </section>
        </>
      )}
    </main>
  );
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
