// The week's podcast episodes as a grid: row labels down the side, one column per episode, and one
// column at a time on a phone. Everything here acts on the sample plan: nothing is sent and no audio
// is made.
import type { PlannerAction, PlannerEpisodeView, PlannerSegment, PlannerView } from "@two-hats/shared/planner";
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";

const SWIPE_PX = 50;

const ROW_LABELS = ["Our People", "Prayer", "Bible Fact", "Leadership", "Theology", "Devotional", "Brotherhood", "Closing Prayer"];

/** Moves as soon as it's clicked, and moves back if the server refuses. */
function Switch({ label, name, checked, disabled, indeterminate, onToggle }: { label: string; name?: string; checked: boolean; disabled: boolean; indeterminate?: boolean; onToggle: (on: boolean) => Promise<boolean> }) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<boolean | null>(null);
  const on = pending ?? checked;
  useEffect(() => {
    input.current!.indeterminate = !!indeterminate;
  }, [indeterminate, on]);
  const toggle = async (next: boolean) => {
    setPending(next);
    await onToggle(next);
    setPending(null);
  };
  return (
    <label class="pl-switch">
      <span>{label}</span>
      <input ref={input} type="checkbox" role="switch" aria-label={name} checked={on} disabled={disabled} onChange={(e) => toggle(e.currentTarget.checked)} />
    </label>
  );
}

function Segment({ segment }: { segment: PlannerSegment }) {
  const [open, setOpen] = useState(false);
  return (
    <section class="pl-cell" data-kind={segment.kind}>
      <p class="pl-row-label">{segment.label}</p>
      {segment.topic && <p class="pl-topic">{segment.topic}</p>}
      <h4>
        {segment.title}
        {segment.chips.map((c) => <span class="chip" key={c}>{c}</span>)}
      </h4>
      <details class="pl-script" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{open ? "▾ Hide script" : "▸ View script"} · {segment.minutes} min</summary>
        <div class="pl-script-text">
          {segment.script.split("\n\n").map((paragraph, i) => <p key={i}>{paragraph}</p>)}
        </div>
      </details>
    </section>
  );
}

