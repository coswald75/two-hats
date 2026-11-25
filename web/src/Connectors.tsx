// Connectors: where a leader connects the church's Google Calendar, Planning Center, and ElevenLabs.
// Calendar sign-in happens on Google's or Planning Center's own page; tokens stay on the server.
// For ElevenLabs the leader pastes an API key; it is sealed on the server and never shown again.
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, connectorApi, type ConnectorView, type ElevenLabsCredits } from "./api";
import "./connectors.css";

export const CONNECTORS_PATH = "/connectors";

const ABOUT: Record<"google-calendar" | "planning-center", string> = {
  "google-calendar": "Read-only. Pulls the week's events into Podcast Planning's dates box. Two Hats can't change or add events.",
  "planning-center": "Pulls the week's church calendar events into Podcast Planning's dates box. Prayer requests stay typed in by you.",
};

const SOON = [
  { name: "Breeze, Church Community Builder or Elvanto", about: "For churches whose people and calendar live in another church database." },
  { name: "YouTube or Vimeo", about: "Bring in sermon videos the church already posts." },
  { name: "Sermon podcast feed (RSS)", about: "Pull the church's published sermons into the library." },
  { name: "Google Drive or Dropbox", about: "Reading lists, notes and documents for the men." },
  { name: "Basecamp or Slack", about: "Where the leaders already talk to each other." },
];

