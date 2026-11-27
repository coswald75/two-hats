// A man's home base on his phone: Today (what matters this morning), Study (the ordination path and the
// memory palace), Brothers (cheer, pray, celebrate), Tools (ask, prep, call), and Lead for the pastor.
// Big type, one thumb, nothing to learn.
import { useCallback, useEffect, useState } from "preact/hooks";
import { ApiError } from "../api";
import { audioFor, greeting, home, weekOf, type Content, type HomeData } from "./model";
import { Today } from "./Today";
import { Study } from "./Study";
import { Brothers } from "./Brothers";
import { Tools } from "./Tools";
import { Lead } from "./Lead";
import { Reader } from "./Reader";
import { Loading } from "./Loading";
import "./home.css";

export type Tab = "today" | "study" | "brothers" | "tools" | "lead";
const TABS: Tab[] = ["today", "study", "brothers", "tools", "lead"];

const ICONS: Record<Tab, preact.JSX.Element> = {
  today: <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />,
  study: <path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v15H5.5A1.5 1.5 0 0 1 4 17.5zM20 5.5c0-.8-.7-1.5-1.5-1.5H13v15h5.5c.8 0 1.5-.7 1.5-1.5z" />,
  brothers: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.200-5.500 6.500-5.500s5.900 1.900 6.500 5.500M16 4.5a3.500 3.500 0 0 1 0 6.500M18 14.700c1.700.8 2.900 2.600 3.300 5.300" />,
  tools: <path d="M14.7 6.3a4 4 0 0 0-5.400 5.400L3.500 17.500a2.100 2.100 0 0 0 3 3l5.800-5.800a4 4 0 0 0 5.400-5.400l-2.600 2.600-2.400-.6-.6-2.400z" />,
  lead: <path d="M4 12l16-8-5 16-3-7zM12 13l8-9" />,
};
const LABELS: Record<Tab, string> = { today: "Today", study: "Study", brothers: "Brothers", tools: "Tools", lead: "Lead" };

const tabFromHash = (): Tab => {
  const hash = window.location.hash.slice(1);
  return (TABS as string[]).includes(hash) ? (hash as Tab) : "today";
};

export function HomeBase({ path, onSignedOut, signOut }: { path: string; onSignedOut: () => void; signOut: () => void }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(tabFromHash());
  const [reading, setReading] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await home.load(path);
      setData(next);
      setError(null);
      document.title = `${next.me.first_name} · Two Hats`;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) onSignedOut();
      setError(failure instanceof ApiError ? failure.message : "Something went wrong.");
    }
  }, [path, onSignedOut]);

  useEffect(() => {
    reload();
    home.content().then(setContent).catch(() => {});
  }, [reload]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (next: Tab) => {
    window.history.replaceState(null, "", next === "today" ? window.location.pathname : `#${next}`);
    setTab(next);
    window.scrollTo({ top: 0 });
  };

  if (error && !data) {
    return (
      <main class="hb hb-center">
        <p class="hb-wordmark">Two Hats</p>
        <p class="hb-error" role="alert">{error}</p>
        <button class="hb-btn" onClick={reload}>Try again</button>
      </main>
    );
  }
  if (!data) return <main class="hb hb-center" aria-busy="true"><p class="hb-wordmark">Two Hats</p><Loading label="Loading this page…" /></main>;

  const tabs = TABS.filter((t) => t !== "lead" || data.me.can_lead);
  const lesson = reading && content ? content.theology.find((l) => l.id === reading) : null;
  const week = content ? weekOf(content, data.study.current_week) : null;

  return (
    <div class="hb">
      <header class="hb-top">
        <div>
          <p class="hb-wordmark">Two Hats</p>
          <p class="hb-church">{data.church.name}</p>
        </div>
        <div class="hb-account">
          {data.me.viewer === "leader" && <a class="hb-link" href="/">Board</a>}
          {data.me.viewer === "member" && <button class="hb-link" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      {!data.me.own && (
        <p class="hb-banner" role="note">You're looking at {data.me.first_name}'s page as he sees it. Anything you do here is done as you.</p>
      )}
      <main class="hb-main">
        {tab === "today" && (
          <Today
            data={data}
            content={content}
            greeting={`${greeting()}, ${data.me.first_name}.`}
            week={week}
            onRead={setReading}
            go={go}
            reload={reload}
          />
        )}
        {tab === "study" && <Study data={data} content={content} onRead={setReading} reload={reload} />}
        {tab === "brothers" && <Brothers data={data} reload={reload} />}
        {tab === "tools" && <Tools data={data} path={path} />}
        {tab === "lead" && data.me.can_lead && <Lead content={content} />}
        {/* Only for someone who isn't a signed-in man on his own page (a man never needs it; a leader is already in). */}
        {data.me.viewer === "member" && !data.me.own && (
          <p class="hb-leader-hint">
            Leader?{" "}
            <button class="hb-link" onClick={() => { sessionStorage.setItem("th-after-leader", `${window.location.pathname}#lead`); signOut(); }}>Sign in here</button>
            {" "}to send notes and set up the men.
          </p>
        )}
      </main>
      <nav class="hb-tabs" aria-label="Sections">
        {tabs.map((t) => (
          <button key={t} class={t === tab ? "hb-tab on" : "hb-tab"} aria-current={t === tab ? "page" : undefined} onClick={() => go(t)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[t]}</svg>
            <span>{LABELS[t]}</span>
          </button>
        ))}
      </nav>
      {lesson && <Reader lesson={lesson} audio={audioFor(content, lesson.id)} onClose={() => setReading(null)} />}
    </div>
  );
}
