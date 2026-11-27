// What callers hear on the Two Hats phone line after their name. Blank means the line reads the
// upcoming schedule from AA Bot. The church is always the signed-in leader's.
import { useEffect, useState } from "preact/hooks";
import { CALL_ANNOUNCEMENT_MAX, type CallAnnouncement } from "@two-hats/shared/call-announcement";
import { api } from "./api";
import { ErrorText } from "./ErrorText";

export function CallLine() {
  const [current, setCurrent] = useState<CallAnnouncement | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    api.callAnnouncement().then((data) => {
      if ("configured" in data) return setOffline(true);
      setCurrent(data);
      setText(data.body ?? "");
    }).catch((e: Error) => setError(e.message));
  }, []);

  const save = async (body: string | null) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await api.setCallAnnouncement(body);
      setCurrent(data);
      setText(data.body ?? "");
      setMessage(data.body ? "Saved. Callers hear this from the next call." : "Cleared. Callers hear the AA Bot schedule.");
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  };

  if (offline) {
    return (
      <section class="call-line" aria-labelledby="call-line-title">
        <h2 id="call-line-title">Call line announcement</h2>
        <p class="call-line-now">Nothing set for this week.</p>
        <p class="hint">The phone line isn't connected to this board yet.</p>
      </section>
    );
  }

  if (!editing) {
    return (
      <section class="call-line" aria-labelledby="call-line-title">
        <h2 id="call-line-title">Call line announcement</h2>
        {error && <ErrorText text={error} />}
        {current?.body ? (
          <p class="call-line-now">{current.body}</p>
        ) : current?.source === "calendar" && current.spoken ? (
          <>
            {/* The demo church: the line reads the sample church calendar. */}
            <p class="call-line-now">{current.spoken}</p>
            <p class="hint">Callers hear the church calendar.</p>
          </>
        ) : current?.source === "provbot" && current.spoken ? (
          <>
            {/* With nothing typed, the line reads AA Bot's upcoming schedule; show it, dates and all. */}
            <p class="call-line-now">{current.spoken}</p>
            <p class="hint">Callers hear the AA Bot schedule.</p>
          </>
        ) : (
          <p class="call-line-now">Nothing set for this week.</p>
        )}
        {message && <p class="hint" role="status">{message}</p>}
        <button class="quiet" disabled={!current} onClick={() => { setMessage(null); setEditing(true); }}>Edit</button>
      </section>
    );
  }

  return (
    <section class="call-line" aria-labelledby="call-line-title">
      <h2 id="call-line-title">Call line announcement</h2>
      <p class="intro">Callers are greeted by name and offered what's coming up. When they ask, the line reads this. Leave it blank to read the upcoming schedule from AA Bot. A sentence or two is plenty. Callers who aren't on the team list hear it too, so keep it public.</p>
      {error && <ErrorText text={error} />}
      <div class="field">
      <label for="call-line-text">What callers hear</label>
      <textarea
        id="call-line-text"
        rows={4}
        maxLength={CALL_ANNOUNCEMENT_MAX}
        value={text}
        placeholder={current?.source === "provbot" || current?.source === "calendar" ? current.spoken : "Coming up this week..."}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        disabled={busy || !current}
      />
      </div>
      <p class="hint">{text.length}/{CALL_ANNOUNCEMENT_MAX}{current?.source === "provbot" && !text ? " · Using the AA Bot schedule" : ""}</p>
      <div class="actions">
        <button class="primary" disabled={busy || !current || text.trim() === (current.body ?? "")} onClick={() => save(text)}>Save</button>
        {current?.body && <button class="quiet" disabled={busy} onClick={() => save(null)}>Use AA Bot schedule</button>}
        <button class="quiet" disabled={busy} onClick={() => { setText(current?.body ?? ""); setEditing(false); }}>Cancel</button>
      </div>
      {message && <p class="hint" role="status">{message}</p>}
      {current && <p class="hint">{current.preview}</p>}
    </section>
  );
}
