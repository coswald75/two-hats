// The web board's shell: its own sign-in, navigation and page furniture around the shared views.
import type { Audience, BoardData, DraftEdits, ItemView } from "@two-hats/shared/types";
import { TabView, type DraftActions, type Tab } from "@two-hats/shared/ui/views";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { parseActivityPath, parseHomePath } from "@two-hats/shared/team";
import { api, ApiError, type Session, type TeamMe } from "./api";
import { Home, TeamSignIn } from "./Home";
import { Kickoff, KICKOFF_PATH } from "./Kickoff";
import { Onboarding } from "./Onboarding";
import { isOnboardingPath, onboardingTitle } from "./onboarding/model";
import { Bots, botsTitle, isBotsPath } from "./bots/Bots";
import { WeekPage } from "./WeekPage";
import { Planner } from "./Planner";
import { PodcastPlanning } from "./PodcastPlanning";
import { CONNECTORS_PATH, Connectors } from "./Connectors";
import { SignIn } from "./SignIn";
import { Activity } from "./Activity";
import { Library, LIBRARY_PATH } from "./Library";
import { TeamBoard } from "./TeamBoard";
import { BrandLockup } from "./Brand";
import { ErrorText } from "./ErrorText";
import { stopPlayLog } from "./home/model";

const POLL_MS = 15_000;

const icon = (path: ComponentChildren) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{path}</svg>
);