const BANNER: Record<string, string> = {
  state: "That sign-in didn't match this board. Try Connect again.",
  denied: "The connection was cancelled. Nothing was saved.",
  token: "The connection didn't finish. Try Connect again.",
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
const resets = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
const comma = (n: number) => n.toLocaleString("en-US");

function creditLine(c: ElevenLabsCredits) {
  const plan = c.tier ? ` (${c.tier.charAt(0).toUpperCase()}${c.tier.slice(1)} plan)` : "";
  return `${comma(c.left)} of ${comma(c.limit)} characters left${plan}`;
}

function Card({ c, onChange }: { c: ConnectorView; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const redirect = `${window.location.origin}/connectors/callback/${c.provider}`;
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign((await connectorApi.connect(c.provider)).url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't start. Try again.");
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    try {
      await connectorApi.disconnect(c.provider);
      setConfirming(false);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't disconnect. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const chip = c.status === "connected" ? (c.account ? `Connected as ${c.account}` : "Connected") : c.status === "needs_setup" ? "Needs setup" : "Not connected";
  return (
    <section class={`cx-card ${c.status}`} aria-labelledby={`cx-${c.provider}`}>
      <div class="cx-top">
        <h2 id={`cx-${c.provider}`}>{c.name}</h2>
        <span class={`cx-chip ${c.status}`}>{chip}</span>
      </div>
      <p class="cx-about">{ABOUT[c.provider as "google-calendar" | "planning-center"]}</p>
      {c.status === "connected" && c.connected_at && <p class="cx-meta">Connected {day(c.connected_at)}.</p>}
      {c.status === "needs_setup" && (
        <div class="cx-setup">
          <p>An admin has to register Two Hats with {c.name} first. Then it's one click here.</p>
          <p>Still missing on the site: {c.missing.map((m) => <code key={m}>{m}</code>).reduce<preact.ComponentChildren[]>((all, el, i) => (i ? [...all, ", ", el] : [el]), [])}</p>
          <p>Return address to register: <code>{redirect}</code></p>
        </div>
      )}
      <div class="cx-actions">
        {c.status === "not_connected" && <button class="primary" disabled={busy} onClick={connect}>{busy ? "Opening…" : `Connect ${c.name}`}</button>}
        {c.status === "needs_setup" && <button class="primary" disabled aria-describedby={`cx-${c.provider}`}>Connect {c.name}</button>}
        {c.status === "connected" && !confirming && (
          <>
            <button class="quiet" disabled={busy} onClick={connect}>Reconnect</button>
            <button class="quiet" disabled={busy} onClick={() => setConfirming(true)}>Disconnect</button>
          </>
        )}
        {confirming && (
          <div class="cx-confirm" role="group" aria-label={`Disconnect ${c.name}?`}>
            <p>Disconnect {c.name}? Two Hats forgets the connection. Nothing in {c.name} changes.</p>
            <button class="primary" disabled={busy} onClick={disconnect}>Disconnect</button>
            <button class="text-link" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
      </div>
      {error && <p class="error" role="alert">{error}</p>}
    </section>
  );
}

function ElevenCard({ c, onChange }: { c: ConnectorView; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState<{ url: string; playing: boolean } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);

  const save = async () => {
    const value = key.trim();
    if (!value) return setError("Paste an API key first.");
    setBusy(true);
    setError(null);
    try {
      await connectorApi.connectElevenLabs(value);
      setKey("");
      setReplacing(false);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the key. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const changeVoice = async (voice_id: string) => {
    setBusy(true);
    setError(null);
    try {
      await connectorApi.setElevenLabsVoice(voice_id);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the voice. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await connectorApi.testElevenLabsVoice(c.voice_id ?? undefined);
      const url = URL.createObjectURL(blob);
      setClip((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { url, playing: true };
      });
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.play().catch(() => {});
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't play a test clip. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    try {
      await connectorApi.disconnect("elevenlabs");
      setConfirming(false);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't disconnect. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const chip = c.status === "connected"
    ? (c.key_last4 ? `Connected · key ending in ${c.key_last4}` : "Connected")
    : c.status === "needs_setup" ? "Needs setup" : "Not connected";
  const pct = c.credits && c.credits.limit > 0 ? Math.min(100, Math.round((c.credits.left / c.credits.limit) * 100)) : 0;
  const showForm = c.status === "not_connected" || replacing;

  return (
    <section class={`cx-card eleven ${c.status}`} aria-labelledby="cx-elevenlabs">
      <div class="cx-top">
        <h2 id="cx-elevenlabs">ElevenLabs</h2>
        <span class={`cx-chip ${c.status}`}>{chip}</span>
      </div>
      <p class="cx-about">Voices the greeting, dates and prayer requests, and farewell when you ship a podcast episode. The key stays on the server and is never shown again.</p>
      {c.status === "connected" && c.connected_at && <p class="cx-meta">Connected {day(c.connected_at)}.</p>}
      {c.status === "connected" && c.key_last4 && !replacing && (
        <p class="cx-key">API key <code>{`••••••••${c.key_last4}`}</code>. Two Hats will not display the full key.</p>
      )}
      {c.status === "needs_setup" && (
        <div class="cx-setup">
          <p>An admin has to set up this board's database and encryption key first. Then you can paste an ElevenLabs API key here.</p>
          <p>Still missing on the site: {c.missing.map((m) => <code key={m}>{m}</code>).reduce<preact.ComponentChildren[]>((all, el, i) => (i ? [...all, ", ", el] : [el]), [])}</p>
        </div>
      )}
      {c.status === "connected" && !replacing && (
        <div class="cx-el">
          <div class="cx-field">
            <h3>Credits this month</h3>
            {c.credits ? (
              <>
                <p class="cx-credits-num">{creditLine(c.credits)}</p>
                <div class="cx-bar" role="meter" aria-valuemin={0} aria-valuemax={c.credits.limit} aria-valuenow={c.credits.left} aria-label="Characters left this month"><i style={{ width: `${pct}%` }} /></div>
                {c.credits.resets_at && <p class="cx-reset">Resets {resets(c.credits.resets_at)}.</p>}
              </>
            ) : (
              <p class="cx-reset">{c.credits_error ?? "Credits will show once the account answers."}</p>
            )}
          </div>
          <div class="cx-field">
            <h3>Default voice</h3>
            <label for="cx-voice">Used when you tap Ship it on Podcast Planning.</label>
            <select id="cx-voice" value={c.voice_id ?? ""} disabled={busy || !(c.voices && c.voices.length)} onChange={(e) => changeVoice(e.currentTarget.value)}>
              {(c.voices && c.voices.length ? c.voices : c.voice_id ? [{ id: c.voice_id, name: c.voice_name ?? "Saved voice" }] : []).map((v) => (
                <option value={v.id} key={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      {showForm && c.status !== "needs_setup" && (
        <form class="cx-key-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label for="cx-api-key">{replacing ? "Paste a new API key" : "Paste your ElevenLabs API key"}</label>
          <input id="cx-api-key" type="password" autoComplete="off" spellcheck={false} value={key} placeholder="xi-… or sk-…" onInput={(e) => { setKey(e.currentTarget.value); setError(null); }} />
          <p class="cx-helper">Create a key at elevenlabs.io, then paste it here. Two Hats stores it sealed and never shows the full key again.</p>
        </form>
      )}
      <div class="cx-actions">
        {showForm && c.status !== "needs_setup" && (
          <>
            <button class="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : replacing ? "Save new key" : "Save key"}</button>
            {replacing && <button class="text-link" disabled={busy} onClick={() => { setReplacing(false); setKey(""); setError(null); }}>Cancel</button>}
          </>
        )}
        {c.status === "needs_setup" && <button class="primary" disabled>Save key</button>}
        {c.status === "connected" && !confirming && !replacing && (
          <>
            <button class="primary" disabled={busy} onClick={test}>{busy ? "Working…" : "Test voice"}</button>
            <button class="quiet" disabled={busy} onClick={() => { setReplacing(true); setError(null); }}>Replace key</button>
            <button class="quiet" disabled={busy} onClick={() => setConfirming(true)}>Disconnect</button>
          </>
        )}
        {confirming && (
          <div class="cx-confirm" role="group" aria-label="Disconnect ElevenLabs?">
            <p>Disconnect ElevenLabs? Two Hats forgets the key. Ship it turns off until a new key is saved.</p>
            <button class="primary" disabled={busy} onClick={disconnect}>Disconnect</button>
            <button class="text-link" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
      </div>
      {clip && (
        <div class="cx-player" aria-label="Sample of the chosen voice">
          <button class="cx-play" type="button" aria-label="Play test clip" onClick={() => { const a = audioRef.current; if (a) { a.currentTime = 0; a.play().catch(() => {}); } }}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
          </button>
          <p><span class="t">Test clip</span> · This is how your greeting will sound on the men's podcast.</p>
        </div>
      )}
      {error && <p class="error" role="alert">{error}</p>}
    </section>
  );
}

export function Connectors() {
  const [list, setList] = useState<ConnectorView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(window.location.search);
  const [banner] = useState(() => {
    const done = params.get("connected");
    if (done) return { ok: true, text: `${done === "google-calendar" ? "Google Calendar" : done === "elevenlabs" ? "ElevenLabs" : "Planning Center"} is connected.` };
    const failed = params.get("error");
    return failed ? { ok: false, text: BANNER[failed] ?? BANNER.token! } : null;
  });
  const load = async () => {
    try {
      setList((await connectorApi.list()).connectors);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the connectors.");
    }
  };
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", CONNECTORS_PATH);
    load();
  }, []);
  return (
    <div class="cx">
      <header class="page-head">
        <p class="eyebrow">Library</p>
        <h1>Connectors</h1>
        <hr class="rule" />
        <p class="intro">Connect the church's calendar so Podcast Planning can fill in each week's dates, and connect ElevenLabs so Ship it can voice your greeting and farewell. You sign in on Google's or Planning Center's own page. For ElevenLabs you paste an API key; Two Hats stores it sealed and never shows the full key again.</p>
      </header>
      {banner && <p class={banner.ok ? "cx-banner ok" : "error"} role="status">{banner.text}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {!list && !error && <div class="loading" aria-busy="true"><div class="skeleton line" /></div>}
      {list && (
        <div class="cx-grid">
          {list.map((c) => c.provider === "elevenlabs"
            ? <ElevenCard c={c} key={c.provider} onChange={load} />
            : <Card c={c} key={c.provider} onChange={load} />)}
        </div>
      )}
      <h2 class="cx-h2">Coming soon</h2>
      <div class="cx-grid">
        {SOON.map((s) => (
          <section class="cx-card soon" key={s.name} aria-label={s.name}>
            <div class="cx-top">
              <h3>{s.name}</h3>
              <span class="cx-chip soon">Coming soon</span>
            </div>
            <p class="cx-about">{s.about}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
