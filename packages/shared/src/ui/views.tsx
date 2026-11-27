// The board's screens, with no idea where they're running. The card inside Claude and the web board
// both render these: each passes its own DraftActions and brings its own colors through the --th-*
// variables in views.css.
import { useEffect, useRef, useState } from "preact/hooks";
import { centralTime, isoToLocalInput, localInputToIso } from "../dates.ts";
import { citeScripture } from "../scripture.ts";
import { PATHWAY_STAGES, type Audience, type BoardData, type DraftEdits, type ItemView, type PathwayView as PathwayRow, type PersonProgress, type TeamMemberView, type ToolAccess } from "../types.ts";

export const TYPE_LABEL: Record<ItemView["type"], string> = {
  assignment: "Assignment",
  todo: "To-do",
  devotional: "Devotional",
  podcast: "Podcast",
  announcement: "Announcement",
};

export function when(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/**
 * A due date as a calendar day ("Mon, Nov 30"), unless the pastor set a real time. A time picked in the
 * editor lands on the minute; one carried over from a timestamp (seconds left on it) is not a real time.
 */
export function dueWhen(iso: string, timezone: string) {
  const d = new Date(iso);
  if (d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0) return when(iso, timezone);
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(d);
}

function onDate(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(iso));
}

/** The label every item carries: a person approved it, or it's still a draft. */
export function ProvenanceLabel({ item, timezone }: { item: ItemView; timezone: string }) {
  if (item.status === "discarded") return <span class="label">Discarded</span>;
  if (item.status === "draft") return <span class="badge">{item.ai_generated ? "Draft · made with Claude" : "Draft"}</span>;
  if (!item.approved_at) return null;
  return <span class="label">Approved by {item.approved_by} · {when(item.approved_at, timezone)}</span>;
}

export function Avatar({ person }: { person: Pick<PersonProgress, "name" | "initials"> & Partial<PersonProgress> }) {
  const state = person.done ? "done" : person.seen ? "seen" : "";
  const status = person.done ? "done" : person.seen ? "seen" : "not yet seen";
  return (
    <span class={`avatar ${state}`} title={`${person.name}: ${status}${person.replied ? ", replied" : ""}`} aria-label={`${person.name}: ${status}`}>
      {person.initials}
      {person.done && <span class="tick" aria-hidden="true">✓</span>}
      {person.replied && <span class="reply" aria-hidden="true">💬</span>}
    </span>
  );
}

/** Editing in place, where the host allows it. Inside Claude, edits go through the chat instead. */
export interface DraftEditor {
  save: (item: ItemView, edits: DraftEdits) => Promise<boolean>;
  setAudience: (item: ItemView, audience: Audience) => void;
  board: Pick<BoardData, "teams" | "team">;
}

export interface DraftActions {
  busy: string | null;
  error: string | null;
  decide: (tool: "approve_draft" | "discard_draft", item: ItemView) => void;
  editor?: DraftEditor;
}

const audienceValue = (audience: Audience | null) => {
  if (!audience) return "";
  if ("all_members" in audience) return "all";
  if ("team_ids" in audience) return audience.team_ids.length === 1 ? `team:${audience.team_ids[0]}` : "several";
  return audience.person_ids.length === 1 ? `person:${audience.person_ids[0]}` : "several";
};

function audienceFrom(value: string): Audience {
  if (value === "all") return { all_members: true };
  const [kind, id] = value.split(":") as [string, string];
  return kind === "team" ? { team_ids: [id] } : { person_ids: [id] };
}