/** A note box that stays closed until it's asked for. */
function ChangeBox({ episode, disabled, onSubmit }: { episode: PlannerEpisodeView; disabled: boolean; onSubmit: (note: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  const submit = async (event: Event) => {
    event.preventDefault();
    if (await onSubmit(note.trim())) {
      setNote("");
      setOpen(false);
    }
  };
  return (
    <section class="pl-cell pl-change">
      {episode.revision > 1 && <p class="details">Revision {episode.revision}</p>}
      {episode.notes.length > 0 && <p class="details pl-note">Your note: {episode.notes.at(-1)}</p>}
      {episode.revision > 1 && !episode.approved && <p class="details">Auto-publish is off until you approve this revision: turn Auto on or Publish.</p>}
      {episode.status === "published" && <p class="details">Published, so this episode can't change.</p>}
      {episode.status !== "published" && !open && <button class="pl-change-open" onClick={() => setOpen(true)}>✎ Make a change</button>}
      {episode.status !== "published" && open && (
        <form onSubmit={submit}>
          <label class="field">
            <span>What should change in {episode.title}?</span>
            <textarea rows={4} maxLength={2000} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
          </label>
          <div class="actions">
            <button class="primary" disabled={disabled || !note.trim()}>Regenerate</button>
            <button type="button" class="quiet" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

function Episode({ episode, active, busy, change }: { episode: PlannerEpisodeView; active: boolean; busy: boolean; change: (action: PlannerAction) => Promise<boolean> }) {
  const published = episode.status === "published";
  const { state, text } = episode.window;
  return (
    <article class={active ? "pl-episode active" : "pl-episode"} aria-label={`Episode ${episode.number}: ${episode.title}`}>
      <header class="pl-cell pl-head">
        <h3>Ep {episode.number} · {episode.air_label.split(",")[0]}</h3>
        <div class="pl-meta">
          <span>~{episode.runtime_minutes} min</span> · <span>{published ? "Published" : episode.approved ? "Approved" : "Drafted"}</span> · <Switch label="Auto" name="Auto-publish" checked={episode.auto_publish} disabled={busy || published} onToggle={(on) => change({ action: "set_auto", episode_id: episode.id, on })} />
        </div>
        <p class={`pl-banner ${state}`}>{text}</p>
        {!published && !episode.approved && <button class="pl-publish" disabled={busy} onClick={() => change({ action: "publish", episode_id: episode.id })}>Publish</button>}
      </header>
      {episode.segments.map((segment) => <Segment segment={segment} key={segment.kind} />)}
      <ChangeBox episode={episode} disabled={busy} onSubmit={(note) => change({ action: "request_change", episode_id: episode.id, note })} />
    </article>
  );
}

function FreshWeek({ busy, notes, onSubmit }: { busy: boolean; notes: string[]; onSubmit: (note: string) => Promise<boolean> }) {
  const [note, setNote] = useState("");
  const submit = async (event: Event) => {
    event.preventDefault();
    if (await onSubmit(note.trim())) setNote("");
  };
  return (
    <form class="pl-fresh" onSubmit={submit}>
      <label class="field">
        <span><strong>Add fresh content for the week</strong> <span class="pl-fresh-hint">(announcements, updates, decisions to make)</span></span>
        <textarea rows={2} maxLength={2000} placeholder={'e.g. "Mention the men\'s breakfast moved to Nov 14."'} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      {notes.length > 0 && (
        <ul class="pl-fresh-notes" aria-label="Added to this week">
          {notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      <div class="pl-fresh-actions"><button class="primary" disabled={busy || !note.trim()}>Add to this week</button></div>
    </form>
  );
}

export function Planner({ onFailure }: { onFailure: (failure: unknown) => string }) {
  const [plan, setPlan] = useState<PlannerView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    api.planner()
      .then(({ planner }) => setPlan(planner))
      .catch((failure) => setError(onFailure(failure)))
      .finally(() => setLoaded(true));
  }, [onFailure]);

  const change = async (action: PlannerAction) => {
    setBusy(true);
    setError(null);
    try {
      setPlan((await api.changePlanner(action)).planner);
      return true;
    } catch (failure) {
      setError(onFailure(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const title = <h1>This Week's Podcasts</h1>;
  if (!plan) {
    return (
      <div class="planner">
        <div class="pl-top">{title}</div>
        {error && <p class="error" role="alert">{error}</p>}
        {!error && !loaded && <p class="details" aria-busy="true">Loading the week's plan…</p>}
      </div>
    );
  }

  const open = plan.episodes.filter((e) => e.status !== "published");
  const allAuto = open.length > 0 && open.every((e) => e.auto_publish);
  const someAuto = open.some((e) => e.auto_publish);
  const week = new Date(`${plan.week_of}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  const swipeEnd = (event: TouchEvent) => {
    const start = touch.current;
    const end = event.changedTouches[0];
    touch.current = null;
    if (!start || !end) return;
    const dx = end.clientX - start.x;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) <= Math.abs(end.clientY - start.y)) return;
    setShown((now) => Math.min(plan.episodes.length - 1, Math.max(0, now + (dx < 0 ? 1 : -1))));
  };

  return (
    <div class="planner">
      <div class="pl-top">
        {title}
        <div class="pl-all">
          <Switch label="Auto-publish all" checked={allAuto} indeterminate={someAuto && !allAuto} disabled={busy || open.length === 0} onToggle={(on) => change({ action: "set_auto_all", on })} />
        </div>
      </div>
      <p class="pl-sub">
        Week of {week} · {plan.episodes.length} episodes · ~{Math.round(plan.total_minutes / plan.episodes.length)} min each · Theme: <strong>{plan.theme}</strong> · Voicing takes about{" "}
        <input
          class="pl-turnaround"
          type="number"
          aria-label="Turnaround (hours)"
          min={0}
          max={72}
          step={1}
          value={plan.turnaround_hours}
          disabled={busy}
          onChange={async (e) => {
            const field = e.currentTarget;
            if (field.value === "" || !(await change({ action: "set_turnaround", hours: Number(field.value) }))) field.value = String(plan.turnaround_hours);
          }}
        />{" "}
        hours after you publish
      </p>
      {error && <p class="error" role="alert">{error}</p>}
      <div class="pl-tabs" role="group" aria-label="Choose an episode">
        {plan.episodes.map((episode, index) => (
          <button class={index === shown ? "active" : ""} aria-pressed={index === shown} onClick={() => setShown(index)} key={episode.id}>{episode.air_label.split(",")[0]}</button>
        ))}
      </div>
      <div
        class="pl-table"
        onTouchStart={(e) => {
          const first = e.touches[0];
          touch.current = first ? { x: first.clientX, y: first.clientY } : null;
        }}
        onTouchEnd={swipeEnd}
      >
        {/* Each cell also carries its own label for screen readers and phones, so this column is only visual. */}
        <div class="pl-labels" aria-hidden="true">
          <div />
          {ROW_LABELS.map((label) => <div key={label}>{label}{label === "Devotional" && <small>tied to Theology</small>}</div>)}
          <div />
        </div>
        {plan.episodes.map((episode, index) => <Episode episode={episode} active={index === shown} busy={busy} change={change} key={episode.id} />)}
      </div>
      <FreshWeek busy={busy} notes={plan.week_notes} onSubmit={(note) => change({ action: "fresh_week", note })} />
      <p class="details pl-sample"><strong>Sample plan.</strong> Publish, Regenerate and Add to this week only change this sample: nothing is sent and no audio is made. Turning Auto on approves an episode, and the sample marks it published at its deadline. Regenerate keeps your note, rotates the Bible Fact and turns Auto off until you approve again, but rewrites no script.</p>
      <h2 class="pl-recent">Episodes</h2>
    </div>
  );
}