const PAGES: { tab: Tab; path: string; label: string; intro: string; icon: ComponentChildren }[] = [
  { tab: "week", path: "/this-week", label: "This Week", intro: "What's gone out to the men, and who has done it.", icon: icon(<><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>) },
  { tab: "team", path: "/team", label: "Team", intro: "Each man at a glance, and who may need a call.", icon: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M3 20c.6-3.6 3-5.5 6-5.5s5.4 1.900 6 5.500M16 5a3.500 3.500 0 0 1 0 6.500M18 15c1.600.8 2.600 2.500 3 5" /></>) },
  { tab: "drafts", path: "/drafts", label: "Drafts", intro: "Nothing reaches the men until you approve it here.", icon: icon(<><path d="M5 20l1-4L16.500 5.500a2 2 0 0 1 3 3L9 19z" /><path d="M14.500 7.500l3 3" /></>) },
  { tab: "podcasts", path: "/podcasts", label: "Podcasts", intro: "Episodes for the men to hear on the way to work.", icon: icon(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>) },
];

/** This Week, Team, Drafts and Podcasts, in that order. Drafts is back in the sidebar with its count. */
const MENU_PAGES = PAGES;

/** The kickoff has its own address, and sits under the Podcasts tab. */
const pageFor = (pathname: string) => PAGES.find((p) => p.path === (pathname === KICKOFF_PATH ? "/podcasts" : pathname)) ?? PAGES[0]!;

/** Pathway left the board's sidebar (the men's own Study and the Lead tab hold the real progress); old links land on This Week. */
const RETIRED: Record<string, string> = { "/pathway": "/this-week" };

function usePage() {
  const [pathname, setPathname] = useState(() => {
    const to = RETIRED[window.location.pathname];
    if (to) window.history.replaceState(null, "", to);
    return window.location.pathname;
  });
  useEffect(() => {
    const follow = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);
  const go = useCallback((path: string) => {
    window.history.pushState(null, "", path);
    setPathname(path);
    window.scrollTo(0, 0);
  }, []);
  return [pageFor(pathname), go, pathname === KICKOFF_PATH, pathname, parseActivityPath(pathname)] as const;
}

/** "November 23 to 29", or "November 30 to December 6" across a month. week_of is the Monday. */
function weekTitle(board: Pick<BoardData, "week_of">) {
  const day = (offset: number) => new Date(Date.parse(`${board.week_of}T12:00:00Z`) + offset * 86_400_000);
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  const [start, end] = [day(0), day(6)];
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  return `${fmt(start, { month: "long", day: "numeric" })} to ${fmt(end, sameMonth ? { day: "numeric" } : { month: "long", day: "numeric" })}`;
}

function Skeleton({ label }: { label: string }) {
  return (
    <div class="loading" aria-busy="true">
      <div class="skeleton heading" aria-hidden="true" />
      <div class="skeleton line" aria-hidden="true" />
      <div class="skeleton line short" aria-hidden="true" />
      <p class="loading-text" role="status" aria-live="polite">{label}</p>
    </div>
  );
}

function Board({ session, onSignedOut, homePath }: { session: Session; onSignedOut: () => void; homePath: string | null }) {
  const [page, go, kickoff, pathname, activity] = usePage();
  const teamPage = page.tab === "team" || !!activity;
  const bots = isBotsPath(pathname);
  const connectors = pathname === CONNECTORS_PATH;
  const library = pathname.replace(/\/$/, "") === LIBRARY_PATH;
  // Onboarding, Bots, Connectors and Library bring their own page heads.
  const onboarding = isOnboardingPath(pathname) || bots || connectors || library;
  // A mistyped or old address gets a plain "not here" page, not This Week under the wrong name.
  const bare = pathname.replace(/\/+$/, "") || "/";
  const known = bare === "/" || PAGES.some((p) => p.path === bare) || kickoff || bots || connectors || library || isOnboardingPath(pathname) || !!activity;
  const [board, setBoard] = useState<BoardData | null>(null);
  // Podcast Planning needs the team pages; where they aren't set up, the sample planner stays.
  const [samplePlanner, setSamplePlanner] = useState(false);
  // Each man's home page, so the Team cards open it. Empty when the team pages aren't set up.
  const [homeLinks, setHomeLinks] = useState<Record<string, string>>({});
  // A role line per man where one is set, and faces for the demo church only (the server decides).
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string>>({});
  useEffect(() => {
    api.teamPaths()
      .then((r) => { setHomeLinks(r.paths); setRoles(r.roles ?? {}); setPhotos(r.photos ?? {}); })
      .catch(() => setHomeLinks({}));
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // The open demo changes nothing on the server, so Approve and Discard hide the card here until a reload.
  const [demoGone, setDemoGone] = useState<string[]>([]);

  // Any 401 means the session is over, whichever call found out.
  const failed = useCallback((failure: unknown) => {
    if (failure instanceof ApiError && failure.status === 401) onSignedOut();
    return failure instanceof ApiError ? failure.message : "Something went wrong. Please try again.";
  }, [onSignedOut]);

  const load = useCallback(async () => {
    try {
      setBoard(await api.board());
      setLoadError(null);
      setStale(false);
    } catch (failure) {
      const message = failed(failure);
      // With a board on screen, keep showing it and say it's out of date.
      setStale(true);
      setLoadError(message);
    }
  }, [failed]);

  useEffect(() => {
    load();
    const refresh = () => document.visibilityState === "visible" && load();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    document.title = `${!known ? "Page not found" : library ? "Content Library" : connectors ? "Connectors" : bots ? botsTitle(pathname) : onboarding ? onboardingTitle(pathname) : kickoff ? "Weekly Kickoff" : activity ? "Activity" : page.label} · Two Hats`;
    setActionError(null);
  }, [page, kickoff, onboarding, bots, connectors, library, pathname, activity, known]);

  const act = useCallback(async (item: ItemView, call: () => Promise<{ board: BoardData; message?: string; demo?: boolean }>, removes = false) => {
    setBusy(item.id);
    setActionError(null);
    try {
      const result = await call();
      setBoard(result.board);
      // The open demo answers Approve, Discard and Edit with a note instead of changing anything; say so.
      if (result.message) setActionError(result.message);
      if (result.demo && removes) setDemoGone((gone) => [...gone, item.id]);
      if (result.message) requestAnimationFrame(() => document.getElementById("action-note")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      return true;
    } catch (failure) {
      setActionError(failed(failure));
      // Often the draft changed elsewhere, such as being approved in Claude, so show where it stands.
      load();
      return false;
    } finally {
      setBusy(null);
    }
  }, [failed, load]);

  const shown: BoardData | null = board && demoGone.length ? { ...board, drafts: board.drafts.filter((d) => !demoGone.includes(d.id)) } : board;
  const actions: DraftActions | null = board && {
    busy,
    error: actionError,
    decide: (tool, item) => act(item, () => (tool === "approve_draft" ? api.approve(item.id) : api.discard(item.id)), true),
    editor: {
      board,
      save: (item: ItemView, edits: DraftEdits) => act(item, () => api.edit(item.id, edits)),
      setAudience: (item: ItemView, audience: Audience) => act(item, () => api.setAudience(item.id, audience)),
    },
  };

  const signOut = async () => {
    await api.signOut().catch(() => {});
    onSignedOut();
  };

  return (
    <div class="app">
      <aside class="sidebar">
        <BrandLockup church={board?.church.name ?? null} go={go} />
        <nav class="tabs" aria-label="Board">
          {MENU_PAGES.map((p) => (
            <a
              class={known && !onboarding && (activity ? p.tab === "team" : p === page) ? "tab-link active" : "tab-link"}
              href={p.path}
              aria-current={known && !onboarding && (activity ? p.tab === "team" : p === page) ? "page" : undefined}
              key={p.tab}
              onClick={(event) => {
                event.preventDefault();
                go(p.path);
              }}
            >
              {p.icon}
              <span>{p.label}</span>
              {p.tab === "drafts" && shown && shown.drafts.length > 0 && <span class="count" aria-label={`${shown.drafts.length} waiting`}>{shown.drafts.length}</span>}
            </a>
          ))}
          <a
            class={bots ? "tab-link active" : "tab-link"}
            href="/bots"
            aria-current={bots ? "page" : undefined}
            onClick={(event) => {
              event.preventDefault();
              go("/bots");
            }}
          >
            {icon(<><rect x="5" y="8" width="14" height="11" rx="2" /><path d="M12 4v4M9 13h.01M15 13h.01M9.500 16.500h5" /><circle cx="12" cy="3.500" r="1" /></>)}
            <span>Bots</span>
          </a>
          <p class="tab-label">Library</p>
          <a
            class={library ? "tab-link active" : "tab-link"}
            href={LIBRARY_PATH}
            aria-current={library ? "page" : undefined}
            onClick={(event) => {
              event.preventDefault();
              go(LIBRARY_PATH);
            }}
          >
            {icon(<><path d="M5 5h6v14H5zM13 5h6v14h-6z" /><path d="M8 8h2M16 8h2M8 12h2" /></>)}
            <span>Library</span>
          </a>
          <a
            class={connectors ? "tab-link active" : "tab-link"}
            href={CONNECTORS_PATH}
            aria-current={connectors ? "page" : undefined}
            onClick={(event) => {
              event.preventDefault();
              go(CONNECTORS_PATH);
            }}
          >
            {icon(<><path d="M9 7V3M15 7V3" /><rect x="6" y="7" width="12" height="6" rx="2" /><path d="M12 13v3a4 4 0 0 1-4 4H6" /></>)}
            <span>Connectors</span>
          </a>
          <a
            class={onboarding && !bots && !connectors && !library ? "tab-link active" : "tab-link"}
            href="/onboarding"
            aria-current={onboarding && !bots && !connectors && !library ? "page" : undefined}
            onClick={(event) => {
              event.preventDefault();
              go("/onboarding");
            }}
          >
            {icon(<><rect x="6" y="3" width="12" height="4" rx="1" /><path d="M8 3.5h8v2H8z" /><rect x="5" y="6" width="14" height="15" rx="2" /><path d="M8 11h8M8 15h5" /></>)}
            <span>Onboarding</span>
          </a>
        </nav>
        <div class="account">
          <p class="account-email" title={session.email ?? ""}>{session.email}</p>
          {homePath && <a class="text-link" href={homePath}>My home page</a>}
          <button class="text-link" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main class={!onboarding && !activity && page.tab === "podcasts" ? "page wide" : isOnboardingPath(pathname) ? "page" : "page week"}>
        {!known ? <NotFound go={go} /> : (
        <>
        {bots && <Bots pathname={pathname} go={go} board={board} demo={!!session.demo} />}
        {connectors && <Connectors />}
        {library && <Library inShell />}
        {onboarding && !bots && !connectors && !library && <Onboarding pathname={pathname} go={go} demo={!!session.demo} />}
        {/* The planner brings its own heading once the board is there. */}
        {!onboarding && !activity && (page.tab !== "podcasts" || !board) && (
          <header class="page-head">
            <p class="eyebrow">{board ? (page.tab === "week" ? `Week of ${weekTitle(board)}` : board.church.name) : " "}</p>
            <h1>{page.label}</h1>
            <hr class="rule" />
            <p class="intro">{page.intro}</p>
          </header>
        )}
        {!onboarding && stale && board && <p class="hint" role="status">Couldn't refresh just now. Showing the last update.</p>}
        {!onboarding && actionError && <div id="action-note"><ErrorText text={actionError} /></div>}
        {!onboarding && loadError && !board && (
          <div>
            <ErrorText text={loadError} />
            <button class="quiet" onClick={() => { setLoadError(null); load(); }}>Try again</button>
          </div>
        )}
        {!onboarding && !board && !loadError && <Skeleton label={page.tab === "drafts" ? "Loading drafts…" : page.tab === "team" ? "Loading the team…" : "Loading the board…"} />}
        {!onboarding && board && actions && (
          <>
            {!activity && page.tab === "week" && !kickoff && <WeekPage board={board} go={go} photos={photos} />}
            {kickoff && <Kickoff onFailure={failed} go={go} />}
            {page.tab === "podcasts" && !kickoff && (samplePlanner ? <Planner onFailure={failed} go={go} /> : <PodcastPlanning onUnavailable={() => setSamplePlanner(true)} />)}
            {/* The episode list sits under the planner only when there is no plan (the sample planner). */}
            {activity && <Activity path={pathname} go={go} />}
            {!activity && !kickoff && page.tab === "team" && <TeamBoard board={board} homeLinks={homeLinks} roles={roles} photos={photos} go={go} />}
            {!activity && !kickoff && page.tab !== "week" && page.tab !== "team" && (page.tab !== "podcasts" || samplePlanner) && <TabView tab={page.tab} board={shown!} actions={actions} homeLinks={homeLinks} activityLinks={Object.fromEntries(Object.entries(homeLinks).map(([id, path]) => [id, `${path}/activity`]))} onGo={go} />}
          </>
        )}
        </>
        )}
      </main>
    </div>
  );
}

/** Any address the board doesn't have. */
function NotFound({ go }: { go: (path: string) => void }) {
  return (
    <section class="page-head" aria-labelledby="not-found">
      <p class="eyebrow">Two Hats</p>
      <h1 id="not-found">That page isn't here</h1>
      <hr class="rule" />
      <p class="intro">The address may be mistyped or out of date. Everything is in the menu.</p>
      <p><a class="text-link" href="/this-week" onClick={(event) => { event.preventDefault(); go("/this-week"); }}>Go to This Week</a></p>
    </section>
  );
}

/** The open demo's reminder: whose seat this is, where the men's pages are, and that nothing sends. */
function DemoBar({ onMan, own = false }: { onMan: boolean; own?: boolean }) {
  // Nov 27 QA: the desk sidebar is a screen tall; under this bar its footer fell off a 1280x800 screen.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement.style;
    const set = () => root.setProperty("--demo-bar-h", `${el.offsetHeight}px`);
    set();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    watch?.observe(el);
    return () => { watch?.disconnect(); root.removeProperty("--demo-bar-h"); };
  }, []);
  return (
    <div class="demo-bar" role="note" ref={bar}>
      <span><strong>Demo:</strong> Demo Community Church is made up. You're Dan Mercer, the senior pastor, with no sign-in.</span>
      <span>{own ? "This is your own page, the one each man on the team gets on his phone." : onMan ? "You're viewing one of your men's pages as his pastor." : "Open any man's page from Team."} Saving and sending are off, so nothing reaches anyone.</span>
      {onMan ? <a href="/">Back to This Week</a> : null}
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<TeamMe | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState(window.location.pathname);
  const [teamForm, setTeamForm] = useState(false);

  const check = useCallback(() => {
    setError(null);
    Promise.all([api.session(), api.teamMe().catch(() => null)])
      .then(([s, m]) => {
        setSession(s);
        setMe(m);
      })
      .catch((failure) => setError(failure instanceof ApiError ? failure.message : "Something went wrong."));
  }, []);
  useEffect(check, [check]);

  const moveTo = (to: string) => {
    window.history.replaceState(null, "", to);
    setPath(to);
  };

  if (error) {
    return (
      <main class="signin">
        <div class="signin-panel">
          <p class="wordmark">Two Hats</p>
          <ErrorText text={error} />
          <button class="quiet" onClick={check}>Try again</button>
        </div>
      </main>
    );
  }
  if (!session || me === undefined) return <main class="signin" aria-busy="true" />;
  // The library stays open to anyone; a signed-in pastor sees it inside the board.
  if (path.replace(/\/$/, "") === LIBRARY_PATH && (!session.signed_in || me?.kind === "member")) return <Library />;
  // A team man only ever sees his own page, wherever he lands.
  if (me?.kind === "member" && me.path) {
    if (window.location.pathname !== me.path) window.history.replaceState(null, "", me.path);
    return <Home path={me.path} onSignedOut={() => { moveTo("/"); check(); }} />;
  }
  const home = parseHomePath(path);
  // "Leader? Sign in here" on a man's page: after the leader signs in, take him back to that page's Lead tab.
  const after = session.signed_in ? sessionStorage.getItem("th-after-leader") : null;
  if (after) {
    sessionStorage.removeItem("th-after-leader");
    if (parseHomePath(after.split("#")[0]!)) {
      window.location.replace(after);
      return <main class="signin" aria-busy="true" />;
    }
  }
  if (session.signed_in) {
    // The open demo saves nothing, so its players don't record listens (they'd only be refused).
    if (session.demo) stopPlayLog();
    const view = home ? <Home path={path} onSignedOut={check} /> : <Board session={session} onSignedOut={check} homePath={me?.path ?? null} />;
    return session.demo ? <><DemoBar onMan={!!home} own={!!home && !!me?.path && path.replace(/\/$/, "") === me.path} />{view}</> : view;
  }
  if (home || teamForm) {
    return (
      <TeamSignIn
        onSignedIn={(to) => { moveTo(to); check(); }}
        onLeader={session.sign_in.passcode || session.sign_in.email_code ? () => { setTeamForm(false); if (home) moveTo("/"); } : undefined}
      />
    );
  }
  return <SignIn methods={session.sign_in} onSignedIn={check} onTeam={session.sign_in.team ? () => setTeamForm(true) : undefined} />;
}
