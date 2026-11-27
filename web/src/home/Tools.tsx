// The tools a man reaches for: ask the Web Bot, request a Prep King brief, call the line, and put Two Hats on his home screen.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, appleLink, overcastLink, type ChatTurn } from "../api";
import { home, type HomeData } from "./model";
import { ErrorText } from "../ErrorText";

const STARTERS = ["What time is Sunday service?", "What's coming up at church this week?", "What's the church office phone number?"];

/** What the Web Bot is plugged into. Providence's own pages say so; the made-up demo church makes no Providence claim. */
export function webBotBlurb(churchName: string): string {
  if (/providence/i.test(churchName)) return "This bot is plugged into many of Providence's admin sources and also a pretty expansive theological database collected by Chris. Chat away!";
  return `This bot is plugged into ${churchName || "the church"}'s admin sources (made up for the demo) and also a pretty expansive theological database collected by Chris. Chat away!`;
}

function Chat({ firstName, own, churchName }: { firstName: string; own: boolean; churchName: string }) {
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
      const { reply } = await api.teamChat(next.slice(-40));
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
      <p class="hb-muted">{webBotBlurb(churchName)}{own ? "" : ` This is ${firstName}'s page; the bot answers as you.`}</p>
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
      {error && <ErrorText text={error} home />}
      <form class="hb-form" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <label class="hb-field">
          <span>Your question</span>
          <textarea rows={2} value={draft} maxLength={6000} onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(draft); } }} />
        </label>
        <button class="hb-btn" disabled={busy || !draft.trim()}>{busy ? "Asking…" : "Ask"}</button>
      </form>
    </section>
  );
}

/** The team's private podcast feed, for Apple Podcasts, Overcast and CarPlay. The pastor makes the link. */
function Feed() {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    home.feed().then((f) => setUrl(f.url)).catch(() => setUrl(null));
  }, []);
  if (url === undefined) return null;
  return (
    <section class="hb-card" aria-labelledby="feed-title">
      <h2 id="feed-title" class="hb-h2">Listen in your podcast app</h2>
      {url ? (
        <>
          <p class="hb-muted">The team's private feed: every episode your pastor ships. It plays through CarPlay and keeps your place.</p>
          <a class="hb-btn big" href={appleLink(url)}>Add to Apple Podcasts</a>
          <a class="hb-btn ghost big" href={overcastLink(url)}>Add to Overcast</a>
          <button class="hb-btn ghost big" onClick={async () => { await navigator.clipboard?.writeText(url).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy the link for another app"}</button>
          <ol class="hb-muted small hb-steps">
            <li>Tap a button above on this phone.</li>
            <li>Your app asks to follow the show. Say yes.</li>
            <li>New episodes arrive by themselves.</li>
          </ol>
          <p class="hb-muted small">This link is for our team only. Please don't share it.</p>
        </>
      ) : (
        <p class="hb-muted">Your pastor hasn't turned on the team's podcast feed yet. Episodes play right here in the meantime.</p>
      )}
    </section>
  );
}

/** The open demo can't request a brief, so it shows a finished one: Prep King's own published sample. */
const SAMPLE_BRIEF = {
  title: "Psalm 23: Pursued by Goodness",
  pages: 23,
  pdf: "/demo/prep-king-sample-psalm-23.pdf",
  cover: "/demo/prep-king-sample-psalm-23-cover.jpg",
};

/** Request a Prep King brief. On a real church, name and email come from his sign-in. In the open demo, the visitor types an address; the brief is not sent. */
function PrepKing({ requester, demo }: { requester: { name: string; email: string } | null; demo?: boolean }) {
  const [passage, setPassage] = useState("");
  const [notes, setNotes] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy || !passage.trim()) return;
    if (demo && !email.trim()) {
      setError("Enter the email address where the brief should go.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.prepKing({ passage, notes: notes || undefined, ...(demo ? { email: email.trim() } : {}) });
      setSent(true);
      if (demo) setEmail("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Couldn't send that. Please try again.");
      if (demo) setEmail("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="hb-card" id="prep-king" aria-labelledby="prepking-title">
      <h2 id="prepking-title" class="hb-h2">Teaching Soon? Get a Prep King brief</h2>
      <p class="hb-muted">Name your text and get a written sermon-prep brief, built for you and sent by email. Warning: this prompt is quite powerful and will produce over 20 pages of material!</p>
      {demo && <div class="hb-soon-banner" role="status"><p>Prep King isn't available in the demo. The brief is sent by an outside service, and we can't mark it as fictional Demo Community Church data, so nothing will be sent.</p></div>}
      {demo && (
        <a class="hb-sample-brief" href={SAMPLE_BRIEF.pdf} target="_blank" rel="noopener">
          <img src={SAMPLE_BRIEF.cover} alt="" width={120} height={155} loading="lazy" />
          <span>
            <span class="hb-kicker">See what comes back</span>
            <span class="hb-note-title">{SAMPLE_BRIEF.title}</span>
            <span class="hb-muted small">A real Prep King sample brief: {SAMPLE_BRIEF.pages} pages of context, word study, outline, illustrations and questions. Opens as a PDF.</span>
          </span>
        </a>
      )}
      {sent ? (
        <>
          <p class="hb-status" role="status">Sent to Prep King. Your brief will come by email.</p>
          <button type="button" class="hb-btn ghost" onClick={() => { setSent(false); setPassage(""); setNotes(""); }}>Request another</button>
        </>
      ) : (
        <form class="hb-form" onSubmit={submit}>
          <label class="hb-field"><span>Passage</span><input type="text" value={passage} required maxLength={200} placeholder="e.g. Romans 8:28-39" onInput={(e) => setPassage(e.currentTarget.value)} /></label>
          <label class="hb-field"><span>Notes (optional)</span><textarea rows={3} value={notes} maxLength={2000} placeholder="Series, audience, anything Prep King should know" onInput={(e) => setNotes(e.currentTarget.value)} /></label>
          {demo ? (
            <label class="hb-field"><span>Email</span><input type="email" value={email} required maxLength={254} placeholder="you@example.com" autoComplete="email" onInput={(e) => setEmail(e.currentTarget.value)} /></label>
          ) : (
            requester && <p class="hb-muted small">Sending as {requester.name || "you"}{requester.email ? ` (${requester.email})` : ""}. The brief comes to that email.</p>
          )}
          {error && <ErrorText text={error} home />}
          <button class="hb-btn" disabled={busy || !passage.trim() || demo}>{busy ? "Sending…" : "Send to Prep King"}</button>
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
      <Chat firstName={data.me.first_name} own={data.me.own} churchName={data.church.name} />
      <PrepKing requester={requester} demo={!!data.church.demo} />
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
