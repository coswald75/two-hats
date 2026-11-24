// The tools a man reaches for: ask the Web Bot, request a Prep King brief, call the line, and put Two Hats on his home screen.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, type ChatTurn } from "../api";
import { home, type HomeData } from "./model";

const STARTERS = ["What time is Sunday service?", "What's coming up at church this week?", "What's the church office phone number?"];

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
    <section class="hb-card" aria-labelledby="chat-title">
      <h2 id="chat-title" class="hb-h2">Ask the Web Bot</h2>
      <p class="hb-muted">Service times, events, phone numbers and addresses at church. {own ? "" : `This is ${firstName}'s page; the bot answers as you.`}</p>
      <div class="chat-log" aria-live="polite">
        {turns.length === 0 && (
          <div class="chat-starters">
            {STARTERS.map((s) => <button type="button" class="hb-chip" key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>)}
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
      {error && <p class="hb-error" role="alert">{error}</p>}
      <form class="hb-form" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <label class="hb-field">
          <span>Your question</span>
          <textarea rows={2} value={draft} maxLength={1500} onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(draft); } }} />
        </label>
        <button class="hb-btn" disabled={busy || !draft.trim()}>{busy ? "Asking…" : "Ask"}</button>
      </form>
    </section>
  );
}

/** His own private podcast feed, for Apple Podcasts and CarPlay. One tap to add; a new link stops the old one. */
function Feed() {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    home.feed().then((f) => setUrl(f.url)).catch(() => setUrl(null));
  }, []);
  const make = async () => {
    setBusy(true);
    try {
      setUrl((await home.newFeed()).url);
    } finally {
      setBusy(false);
    }
  };
  const apple = url ? url.replace(/^https:\/\//, "podcasts://") : null;
  return (
    <section class="hb-card" aria-labelledby="feed-title">
      <h2 id="feed-title" class="hb-h2">Listen in your podcast app</h2>
      <p class="hb-muted">Your own private feed of every lesson and talk. It plays through CarPlay and keeps your place.</p>
      {url === undefined ? null : url ? (
        <>
          <a class="hb-btn big" href={apple!}>Add to Apple Podcasts</a>
          <button class="hb-btn ghost" onClick={async () => { await navigator.clipboard?.writeText(url).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy the link for another app"}</button>
          <p class="hb-muted small">This link is just for you. Please don't share it. If it ever gets out, <button class="hb-link small" disabled={busy} onClick={make}>make a new one</button> and the old one stops working.</p>
        </>
      ) : (
        <button class="hb-btn big" disabled={busy} onClick={make}>{busy ? "Making your feed…" : "Make my private feed"}</button>
      )}
    </section>
  );
}

/** Request a Prep King brief. Sent only when he presses the button; his name and email come from his sign-in. */
function PrepKing({ requester }: { requester: { name: string; email: string } | null }) {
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
    <section class="hb-card" id="prep-king" aria-labelledby="prepking-title">
      <h2 id="prepking-title" class="hb-h2">Preaching soon? Get a Prep King brief</h2>
      <p class="hb-muted">Name your text and get a written sermon-prep brief, built for you and sent by email.</p>
      {sent ? (
        <>
          <p class="hb-status" role="status">Sent to Prep King. Your brief will come by email.</p>
          <button type="button" class="hb-btn ghost" onClick={() => { setSent(false); setPassage(""); setSunday(""); setNotes(""); }}>Request another</button>
        </>
      ) : (
        <form class="hb-form" onSubmit={submit}>
          <label class="hb-field"><span>Passage</span><input type="text" value={passage} required maxLength={200} placeholder="e.g. Romans 8:28-39" onInput={(e) => setPassage(e.currentTarget.value)} /></label>
          <label class="hb-field"><span>Sunday date (optional)</span><input type="date" value={sunday} min="2025-01-01" max="2028-12-31" onInput={(e) => setSunday(e.currentTarget.value)} /></label>
          <label class="hb-field"><span>Notes (optional)</span><textarea rows={3} value={notes} maxLength={2000} placeholder="Series, audience, anything Prep King should know" onInput={(e) => setNotes(e.currentTarget.value)} /></label>
          {requester && <p class="hb-muted small">Sending as {requester.name || "you"}{requester.email ? ` (${requester.email})` : ""}. The brief comes to that email.</p>}
          {error && <p class="hb-error" role="alert">{error}</p>}
          <button class="hb-btn" disabled={busy || !passage.trim()}>{busy ? "Sending…" : "Send to Prep King"}</button>
        </form>
      )}
    </section>
  );
}

export function Tools({ data, path }: { data: HomeData; path: string }) {
  const [requester, setRequester] = useState<{ name: string; email: string } | null>(null);
  useEffect(() => {
    api.teamPage(path).then((p) => setRequester(p.requester)).catch(() => {});
  }, [path]);
  const line = data.church.call_line;
  const pretty = line ? line.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3") : null;
  return (
    <>
      <section class="hb-hero small">
        <h1>Tools</h1>
        <p class="hb-muted">Everything here works from the truck, the shop floor or the kitchen table.</p>
      </section>
      {line && (
        <a class="hb-card hb-call" href={`tel:${line}`}>
          <span class="hb-kicker">No typing needed</span>
          <span class="hb-note-title">Call the church line</span>
          <span class="hb-muted">{pretty}. Ask about the church, people and events, out loud. Save it in your phone as "Two Hats".</span>
        </a>
      )}
      {data.me.own && <Feed />}
      <Chat firstName={data.me.first_name} own={data.me.own} />
      <PrepKing requester={requester} />
      <section class="hb-card" aria-labelledby="install">
        <h2 id="install" class="hb-h2">Put Two Hats on your home screen</h2>
        <ol class="hb-steps">
          <li>Open this page in Safari on your iPhone.</li>
          <li>Tap the Share button (the square with the arrow).</li>
          <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        </ol>
        <p class="hb-muted small">Now it opens like an app, and you stay signed in for two weeks at a time.</p>
      </section>
    </>
  );
}