function AudiencePicker({ item, editor, disabled }: { item: ItemView; editor: DraftEditor; disabled: boolean }) {
  const value = audienceValue(item.audience);
  return (
    <label class="field inline">
      <span>Goes to</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const next = e.currentTarget.value;
          if (next && next !== "several") editor.setAudience(item, audienceFrom(next));
        }}
      >
        {!value && <option value="">Choose who gets this…</option>}
        {value === "several" && <option value="several">{item.audience_label}</option>}
        <option value="all">All the men</option>
        {editor.board.teams.length > 0 && (
          <optgroup label="Teams">
            {editor.board.teams.map((t) => <option value={`team:${t.id}`} key={t.id}>{t.name} ({t.member_count})</option>)}
          </optgroup>
        )}
        {editor.board.team.length > 0 && (
          <optgroup label="One man">
            {editor.board.team.map((p) => <option value={`person:${p.person_id}`} key={p.person_id}>{p.name}</option>)}
          </optgroup>
        )}
      </select>
    </label>
  );
}

function DraftForm({ item, timezone, editor, onClose }: { item: ItemView; timezone: string; editor: DraftEditor; onClose: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [scripture, setScripture] = useState(item.scripture_ref ?? "");
  const [body, setBody] = useState(item.body ?? "");
  const [due, setDue] = useState(item.due_at ? isoToLocalInput(item.due_at, timezone) : "");
  const [saving, setSaving] = useState(false);

  const submit = async (event: Event) => {
    event.preventDefault();
    setSaving(true);
    const saved = await editor.save(item, {
      title: title.trim(),
      body: body.trim() || null,
      scripture_ref: scripture.trim() || null,
      due_at: due ? localInputToIso(due, timezone) : null,
    });
    setSaving(false);
    if (saved) onClose();
  };

  return (
    <form class="editor" onSubmit={submit}>
      <label class="field"><span>Title</span><input value={title} maxLength={120} required onInput={(e) => setTitle(e.currentTarget.value)} /></label>
      <label class="field"><span>Scripture</span><input value={scripture} maxLength={200} onInput={(e) => setScripture(e.currentTarget.value)} /></label>
      <label class="field"><span>Body</span><textarea value={body} rows={6} maxLength={8000} onInput={(e) => setBody(e.currentTarget.value)} /></label>
      <label class="field"><span>Due</span><input type="datetime-local" value={due} onInput={(e) => setDue(e.currentTarget.value)} /></label>
      <div class="actions">
        <button class="primary" disabled={saving || !title.trim()}>{saving ? "Saving…" : "Save changes"}</button>
        <button type="button" class="quiet" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export function DraftCard({ item, timezone, actions, full }: { item: ItemView; timezone: string; actions: DraftActions; full?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const pending = actions.busy === item.id;
  const open = item.status === "draft";
  const { editor } = actions;

  if (editing && editor) {
    return (
      <article class="draft">
        <div class="meta"><ProvenanceLabel item={item} timezone={timezone} /><span class="label">{TYPE_LABEL[item.type]}</span></div>
        <DraftForm item={item} timezone={timezone} editor={editor} onClose={() => setEditing(false)} />
      </article>
    );
  }

  return (
    <article class="draft">
      <div class="meta">
        <ProvenanceLabel item={item} timezone={timezone} />
        <span class="label">{TYPE_LABEL[item.type]}</span>
      </div>
      <h3>{item.title}</h3>
      {item.scripture_ref && <p class="scripture">{citeScripture(item.scripture_ref)}</p>}
      {item.body && <p class={full ? "body" : "body clamp"}>{item.body}</p>}
      {item.type === "podcast" && editor && <Player src={item.media_url} title={item.title} />}
      <p class="details">
        {editor
          ? item.due_at ? `Due ${dueWhen(item.due_at, timezone)}` : "No due date"
          : <>{item.audience_label ? `Goes to: ${item.audience_label} (${item.recipient_count})` : "No audience yet: tell Claude who should get this."}{item.due_at && ` · Due ${dueWhen(item.due_at, timezone)}`}</>}
      </p>
      {item.source_note && full && <p class="details">{item.source_note}</p>}
      {open && editor && <AudiencePicker item={item} editor={editor} disabled={pending} />}
      {open && (
        <>
          <div class="actions">
            <button class="primary" disabled={pending || !item.audience_label} onClick={() => actions.decide("approve_draft", item)}>
              {pending ? "Working…" : "Approve & send"}
            </button>
            {editor && <button class="quiet" disabled={pending} onClick={() => setEditing(true)}>Edit</button>}
            {editor && confirming
              ? (
                <>
                  <button class="danger" disabled={pending} onClick={() => actions.decide("discard_draft", item)}>Yes, discard it</button>
                  <button class="quiet" disabled={pending} onClick={() => setConfirming(false)}>Keep it</button>
                </>
              )
              : <button class="quiet" disabled={pending} onClick={() => (editor ? setConfirming(true) : actions.decide("discard_draft", item))}>Discard</button>}
          </div>
          {!editor && <p class="hint">To change it, tell Claude what to change.</p>}
        </>
      )}
    </article>
  );
}

export function ThisWeekView({ board }: { board: BoardData }) {
  if (board.this_week.length === 0) {
    return <p class="empty">No items this week. Ask Claude: <em>send the men a devotional</em>.</p>;
  }
  return (
    <ul class="rows">
      {board.this_week.map((item) => {
        const done = item.progress.filter((p) => p.done).length;
        return (
          <li class="row" key={item.id}>
            <div class="row-main">
              <div class="meta"><span class="label">{TYPE_LABEL[item.type]}</span><ProvenanceLabel item={item} timezone={board.church.timezone} /></div>
              <h3>{item.title}</h3>
              <p class="details">
                {item.audience_label}
                {item.due_at && ` · Due ${dueWhen(item.due_at, board.church.timezone)}`}
              </p>
            </div>
            <div class="row-side">
              <div class="avatars">{item.progress.map((p) => <Avatar person={p} key={p.person_id} />)}</div>
              <p class="details">{done}/{item.progress.length} done</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const TOOLS_SHOWN = 3;

function ToolList({ uses }: { uses: ToolAccess[] }) {
  return <ul class="tool-list">{uses.map((use, i) => <li key={i}>Tools accessed: {use.tool}, {centralTime(use.at)}</li>)}</ul>;
}

function ToolsAccessed({ uses }: { uses: ToolAccess[] }) {
  const more = uses.slice(TOOLS_SHOWN);
  return (
    <div class="tools">
      {uses.length === 0 && <p class="details">Tools accessed: none recorded yet.</p>}
      <ToolList uses={uses.slice(0, TOOLS_SHOWN)} />
      {more.length > 0 && (
        <details class="tools-more">
          <summary>{more.length} more</summary>
          <ToolList uses={more} />
        </details>
      )}
    </div>
  );
}

function TeamCard({ person, href, activityHref, onPick }: { person: TeamMemberView; href?: string; activityHref?: string; onPick?: (person: TeamMemberView, href?: string, activityHref?: string) => void }) {
  const choosable = !!(href && activityHref && onPick);
  return (
    <li class={href || choosable ? "person linked" : "person"}>
      <Avatar person={person} />
      <div>
        {/* The name's control stretches over the whole card, so the card is one big tap target. */}
        <h3>{
          choosable
            ? <button type="button" class="person-link person-pick" onClick={() => onPick!(person, href, activityHref)} aria-label={`Open ${person.name}'s page or activity`}>{person.name}</button>
            : href
              ? <a class="person-link" href={href} aria-label={`Open ${person.name}'s page`}>{person.name}</a>
              : person.name
        }</h3>
        <p class="details">{person.teams.join(", ") || "No team"}</p>
        <p class="details">{person.open_items} open · {person.done_this_week} done this week</p>
        <ToolsAccessed uses={person.tools_accessed ?? []} />
        {person.signal && <span class="chip">{person.signal}</span>}
        {choosable && <p class="person-open" aria-hidden="true">His page or activity ›</p>}
        {!choosable && href && <p class="person-open" aria-hidden="true">Open his page ›</p>}
      </div>
    </li>
  );
}

export function TeamView({ board, homeLinks, activityLinks, onGo }: { board: BoardData; homeLinks?: Record<string, string>; activityLinks?: Record<string, string>; onGo?: (path: string) => void }) {
  const [picked, setPicked] = useState<{ person: TeamMemberView; href: string; activityHref: string } | null>(null);
  if (board.team.length === 0) return <p class="empty">No men on the team yet.</p>;
  const onPick = onGo && homeLinks && activityLinks
    ? (person: TeamMemberView, href?: string, activityHref?: string) => {
        if (href && activityHref) setPicked({ person, href, activityHref });
      }
    : undefined;
  return (
    <>
      <ul class="people">{board.team.map((p) => <TeamCard person={p} href={homeLinks?.[p.person_id]} activityHref={activityLinks?.[p.person_id]} onPick={onPick} key={p.person_id} />)}</ul>
      {picked && (
        <div class="sheet-back" role="dialog" aria-modal="true" aria-labelledby="team-pick-title" onClick={(e) => { if (e.target === e.currentTarget) setPicked(null); }}>
          <div class="sheet">
            <p class="who" id="team-pick-title">{picked.person.name}</p>
            <p class="meta">{picked.person.teams.join(", ") || "No team"}{picked.person.last_active ? ` · last active ${centralTime(picked.person.last_active)}` : ""}</p>
            <div class="choices">
              <a class="choice" href={picked.href} aria-label="His page">
                <strong>His page</strong>
                <span>The home base he sees: Today, Study, Brothers, and Tools.</span>
              </a>
              <a class="choice" href={picked.activityHref} aria-label="Activity">
                <strong>Activity</strong>
                <span>What he's been using, and what he hasn't tried yet.</span>
              </a>
            </div>
            <button class="cancel" type="button" onClick={() => setPicked(null)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}

export function DraftsView({ board, actions }: { board: BoardData; actions: DraftActions }) {
  if (board.drafts.length === 0) return <p class="empty">No drafts waiting. Ask Claude to draft something for the men.</p>;
  return <div class="stack">{board.drafts.map((d) => <DraftCard item={d} timezone={board.church.timezone} actions={actions} full key={d.id} />)}</div>;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// One episode at a time: starting a player pauses whichever was already going.
let playing: HTMLAudioElement | null = null;

export function Player({ src, title }: { src: string | null; title: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => () => {
    if (playing === audio.current) playing = null;
    audio.current?.pause();
  }, []);

  if (!src) return <p class="details player-note">The audio hasn't been made yet.</p>;
  if (failed) return <p class="details player-note">This audio couldn't be loaded.</p>;

  const toggle = () => {
    const element = audio.current!;
    if (!element.paused) return element.pause();
    if (playing && playing !== element) playing.pause();
    playing = element;
    // A refused or failed start is reported by the element's own error event, or just stays paused.
    element.play().catch(() => {});
  };

  return (
    <div class="player">
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onError={() => setFailed(true)}
      />
      <button type="button" class="play" aria-label={`${isPlaying ? "Pause" : "Play"} ${title}`} onClick={toggle}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          {isPlaying ? <path fill="currentColor" d="M4 2h3v12H4zM9 2h3v12H9z" /> : <path fill="currentColor" d="M4 2l10 6-10 6z" />}
        </svg>
      </button>
      <input
        class="scrub"
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={time}
        disabled={!duration}
        aria-label={`Position in ${title}`}
        onInput={(e) => {
          const next = Number(e.currentTarget.value);
          audio.current!.currentTime = next;
          setTime(next);
        }}
      />
      <span class="time">{clock(time)} / {duration ? clock(duration) : "–:––"}</span>
    </div>
  );
}

function PodcastCard({ item, timezone }: { item: ItemView; timezone: string }) {
  const played = item.progress.filter((p) => p.played).length;
  return (
    <article class="episode">
      {/* Episodes stay here for weeks, so these show a date where the other labels show a weekday. */}
      <div class="meta">
        {item.status === "published" && item.approved_at
          ? <span class="label">Approved by {item.approved_by} · {onDate(item.approved_at, timezone)}</span>
          : <ProvenanceLabel item={item} timezone={timezone} />}
      </div>
      <h3>{item.title}</h3>
      {item.scripture_ref && <p class="scripture">{citeScripture(item.scripture_ref)}</p>}
      {item.body && <p class="body">{item.body}</p>}
      <Player src={item.media_url} title={item.title} />
      <p class="details">
        {item.status === "published"
          ? `${item.audience_label} · played by ${played} of ${item.progress.length}`
          : "Not sent yet. Approve it under Drafts."}
      </p>
    </article>
  );
}

export function PodcastsView({ board }: { board: BoardData }) {
  if (board.podcasts.length === 0) return <p class="empty">No episodes yet.</p>;
  return <div class="episodes">{board.podcasts.map((p) => <PodcastCard item={p} timezone={board.church.timezone} key={p.id} />)}</div>;
}

function PathwayCard({ row }: { row: PathwayRow }) {
  const reached = PATHWAY_STAGES.indexOf(row.stage);
  return (
    <li class="pathway-card">
      <div class="pathway-who">
        <Avatar person={row} />
        <div>
          <h3>{row.name}</h3>
          <p class="details">{row.stage}</p>
        </div>
        <div class="score">
          <span class="score-value">{row.bible_exam_score === null ? "–" : `${row.bible_exam_score}%`}</span>
          <span class="label">Bible exam</span>
        </div>
      </div>
      <ol class="stages" aria-label={`Stage ${reached + 1} of ${PATHWAY_STAGES.length}: ${row.stage}`}>
        {PATHWAY_STAGES.map((stage, i) => <li class={i < reached ? "stage past" : i === reached ? "stage now" : "stage"} title={stage} key={stage} />)}
      </ol>
      <p class="details"><strong>Next:</strong> {row.next_assignment ?? "Nothing assigned yet."}</p>
    </li>
  );
}

export function PathwayView({ board }: { board: BoardData }) {
  return (
    <>
      <p class="notice"><strong>A placeholder, with sample data.</strong> Each man's road to ordination will live here once the Pathway is built. Nothing on this tab is saved or sent.</p>
      {board.pathway.length === 0
        ? <p class="empty">No Pathway records yet.</p>
        : <ul class="pathway">{board.pathway.map((row) => <PathwayCard row={row} key={row.person_id} />)}</ul>}
    </>
  );
}

export type Tab = "week" | "team" | "drafts" | "podcasts" | "pathway";

/** The tabs for a card with no room to spare: the last two appear only once there's data behind them. */
export function cardTabs(board: BoardData): [Tab, string][] {
  return [
    ["week", "This Week"],
    ["team", "Team"],
    ["drafts", `Drafts (${board.drafts.length})`],
    ...(board.podcasts.length ? ([["podcasts", "Podcasts"]] as [Tab, string][]) : []),
    ...(board.pathway.length ? ([["pathway", "Pathway"]] as [Tab, string][]) : []),
  ];
}

export function TabView({ tab, board, actions, homeLinks, activityLinks, onGo }: { tab: Tab; board: BoardData; actions: DraftActions; homeLinks?: Record<string, string>; activityLinks?: Record<string, string>; onGo?: (path: string) => void }) {
  if (tab === "team") return <TeamView board={board} homeLinks={homeLinks} activityLinks={activityLinks} onGo={onGo} />;
  if (tab === "drafts") return <DraftsView board={board} actions={actions} />;
  if (tab === "podcasts") return <PodcastsView board={board} />;
  if (tab === "pathway") return <PathwayView board={board} />;
  return <ThisWeekView board={board} />;
}
