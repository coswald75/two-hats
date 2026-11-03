// The Content Library: every segment we have, recorded or script only, with filters and search.
// Data is a static file (public/library/library.json); recorded audio streams from the library preview.
import { useEffect, useMemo, useState } from "preact/hooks";

type Entry = { id: string; title: string; series: string; row: string; status: "Recorded" | "Script only"; duration: number | null; description: string; audio: string | null };

const ROWS = ["Our People", "Elder Household Spotlight", "Bible Fact", "Leadership", "Ordination Theology", "Devotional", "Brotherhood", "Closing Prayer", "Other/Intro"];
const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function Library() {
  const [all, setAll] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [row, setRow] = useState("all");
  const [status, setStatus] = useState("all");
  const [q, setQ] = useState("");
  useEffect(() => {
    document.title = "Content Library · Two Hats";
    fetch("/library/library.json").then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setAll(d as Entry[]), () => setFailed(true));
  }, []);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (all ?? []).filter((e) =>
      (row === "all" || e.row === row) &&
      (status === "all" || e.status === status) &&
      words.every((w) => `${e.title} ${e.series} ${e.description} ${e.row}`.toLowerCase().includes(w)));
  }, [all, row, status, q]);
  const count = (r: string) => (all ?? []).filter((e) => e.row === r).length;
  return (
    <main class="library">
      <header class="library-head">
        <a href="/" class="library-back">Two Hats</a>
        <h1>Content Library</h1>
        {all && <p class="library-total">{all.length} pieces: {all.filter((e) => e.status === "Recorded").length} recorded, {all.filter((e) => e.status === "Script only").length} script only</p>}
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
      {failed && <p>The library couldn't load. Refresh to try again.</p>}
      {all && <p class="library-count">Showing {shown.length}</p>}
      <ul class="library-list">
        {shown.map((e) => (
          <li key={e.id} class="library-item">
            <div class="library-meta"><span class="library-row">{e.row}</span><span class={e.status === "Recorded" ? "library-rec" : "library-script"}>{e.status}</span>{e.duration ? <span>{minutes(e.duration)}</span> : null}</div>
            <h2>{e.title}</h2>
            <p class="library-series">{e.series}</p>
            {e.description && <p>{e.description}</p>}
            {e.audio && <audio controls preload="none" src={e.audio} />}
          </li>
        ))}
      </ul>
    </main>
  );
}
