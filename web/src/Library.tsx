// The Content Library: every segment we have, recorded or script only, with filters and search.
// Data is a static file (public/library/library.json); recorded audio streams from the library preview.
// Inside the board it sits in the shell with the sidebar; signed out it stands on its own.
// One audio element for the whole page: a play control per visible row, never a player per piece.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

type Entry = { id: string; title: string; series: string; row: string; status: "Recorded" | "Script only"; duration: number | null; description: string; audio: string | null };

export const LIBRARY_PATH = "/library";
const ROWS = ["Our People", "Elder Household Spotlight", "Bible Fact", "Leadership", "Ordination Theology", "Devotional", "Brotherhood", "Closing Prayer", "Other/Intro"];
const PAGE = 5;
const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>;

export function Library({ inShell = false }: { inShell?: boolean }) {
  const [all, setAll] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [row, setRow] = useState("all");
  const [status, setStatus] = useState("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const load = () => {
    setFailed(false);
    fetch("/library/library.json").then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setAll(d as Entry[]), () => setFailed(true));
  };
  useEffect(() => {
    document.title = "Content Library · Two Hats";
    load();
    return () => audio.current?.pause();
  }, []);
  useEffect(() => setLimit(PAGE), [row, status, q]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (all ?? []).filter((e) =>
      (row === "all" || e.row === row) &&
      (status === "all" || e.status === status) &&
      words.every((w) => `${e.title} ${e.series} ${e.description} ${e.row}`.toLowerCase().includes(w)));
  }, [all, row, status, q]);
  const count = (r: string) => (all ?? []).filter((e) => e.row === r).length;
  const toggle = (e: Entry) => {
    const el = audio.current;
    if (!el || !e.audio) return;
    if (playing === e.id) {
      el.pause();
      setPlaying(null);
      return;
    }
    el.src = e.audio;
    el.play().then(() => setPlaying(e.id), () => setPlaying(null));
  };
  const recorded = all?.filter((e) => e.status === "Recorded").length ?? 0;
  const body = (
    <>
      <header class={inShell ? "page-head" : "library-head"}>
        {inShell ? <p class="eyebrow">Library</p> : <a href="/" class="library-back">Two Hats</a>}
        <h1>Content Library</h1>
        {inShell && <hr class="rule" />}
        {all && (
          <p class={inShell ? "intro" : "library-total"}>
            {inShell
              ? `Pieces the men can hear: ${all.length} in all, ${recorded} recorded and ${all.length - recorded} script only.`
              : `${all.length} pieces: ${recorded} recorded, ${all.length - recorded} script only`}
          </p>
        )}
      </header>
      <div class="library-filters">
        <label>Row <select value={row} onChange={(e) => setRow(e.currentTarget.value)}>
          <option value="all">All rows</option>
          {ROWS.map((r) => <option value={r}>{r} ({count(r)})</option>)}
        </select></label>
        <label>Status <select value={status} onChange={(e) => setStatus(e.currentTarget.value)}>
          <option value="all">All</option><option>Recorded</option><option>Script only</option>
        </select></label>
        <label class="library-search">Search <input type="search" value={q} placeholder="Title, series, topic" onInput={(e) => setQ(e.currentTarget.value)} /></label>
      </div>
      {failed && (
        <div>
          <p class="error" role="alert">The library couldn't load.</p>
          <button class="quiet" type="button" onClick={load}>Try again</button>
        </div>
      )}
      {!all && !failed && <div class="loading" aria-busy="true" aria-label="Loading the library"><div class="skeleton line" /><div class="skeleton line short" /></div>}
      {all && <p class="library-count">Showing {Math.min(limit, shown.length)} of {shown.length}</p>}
      {all && shown.length === 0 && <p class="empty">Nothing matches that. Try another row or word.</p>}
      <ul class="library-list">
        {shown.slice(0, limit).map((e) => (
          <li key={e.id} class="library-item lib-piece">
            {e.audio
              ? (
                <button type="button" class={playing === e.id ? "lib-play on" : "lib-play"} aria-label={`${playing === e.id ? "Pause" : "Play"} ${e.title}`} aria-pressed={playing === e.id} onClick={() => toggle(e)}>
                  {playing === e.id ? <PauseIcon /> : <PlayIcon />}
                </button>
              )
              : <span class="lib-play idle" aria-hidden="true"><PlayIcon /></span>}
            <div class="lib-main">
              <h2>{e.title}</h2>
              <p class="library-meta"><span class="library-row">{e.row}</span>{e.series && <span>{e.series}</span>}<span class={e.status === "Recorded" ? "library-rec" : "library-script"}>{e.status}</span></p>
              {e.description && <p class="lib-desc">{e.description}</p>}
            </div>
            <p class="lib-len">{e.duration ? minutes(e.duration) : ""}</p>
          </li>
        ))}
      </ul>
      {all && shown.length > limit && <p><button class="quiet lib-more" type="button" onClick={() => setLimit(limit + 20)}>Show more</button></p>}
      <audio ref={audio} preload="none" onEnded={() => setPlaying(null)} hidden />
    </>
  );
  return inShell ? <div class="library in-shell">{body}</div> : <main class="library">{body}</main>;
}
