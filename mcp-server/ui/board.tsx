import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { render } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { BoardData, CardPayload, ItemView, PersonProgress, TeamMemberView } from "../src/store/types";

const POLL_MS = 15_000;
const INLINE_DRAFTS = 3;
const TYPE_LABEL: Record<ItemView["type"], string> = {
  assignment: "Assignment",
  todo: "To-do",
  devotional: "Devotional",
  podcast: "Podcast",
  announcement: "Announcement",
};

declare global {
  interface Window {
    __TWO_HATS_PREVIEW__?: CardPayload;
  }
}

const preview = window.__TWO_HATS_PREVIEW__;
let app: App | undefined;

function when(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function daysAgo(iso: string | null) {
  if (!iso) return "No activity yet";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days === 0 ? "Active today" : days === 1 ? "Active yesterday" : `Active ${days} days ago`;
}

/** The label every item carries: a person approved it, or it's still a draft. */
function ProvenanceLabel({ item, timezone }: { item: ItemView; timezone: string }) {
  if (item.status === "discarded") return <span class="label">Discarded</span>;
  if (item.status === "draft") return <span class="badge">{item.ai_generated ? "Draft · made with Claude" : "Draft"}</span>;
  if (!item.approved_at) return null;
  return <span class="label">Approved by {item.approved_by} · {when(item.approved_at, timezone)}</span>;
}

function Avatar({ person }: { person: Pick<PersonProgress, "name" | "initials"> & Partial<PersonProgress> }) {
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

interface DraftActions {
  busy: string | null;
  error: string | null;
  decide: (tool: "approve_draft" | "discard_draft", item: ItemView) => void;
}

function DraftRow({ item, timezone, actions, full }: { item: ItemView; timezone: string; actions: DraftActions; full?: boolean }) {
  const pending = actions.busy === item.id;
  const open = item.status === "draft";
  return (
    <article class="draft">
      <div class="meta">
        <ProvenanceLabel item={item} timezone={timezone} />
        <span class="label">{TYPE_LABEL[item.type]}</span>
      </div>
      <h3>{item.title}</h3>
      {item.scripture_ref && <p class="scripture">{item.scripture_ref}</p>}
      {item.body && <p class={full ? "body" : "body clamp"}>{item.body}</p>}
      <p class="details">
        {item.audience_label ? `Goes to: ${item.audience_label} (${item.recipient_count})` : "No audience yet: tell Claude who should get this."}
        {item.due_at && ` · Due ${when(item.due_at, timezone)}`}
      </p>
      {item.source_note && full && <p class="details">{item.source_note}</p>}
      {open && (
        <>
          <div class="actions">
            <button class="primary" disabled={pending || !item.audience_label} onClick={() => actions.decide("approve_draft", item)}>
              {pending ? "Working…" : "Approve & send"}
            </button>
            <button class="quiet" disabled={pending} onClick={() => actions.decide("discard_draft", item)}>
              Discard
            </button>
          </div>
          <p class="hint">To change it, tell Claude what to change.</p>
        </>
      )}
    </article>
  );
}

function ThisWeekTab({ board }: { board: BoardData }) {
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
                {item.due_at && ` · Due ${when(item.due_at, board.church.timezone)}`}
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

function TeamCard({ person }: { person: TeamMemberView }) {
  return (
    <li class="person">
      <Avatar person={person} />
      <div>
        <h3>{person.name}</h3>
        <p class="details">{person.teams.join(", ") || "No team"}</p>
        <p class="details">{daysAgo(person.last_active)} · {person.open_items} open · {person.done_this_week} done this week</p>
        {person.signal && <span class="chip">{person.signal}</span>}
      </div>
    </li>
  );
}

function TeamTab({ board }: { board: BoardData }) {
  if (board.team.length === 0) return <p class="empty">No men on the team yet.</p>;
  return <ul class="people">{board.team.map((p) => <TeamCard person={p} key={p.person_id} />)}</ul>;
}

function DraftsTab({ board, actions }: { board: BoardData; actions: DraftActions }) {
  if (board.drafts.length === 0) return <p class="empty">No drafts waiting. Ask Claude to draft something for the men.</p>;
  return <div class="stack">{board.drafts.map((d) => <DraftRow item={d} timezone={board.church.timezone} actions={actions} full key={d.id} />)}</div>;
}

type Tab = "week" | "team" | "drafts";

function FullBoard({ board, tab, setTab, actions, stale, onClose }: {
  board: BoardData;
  tab: Tab;
  setTab: (t: Tab) => void;
  actions: DraftActions;
  stale: boolean;
  onClose?: () => void;
}) {
  const tabs: [Tab, string][] = [["week", "This Week"], ["team", "Team"], ["drafts", `Drafts (${board.drafts.length})`]];
  return (
    <main class="card full">
      <header>
        <div>
          <p class="eyebrow">Two Hats · {board.church.name}</p>
          <h1>Week of {new Date(`${board.week_of}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}</h1>
        </div>
        {onClose && <button class="quiet" onClick={onClose}>Close</button>}
      </header>
      <nav role="tablist">
        {tabs.map(([id, label]) => (
          <button role="tab" aria-selected={tab === id} class={tab === id ? "tab active" : "tab"} onClick={() => setTab(id)} key={id}>{label}</button>
        ))}
      </nav>
      {stale && <p class="hint">Couldn't refresh just now. Showing the last update.</p>}
      {actions.error && <p class="error" role="alert">{actions.error}</p>}
      {tab === "week" && <ThisWeekTab board={board} />}
      {tab === "team" && <TeamTab board={board} />}
      {tab === "drafts" && <DraftsTab board={board} actions={actions} />}
    </main>
  );
}

function Summary({ board, onOpen }: { board: BoardData; onOpen: (tab: Tab) => void }) {
  const { items, done, assigned, drafts } = board.stats;
  const summaryLine = `${items} ${items === 1 ? "item" : "items"} · ${done}/${assigned} done · ${drafts} ${drafts === 1 ? "draft" : "drafts"} waiting`;
  return (
    <main class="card">
      <p class="eyebrow">Two Hats · {board.church.name}</p>
      <h1>This Week</h1>
      <hr />
      <p class="summary">{summaryLine}</p>
      <div class="avatars">
        {board.team.map((p) => <Avatar person={{ ...p, done: p.open_items === 0 && p.done_this_week > 0 }} key={p.person_id} />)}
      </div>
      <div class="actions">
        <button class="primary" onClick={() => onOpen("week")}>Open board</button>
        <button class="quiet" onClick={() => onOpen("drafts")}>Review drafts</button>
      </div>
    </main>
  );
}

function DraftsCard({ drafts, total, timezone, actions, onSeeAll }: {
  drafts: ItemView[];
  total: number;
  timezone: string;
  actions: DraftActions;
  onSeeAll: () => void;
}) {
  if (total === 0) {
    return <main class="card"><p class="eyebrow">Two Hats</p><p class="empty">No drafts waiting. Ask Claude to draft something for the men.</p></main>;
  }
  return (
    <main class="card">
      <p class="eyebrow">Two Hats · {total} {total === 1 ? "draft" : "drafts"} waiting</p>
      {actions.error && <p class="error" role="alert">{actions.error}</p>}
      <div class="stack">{drafts.slice(0, INLINE_DRAFTS).map((d) => <DraftRow item={d} timezone={timezone} actions={actions} key={d.id} />)}</div>
      {total > INLINE_DRAFTS && <div class="actions"><button class="quiet" onClick={onSeeAll}>See all</button></div>}
    </main>
  );
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  const unauthorized = /leaders|unauthorized|401/i.test(message);
  return (
    <main class="card">
      <p class="eyebrow">Two Hats</p>
      <p class="error" role="alert">{message}</p>
      {unauthorized
        ? <p class="hint">Try reconnecting Two Hats under Claude → Settings → Connectors.</p>
        : <div class="actions"><button class="quiet" onClick={onRetry}>Retry</button></div>}
    </main>
  );
}

function Skeleton() {
  return (
    <main class="card" aria-busy="true">
      <p class="eyebrow">Two Hats</p>
      <div class="skeleton heading" />
      <div class="skeleton line" />
      <div class="skeleton line short" />
    </main>
  );
}

function resultError(result: { isError?: boolean; content?: unknown[] }) {
  if (!result.isError) return null;
  const first = result.content?.[0] as { text?: string } | undefined;
  return first?.text ?? "Something went wrong.";
}

function Root() {
  const [card, setCard] = useState<CardPayload | null>(preview ?? null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [tab, setTab] = useState<Tab>("week");

  const isFull = card?.view === "full";

  // A tool result pushed by the host: the first render, and any later result for this card.
  const showResult = useCallback((result: { isError?: boolean; content?: unknown[]; structuredContent?: unknown }) => {
    const failure = resultError(result);
    if (failure) return setError(failure);
    setError(null);
    setCard(result.structuredContent as CardPayload);
  }, []);

  const fetchBoard = useCallback(async (view: "summary" | "full") => {
    if (!app) return;
    const result = await app.callServerTool({ name: "show_board", arguments: { view } });
    showResult(result);
  }, [showResult]);

  useEffect(() => {
    if (preview) return;
    const applyContext = (ctx: McpUiHostContext) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
      if (ctx.safeAreaInsets) {
        const { top, right, bottom, left } = ctx.safeAreaInsets;
        document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`;
      }
    };
    const connection = new App({ name: "Two Hats Board", version: "0.2.0" });
    // Set handlers before connect() so the first notifications aren't missed.
    connection.ontoolresult = showResult;
    connection.onhostcontextchanged = (ctx) => {
      applyContext(ctx);
      // The host can leave fullscreen on its own; follow it back to the summary, which stops the polling.
      if (ctx.displayMode === "inline") setCard((current) => (current?.view === "full" ? { ...current, view: "summary" } : current));
    };
    connection.connect().then(() => {
      app = connection;
      const ctx = connection.getHostContext();
      if (ctx) applyContext(ctx);
    }).catch(() => setError("Couldn't connect to Claude."));
  }, [showResult]);

  // Stale handling for the full board: poll, and refetch when it comes back into view.
  useEffect(() => {
    if (!isFull || preview) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      fetchBoard("full").then(() => setStale(false)).catch(() => setStale(true));
    };
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isFull, fetchBoard]);

  // Fullscreen where the host offers it; otherwise the full board simply renders inline.
  const openBoard = useCallback(async (nextTab: Tab) => {
    setTab(nextTab);
    if (preview) return;
    try {
      await fetchBoard("full");
      if (app?.getHostContext()?.availableDisplayModes?.includes("fullscreen")) await app.requestDisplayMode({ mode: "fullscreen" });
    } catch {
      setError("Couldn't open the board. Please try again.");
    }
  }, [fetchBoard]);

  const closeBoard = useCallback(async () => {
    try {
      await app?.requestDisplayMode({ mode: "inline" });
      await fetchBoard("summary");
    } catch {
      setStale(true);
    }
  }, [fetchBoard]);

  const decide = useCallback<DraftActions["decide"]>(async (tool, item) => {
    if (!app) return setActionError("The preview doesn't send anything.");
    setBusy(item.id);
    setActionError(null);
    try {
      const result = await app.callServerTool({ name: tool, arguments: { item_id: item.id } });
      const failure = resultError(result);
      if (failure) return setActionError(failure);
      const updated = (result.structuredContent as { item: ItemView }).item;
      setCard((current) => {
        if (current?.view === "draft") return { ...current, item: updated };
        if (current?.view === "drafts") {
          return { ...current, drafts: current.drafts.filter((d) => d.id !== updated.id), total: current.total - 1 };
        }
        return current;
      });
      if (card?.view === "full" || card?.view === "summary") await fetchBoard(card.view);
    } catch {
      setActionError("That didn't go through. Please try again.");
    } finally {
      setBusy(null);
    }
  }, [card, fetchBoard]);

  const actions: DraftActions = { busy, error: actionError, decide };

  if (error) return <ErrorCard message={error} onRetry={() => { setError(null); fetchBoard(isFull ? "full" : "summary").catch(() => setError("Still can't reach the board.")); }} />;
  if (!card) return <Skeleton />;
  if (card.view === "summary") return <Summary board={card} onOpen={openBoard} />;
  if (card.view === "full") {
    return <FullBoard board={card} tab={tab} setTab={setTab} actions={actions} stale={stale} onClose={preview ? undefined : closeBoard} />;
  }
  if (card.view === "drafts") {
    return <DraftsCard drafts={card.drafts} total={card.total} timezone={card.timezone} actions={actions} onSeeAll={() => openBoard("drafts")} />;
  }
  if (card.view === "draft") {
    return (
      <main class="card">
        <p class="eyebrow">Two Hats</p>
        {actions.error && <p class="error" role="alert">{actions.error}</p>}
        <DraftRow item={card.item} timezone={card.timezone} actions={actions} />
      </main>
    );
  }
  return null;
}

if (preview) document.documentElement.classList.add("standalone");
render(<Root />, document.getElementById("root")!);
