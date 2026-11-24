// The week's podcast episodes as a grid: row labels down the side, one column per episode, and one
// column at a time on a phone. Everything here acts on the sample plan: nothing is sent and no audio
// is made.
import type { HouseholdEdit, HouseholdView } from "@two-hats/shared/elder-prayer";
import type { PlannerAction, PlannerEpisodeView, PlannerSegment, PlannerView } from "@two-hats/shared/planner";
import type { LibraryRow, LibrarySummary } from "@two-hats/shared/segment-library";
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";
import { KICKOFF_PATH } from "./Kickoff";
import "./planner-empty.css";

const SWIPE_PX = 50;
const LIBRARY_ROWS: LibraryRow[] = ["leadership", "devotional", "brotherhood"];

const ROW_LABELS = ["Our People", "Prayer", "Elder Household Prayer", "Bible Fact", "Leadership", "Theology", "Devotional", "Brotherhood", "Closing Prayer"];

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

/** A Leadership, Devotional or Brotherhood row's own editor: pick from the library, or change the words. */
function RowEditor({ segment, kind, library, disabled, onSwap, onSave, onClose }: { segment: PlannerSegment; kind: LibraryRow; library: LibrarySummary[]; disabled: boolean; onSwap: (libraryId: string | null) => Promise<boolean>; onSave: (title: string, script: string) => Promise<boolean>; onClose: () => void }) {
  const [title, setTitle] = useState(segment.title);
  const [script, setScript] = useState(segment.script);
  const submit = async (event: Event) => {
    event.preventDefault();
    if (await onSave(title.trim(), script.trim())) onClose();
  };
  return (
    <form class="pl-row-edit" onSubmit={submit}>
      <label class="field">
        <span>Use a segment</span>
        <select value={segment.library_id ?? ""} disabled={disabled} onChange={async (e) => { if (await onSwap(e.currentTarget.value || null)) onClose(); }}>
          <option value="">Scope-and-sequence default</option>
          {library.filter((item) => item.row === kind).map((item) => <option value={item.id} key={item.id}>{item.title} ({item.minutes} min)</option>)}
        </select>
      </label>
      <label class="field">
        <span>Title</span>
        <input maxLength={200} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <label class="field">
        <span>Script</span>
        <textarea rows={6} maxLength={8000} value={script} onInput={(e) => setScript(e.currentTarget.value)} />
      </label>
      <div class="actions">
        <button class="primary" disabled={disabled || !title.trim() || !script.trim()}>Save</button>
        <button type="button" class="quiet" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

const AS_OF_TEXT = { current: "as of", stale: "out of date, so a general prayer is used · was as of", empty: "empty, so a general prayer is used" };

/** The Elder Household Prayer's own editor. Only what's changed gets today's "as of" date. */
function HouseholdEditor({ household, disabled, onSave, onClose }: { household: HouseholdView; disabled: boolean; onSave: (edit: HouseholdEdit) => Promise<boolean>; onClose: () => void }) {
  const [wife, setWife] = useState(household.wife);
  const [children, setChildren] = useState(household.children);
  const [details, setDetails] = useState(Object.fromEntries(household.fields.map((f) => [f.area, f.detail])));
  const childrenValid = children.every((c) => c.name.trim() && /^\d{4}-\d{2}-\d{2}$/.test(c.born));
  const submit = async (event: Event) => {
    event.preventDefault();
    const trimmed = children.map((c) => ({ name: c.name.trim(), born: c.born }));
    const changed = household.fields.filter((f) => (details[f.area] ?? "").trim() !== f.detail);
    const edit: HouseholdEdit = {
      ...(wife.trim() !== household.wife ? { wife: wife.trim() } : {}),
      ...(JSON.stringify(trimmed) !== JSON.stringify(household.children) ? { children: trimmed } : {}),
      ...(changed.length ? { details: changed.map((f) => ({ area: f.area, detail: (details[f.area] ?? "").trim() })) } : {}),
    };
    if (Object.keys(edit).length === 0 || (await onSave(edit))) onClose();
  };
  return (
    <form class="pl-row-edit" onSubmit={submit}>
      <p class="details">{household.person}'s household. These words are read to all the men, so add only what he has agreed to share.</p>
      <label class="field">
        <span>Wife's name</span>
        <input maxLength={100} value={wife} onInput={(e) => setWife(e.currentTarget.value)} />
      </label>
      {children.map((child, index) => (
        <div class="pl-child" key={index}>
          <label class="field">
            <span>Child {index + 1}'s name</span>
            <input maxLength={100} value={child.name} onInput={(e) => setChildren(children.map((c, i) => (i === index ? { ...c, name: e.currentTarget.value } : c)))} />
          </label>
          <label class="field">
            <span>Child {index + 1}'s birth date</span>
            <input type="date" value={child.born} onInput={(e) => setChildren(children.map((c, i) => (i === index ? { ...c, born: e.currentTarget.value } : c)))} />
          </label>
          <button type="button" class="quiet" onClick={() => setChildren(children.filter((_, i) => i !== index))}>Remove child {index + 1}</button>
        </div>
      ))}
      <button type="button" class="quiet" onClick={() => setChildren([...children, { name: "", born: "" }])}>Add a child</button>
      {household.fields.map((field) => (
        <label class="field" key={field.area}>
          <span>{field.label}</span>
          <textarea rows={2} maxLength={500} value={details[field.area] ?? ""} onInput={(e) => setDetails({ ...details, [field.area]: e.currentTarget.value })} />
          <small class="pl-as-of">{AS_OF_TEXT[field.state]}{field.as_of ? ` ${field.as_of}` : ""}</small>
        </label>
      ))}
      <div class="actions">
        <button class="primary" disabled={disabled || !childrenValid}>Save</button>
        <button type="button" class="quiet" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function Segment({ segment, episode, library, busy, change }: { segment: PlannerSegment; episode: PlannerEpisodeView; library: LibrarySummary[]; busy: boolean; change: (action: PlannerAction) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const kind = LIBRARY_ROWS.find((row) => row === segment.kind);
  return (
    <section class="pl-cell" data-kind={segment.kind}>
      <p class="pl-row-label">{segment.label}</p>
      {segment.topic && <p class="pl-topic">{segment.topic}</p>}
      {segment.matched_issues && <p class="pl-matched">Matched from your priorities · {segment.matched_issues.join(", ")}</p>}
      <h4>
        {segment.title}
        {segment.chips.map((c) => <span class="chip" key={c}>{c}</span>)}
      </h4>
      {(kind || segment.household) && episode.status !== "published" && !editing && <button class="pl-edit-open" onClick={() => setEditing(true)}>✎ Edit {segment.label}</button>}
      {kind && editing && (
        <RowEditor
          segment={segment}
          kind={kind}
          library={library}
          disabled={busy}
          onSwap={(library_id) => change({ action: "set_segment", episode_id: episode.id, kind, library_id })}
          onSave={(title, script) => change({ action: "edit_segment", episode_id: episode.id, kind, title, script })}
          onClose={() => setEditing(false)}
        />
      )}
      {segment.household && editing && (
        <HouseholdEditor
          household={segment.household}
          disabled={busy}
          onSave={(edit) => change({ action: "edit_household", episode_id: episode.id, ...edit })}
          onClose={() => setEditing(false)}
        />
      )}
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

function Episode({ episode, library, active, busy, change }: { episode: PlannerEpisodeView; library: LibrarySummary[]; active: boolean; busy: boolean; change: (action: PlannerAction) => Promise<boolean> }) {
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
      {episode.segments.map((segment) => <Segment segment={segment} episode={episode} library={library} busy={busy} change={change} key={segment.kind} />)}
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

/** Where the week's kickoff stands, and the way into it. */
function KickoffBanner({ plan, go }: { plan: PlannerView; go: (path: string) => void }) {
  const matched = plan.episodes.flatMap((e) => e.segments).filter((s) => s.matched_issues).length;
  let text = "Tell Two Hats what matters this week, and matching segments go into the rows below.";
  if (plan.kickoff?.status === "skipped") text = "Kickoff skipped: this week uses the scope-and-sequence defaults.";
  else if (plan.kickoff && matched === 0) text = "Kickoff saved. Nothing in the library matched, so this week uses the scope-and-sequence defaults.";
  else if (plan.kickoff) text = `Kickoff saved: ${matched} ${matched === 1 ? "segment" : "segments"} matched from your priorities (${plan.kickoff_labels.join(", ")}).`;
  return (
    <div class="pl-kickoff">
      <p>{text}</p>
      <a
        href={KICKOFF_PATH}
        onClick={(event) => {
          event.preventDefault();
          go(KICKOFF_PATH);
        }}
      >
        {plan.kickoff ? "Change the weekly kickoff" : "Start the weekly kickoff"}
      </a>
    </div>
  );
}


/** The same grid as the sample week, with no people, scripts or actions, for a church that has no plan yet. */
function EmptyPlanner() {
  const [shown, setShown] = useState(0);
  return (
    <>
      <p class="pl-sub">No episodes yet. The weekly planner isn't set up for this church yet.</p>
      <div class="pl-tabs" role="group" aria-label="Choose an episode">
        {[1, 2, 3, 4].map((number, index) => (
          <button class={index === shown ? "active" : ""} aria-pressed={index === shown} onClick={() => setShown(index)} key={number}>Ep {number}</button>
        ))}
      </div>
      <div class="pl-table pl-empty-table" role="group" aria-label="Empty episode plan">
        <div class="pl-labels" aria-hidden="true">
          <div />
          {ROW_LABELS.map((label) => <div key={label}>{label}{label === "Devotional" && <small>tied to Theology</small>}</div>)}
          <div />
        </div>
        {[1, 2, 3, 4].map((number, index) => (
          <article class={index === shown ? "pl-episode active" : "pl-episode"} aria-label={`Episode ${number}, empty`} key={number}>
            <header class="pl-cell pl-head">
              <h3>Ep {number}</h3>
              <p class="pl-banner">No episode yet</p>
            </header>
            {ROW_LABELS.map((label) => (
              <div class="pl-cell pl-empty-cell" key={label}><span class="pl-empty-slot">Empty</span></div>
            ))}
            <div class="pl-cell pl-empty-cell" />
          </article>
        ))}
      </div>
    </>
  );
}

export function Planner({ onFailure, go }: { onFailure: (failure: unknown) => string; go: (path: string) => void }) {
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
        {!error && loaded && <EmptyPlanner />}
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
      <KickoffBanner plan={plan} go={go} />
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
        {plan.episodes.map((episode, index) => <Episode episode={episode} library={plan.library} active={index === shown} busy={busy} change={change} key={episode.id} />)}
      </div>
      <FreshWeek busy={busy} notes={plan.week_notes} onSubmit={(note) => change({ action: "fresh_week", note })} />
      <p class="details pl-sample"><strong>Sample plan.</strong> Publish, Regenerate and Add to this week only change this sample: nothing is sent and no audio is made. Turning Auto on approves an episode, and the sample marks it published at its deadline. Regenerate keeps your note, rotates the Bible Fact and turns Auto off until you approve again, but rewrites no script.</p>
      <h2 class="pl-recent">Episodes</h2>
    </div>
  );
}
