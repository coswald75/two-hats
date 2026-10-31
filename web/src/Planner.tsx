// The week's four podcast episodes as columns of aligned segments; one column at a time on a phone.
// Everything here acts on the sample plan: nothing is sent and no audio is made.
import type { PlannerAction, PlannerEpisodeView, PlannerSegment, PlannerView } from "@two-hats/shared/planner";
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";

const SWIPE_PX = 50;

/** Moves as soon as it's clicked, and moves back if the server refuses. */
function Switch({ label, checked, disabled, indeterminate, onToggle }: { label: string; checked: boolean; disabled: boolean; indeterminate?: boolean; onToggle: (on: boolean) => Promise<boolean> }) {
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
      <input ref={input} type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => toggle(e.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Segment({ segment }: { segment: PlannerSegment }) {
  return (
    <section class="pl-cell" data-kind={segment.kind}>
      <div class="pl-cell-head">
        <p class="pl-row-label">{segment.label}</p>
        <span class="label">~{segment.minutes} min</span>
      </div>
      <h4>{segment.title}</h4>
      {segment.chips.length > 0 && <p class="pl-chips">{segment.chips.map((c) => <span class="chip" key={c}>{c}</span>)}</p>}
      <details class="pl-script">
        <summary>View script</summary>
        {segment.script.split("\n\n").map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      </details>
    </section>
  );
}

/** A note box that stays closed until it's asked for. */
function ChangeBox({ episode, disabled, onSubmit }: { episode: PlannerEpisodeView; disabled: boolean; onSubmit: (note: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  if (episode.status === "published") return <section class="pl-cell pl-change"><p class="details">Published, so this episode can't change.</p></section>;
  if (!open) return <section class="pl-cell pl-change"><button class="quiet" onClick={() => setOpen(true)}>Make a change</button></section>;

  const submit = async (event: Event) => {
    event.preventDefault();
    if (await onSubmit(note.trim())) {
      setNote("");
      setOpen(false);
    }
  };
  return (
    <section class="pl-cell pl-change">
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
    </section>
  );
}

function Episode({ episode, active, busy, change }: { episode: PlannerEpisodeView; active: boolean; busy: boolean; change: (action: PlannerAction) => Promise<boolean> }) {
  const published = episode.status === "published";
  return (
    <article class={active ? "pl-episode active" : "pl-episode"} aria-label={`Episode ${episode.number}: ${episode.title}`}>
      <header class="pl-cell pl-head">
        <p class="eyebrow">Episode {episode.number} · {episode.air_label}</p>
        <h3>{episode.title}</h3>
        <div class="meta">
          <span class="label">{episode.runtime_minutes} min</span>
          <span class={published ? "chip pl-status" : "badge"}>{published ? "Published" : "Draft"}</span>
          {episode.revision > 1 && <span class="label">Revision {episode.revision}</span>}
        </div>
        <Switch label="Auto-publish" checked={episode.auto_publish} disabled={busy || published} onToggle={(on) => change({ action: "set_auto", episode_id: episode.id, on })} />
        <p class={`pl-banner ${episode.window.state}`}>{episode.window.text}</p>
        {!published && <button class="primary" disabled={busy} onClick={() => change({ action: "publish", episode_id: episode.id })}>Publish</button>}
        {episode.notes.length > 0 && <p class="details pl-note">Your note: {episode.notes.at(-1)}</p>}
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
      <h3>Fresh content for the week</h3>
      <label class="field">
        <span>What should this week's episodes cover instead?</span>
        <textarea rows={3} maxLength={2000} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      <div class="actions"><button class="primary" disabled={busy || !note.trim()}>Regenerate the week</button></div>
      {notes.length > 0 && <p class="details">Your note: {notes.at(-1)}</p>}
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

  if (!plan) return error ? <p class="error" role="alert">{error}</p> : loaded ? null : <p class="details" aria-busy="true">Loading the week's plan…</p>;

  const open = plan.episodes.filter((e) => e.status !== "published");
  const allAuto = open.length > 0 && open.every((e) => e.auto_publish);
  const someAuto = open.some((e) => e.auto_publish);
  const week = new Date(`${plan.week_of}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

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
      <div class="pl-week">
        <div>
          <p class="eyebrow">Week of {week} · {plan.episodes.length} episodes · {plan.total_minutes} min</p>
          <h2>{plan.theme}</h2>
        </div>
        <div class="pl-controls">
          <Switch label="Auto-publish all" checked={allAuto} indeterminate={someAuto && !allAuto} disabled={busy || open.length === 0} onToggle={(on) => change({ action: "set_auto_all", on })} />
          <label class="field pl-turnaround">
            <span>Turnaround (hours)</span>
            <input
              type="number"
              min={0}
              max={72}
              step={1}
              value={plan.turnaround_hours}
              disabled={busy}
              onChange={async (e) => {
                const field = e.currentTarget;
                if (field.value === "" || !(await change({ action: "set_turnaround", hours: Number(field.value) }))) field.value = String(plan.turnaround_hours);
              }}
            />
          </label>
        </div>
      </div>
      <p class="notice"><strong>Sample plan.</strong> Publish and Regenerate only change this sample: nothing is sent, no audio is made, and Auto-publish never fires. Regenerate keeps your note and rotates the Bible Fact, but rewrites no script.</p>
      {error && <p class="error" role="alert">{error}</p>}
      <div class="pl-tabs" role="group" aria-label="Choose an episode">
        {plan.episodes.map((episode, index) => (
          <button class={index === shown ? "active" : ""} aria-pressed={index === shown} onClick={() => setShown(index)} key={episode.id}>{episode.air_label.split(",")[0]}</button>
        ))}
      </div>
      <div
        class="pl-columns"
        onTouchStart={(e) => {
          const first = e.touches[0];
          touch.current = first ? { x: first.clientX, y: first.clientY } : null;
        }}
        onTouchEnd={swipeEnd}
      >
        {plan.episodes.map((episode, index) => <Episode episode={episode} active={index === shown} busy={busy} change={change} key={episode.id} />)}
      </div>
      <FreshWeek busy={busy} notes={plan.week_notes} onSubmit={(note) => change({ action: "fresh_week", note })} />
      <h2 class="pl-recent">Episodes</h2>
    </div>
  );
}
