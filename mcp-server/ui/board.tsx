import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { render } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { BoardData, CardPayload, ItemView } from "@two-hats/shared/types";
import { Avatar, cardTabs, DraftCard, TabView, type DraftActions, type Tab } from "@two-hats/shared/ui/views";

const POLL_MS = 15_000;
const INLINE_DRAFTS = 3;

declare global {
  interface Window {
    __TWO_HATS_PREVIEW__?: CardPayload;
  }
}

const preview = window.__TWO_HATS_PREVIEW__;
let app: App | undefined;

function FullBoard({ board, tab, setTab, actions, stale, onClose }: {
  board: BoardData;
  tab: Tab;
  setTab: (t: Tab) => void;
  actions: DraftActions;
  stale: boolean;
  onClose?: () => void;
}) {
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
        {cardTabs(board).map(([id, label]) => (
          <button role="tab" aria-selected={tab === id} class={tab === id ? "tab active" : "tab"} onClick={() => setTab(id)} key={id}>{label}</button>
        ))}
      </nav>
      {stale && <p class="hint">Couldn't refresh just now. Showing the last update.</p>}
      {actions.error && <p class="error" role="alert">{actions.error}</p>}
      <TabView tab={tab} board={board} actions={actions} />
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
      <div class="stack">{drafts.slice(0, INLINE_DRAFTS).map((d) => <DraftCard item={d} timezone={timezone} actions={actions} key={d.id} />)}</div>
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
        <DraftCard item={card.item} timezone={card.timezone} actions={actions} />
      </main>
    );
  }
  return null;
}

if (preview) document.documentElement.classList.add("standalone");
render(<Root />, document.getElementById("root")!);
