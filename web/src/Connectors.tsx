// Connectors: where a leader connects the church's Google Calendar and Planning Center. The sign-in
// happens on Google's or Planning Center's own page; the tokens stay on the server, never here.
import { useEffect, useState } from "preact/hooks";
import { ApiError, connectorApi, type ConnectorView } from "./api";
import "./connectors.css";

export const CONNECTORS_PATH = "/connectors";

const ABOUT: Record<ConnectorView["provider"], string> = {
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
      <p class="cx-about">{ABOUT[c.provider]}</p>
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

export function Connectors() {
  const [list, setList] = useState<ConnectorView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(window.location.search);
  const [banner] = useState(() => {
    const done = params.get("connected");
    if (done) return { ok: true, text: `${done === "google-calendar" ? "Google Calendar" : "Planning Center"} is connected.` };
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
        <p class="intro">Connect the church's calendar so Podcast Planning can fill in each week's dates. You sign in on Google's or Planning Center's own page; Two Hats never sees your password.</p>
      </header>
      {banner && <p class={banner.ok ? "cx-banner ok" : "error"} role="status">{banner.text}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {!list && !error && <div class="loading" aria-busy="true"><div class="skeleton line" /></div>}
      {list && <div class="cx-grid">{list.map((c) => <Card c={c} key={c.provider} onChange={load} />)}</div>}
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
