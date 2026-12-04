// One page for a custom episode: the pastor's own words, a Build your own script segment, premade
// library pieces, public sermon audio, and teaching texts. Who it's for, and which weeks, are on the
// episode and on each piece. Voicing reuses Build your own and stays a private draft.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ApiError,
  browseApi,
  byoApi,
  testFeedApi,
  type BrowseCatalog,
  type BrowseSermon,
  type BrowseText,
  type ByoDemoCaps,
  type ByoDraft,
  type ByoView,
  type PodcastWeek,
  type VoiceNoteBody,
} from "./api";
import { BuildYourOwn, demoVoicingsLeft } from "./BuildYourOwn";
import {
  PLAN_KEY,
  blankPlan,
  fitDemoSpoken,
  withNewDraft,
  matchLibrary,
  episodeScript,
  parsePlan,
  publicAudioUrl,
  spokenFromScript,
  targetsLabel,
  weekChoices,
  weekLabel,
  type EpisodePlan,
  type LibraryEntry,
  type PlanPiece,
} from "./builder-plan";

const titleCase = (slot: string) => slot.replace(/\b\w/g, (c) => c.toUpperCase());
const mins = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

function readPlan(anchor: string): EpisodePlan {
  try {
    const raw = localStorage.getItem(PLAN_KEY);
    return parsePlan(raw ? JSON.parse(raw) : null, anchor);
  } catch {
    return blankPlan(anchor);
  }
}

function PieceLine({ piece, men, weekOptions, onChange, onRemove, onPlay, playing }: {
  piece: PlanPiece;
  men: { id: string; name: string }[];
  weekOptions: string[];
  onChange: (next: PlanPiece) => void;
  onRemove: () => void;
  onPlay: () => void;
  playing: boolean;
}) {
  const who = piece.audience === "men" ? men.filter((m) => piece.men.includes(m.id)).map((m) => m.name).join(", ") || "Pick a man" : "The whole team";
  return (
    <li class="eb-piece">
      <div class="eb-piece-top">
        <div>
          <p class="eb-piece-title">{piece.title}</p>
          <p class="eb-piece-meta">{piece.detail}</p>
          <p class="eb-piece-meta">For {who}. {targetsLabel(piece.weeks, piece.once)}.</p>
        </div>
        <div class="eb-piece-actions">
          {piece.audio && <button type="button" class="quiet" onClick={onPlay}>{playing ? "Playing" : "Play"}</button>}
          <button type="button" class="text-link" onClick={onRemove}>Remove</button>
        </div>
      </div>
      <details class="eb-change">
        <summary>Change who and when</summary>
        <WhoWhen
          group={piece.key}
          audience={piece.audience}
          menIds={piece.men}
          weeks={piece.weeks}
          once={piece.once}
          men={men}
          weekOptions={[...new Set([...weekOptions, ...piece.weeks])]}
          onAudience={(audience) => onChange({ ...piece, audience })}
          onMen={(id, on) => onChange({ ...piece, men: on ? [...piece.men, id] : piece.men.filter((x) => x !== id) })}
          onWeek={(week, on) => onChange({ ...piece, weeks: on ? [...piece.weeks, week] : piece.weeks.filter((x) => x !== week) })}
          onOnce={(once) => onChange({ ...piece, once })}
        />
      </details>
    </li>
  );
}

function WhoWhen({ group, audience, menIds, weeks, once, men, weekOptions, onAudience, onMen, onWeek, onOnce }: {
  group: string;
  audience: "team" | "men";
  menIds: string[];
  weeks: string[];
  once: string;
  men: { id: string; name: string }[];
  weekOptions: string[];
  onAudience: (audience: "team" | "men") => void;
  onMen: (id: string, on: boolean) => void;
  onWeek: (week: string, on: boolean) => void;
  onOnce: (once: string) => void;
}) {
  return (
    <div class="eb-who">
      <div class="eb-checks" role="radiogroup" aria-label="Who it's for">
        <label><input type="radio" name={`${group}-who`} checked={audience === "team"} onChange={() => onAudience("team")} /> Whole team</label>
        <label><input type="radio" name={`${group}-who`} checked={audience === "men"} onChange={() => onAudience("men")} /> Choose men</label>
      </div>
      {audience === "men" && (
        <div class="eb-checks">
          {men.length === 0 && <p class="eb-piece-meta">No men on the call line yet.</p>}
          {men.map((man) => (
            <label key={man.id}><input type="checkbox" checked={menIds.includes(man.id)} onChange={(e) => onMen(man.id, e.currentTarget.checked)} /> {man.name}</label>
          ))}
        </div>
      )}
      <div class="eb-checks">
        {weekOptions.map((week) => (
          <label key={week}><input type="checkbox" checked={weeks.includes(week)} onChange={(e) => onWeek(week, e.currentTarget.checked)} /> Week of {weekLabel(week)}</label>
        ))}
      </div>
      <label class="eb-once">One-off name <input value={once} maxLength={80} placeholder="A custom episode" onInput={(e) => onOnce(e.currentTarget.value)} /></label>
    </div>
  );
}

export function EpisodeBuilder({ week, fields, publish }: { week: PodcastWeek; fields: ComponentChildren; publish: ComponentChildren }) {
  const [plan, setPlan] = useState<EpisodePlan>(() => readPlan(week.week_start));
  const [catalog, setCatalog] = useState<BrowseCatalog | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [libQ, setLibQ] = useState("");
  const [sermonQ, setSermonQ] = useState("");
  const [textQ, setTextQ] = useState("");
  const [source, setSource] = useState<"library" | "sermons" | "texts" | "series">("library");
  const [asking, setAsking] = useState(false);
  const [voicing, setVoicing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ByoDraft | null>(null);
  const [confirmVoice, setConfirmVoice] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [confirmSendTest, setConfirmSendTest] = useState(false);
  const [sending, setSending] = useState(false);
  const [testFeedOk, setTestFeedOk] = useState(false);
  const [byo, setByo] = useState<ByoView | null>(null);
  const demo: ByoDemoCaps | null = byo?.demo ?? null;
  const justVoiced = useRef<ByoDraft | null>(null);
  const refreshByo = async (draft?: ByoDraft) => {
    if (draft) justVoiced.current = draft;
    try {
      const next = await byoApi.view();
      // The list store can lag the voicing response, so the clip we just made stays on the list.
      setByo({ ...next, drafts: withNewDraft(next.drafts, justVoiced.current) });
    } catch {
      // A failed refresh leaves the counts and drafts already on the page.
    }
  };
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const queue = useRef<{ key: string; src: string }[]>([]);
  const queueAt = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    } catch {
      // A full or blocked store still leaves the episode on the page for this visit.
    }
  }, [plan]);

  const loadCatalog = (q?: string) => {
    browseApi.catalog(q).then(setCatalog, () => setCatalog(null));
  };
  useEffect(() => {
    loadCatalog();
    fetch("/library/library.json").then((r) => (r.ok ? r.json() : [])).then((rows) => setLibrary(Array.isArray(rows) ? rows as LibraryEntry[] : []), () => setLibrary([]));
    refreshByo();
    testFeedApi.get().then((f) => setTestFeedOk(!!f.available), () => setTestFeedOk(false));
  }, []);

  const men = catalog?.men ?? [];
  const weeks = weekChoices(week.week_start);
  const patch = (next: Partial<EpisodePlan>) => {
    if ("script" in next || "another" in next || "intro" in next || "outro" in next) setError(null);
    setPlan((current) => ({ ...current, ...next }));
  };
  // A script saved in this browser, or written before the cap, is shortened once the cap is known.
  useEffect(() => {
    if (!demo) return;
    let trimmed = false;
    setPlan((current) => {
      const next = fitDemoSpoken({
        greeting: week.greeting,
        farewell: week.farewell,
        script: current.script,
        another: current.another,
        includeScript: current.includeScript,
      }, demo.voice_chars);
      if (next.script === current.script && next.another === current.another) return current;
      trimmed = true;
      return { ...current, script: next.script, another: next.another };
    });
    if (trimmed) setError(null);
  }, [demo, week.greeting, week.farewell]);
  const libraryShown = useMemo(() => matchLibrary(library, libQ, 8), [library, libQ]);

  const addPiece = (piece: PlanPiece) => {
    setPlan((current) => {
      if (current.pieces.some((item) => item.key === piece.key)) return { ...current, pieces: current.pieces.filter((item) => item.key !== piece.key) };
      return { ...current, pieces: [...current.pieces, { ...piece, audience: current.audience, men: current.men, weeks: current.weeks, once: current.once }].slice(0, 24) };
    });
  };
  const added = (key: string) => plan.pieces.some((piece) => piece.key === key);

  const series = week.days.flatMap((day) => (day.aristoi?.segments ?? []).map((segment) => {
    const fromLibrary = library.find((entry) => entry.id === segment.segment_id);
    return {
      key: `series:${day.date}:${segment.segment_id}`,
      source: "series" as const,
      title: `${titleCase(day.day === "mon" ? "Monday" : day.day === "wed" ? "Wednesday" : "Friday")}: ${titleCase(segment.slot)}`,
      detail: segment.length ? `${segment.length} in this week's series` : "This week's series",
      audio: publicAudioUrl(fromLibrary?.audio ?? null),
      blurb: fromLibrary?.description ?? "",
      audience: plan.audience,
      men: plan.men,
      weeks: plan.weeks,
      once: plan.once,
    };
  }));

  const note = (): VoiceNoteBody => ({
    for: { kind: plan.audience, person_ids: plan.audience === "men" ? plan.men : [] },
    targets: { weeks: plan.weeks, once: plan.once },
    pieces: plan.pieces.map((piece) => ({
      title: piece.title,
      kind: piece.audience,
      person_ids: piece.audience === "men" ? piece.men : [],
      weeks: piece.weeks,
      once: piece.once,
    })),
  });

  const scriptLines = episodeScript({
    intro: week.greeting,
    outro: week.farewell,
    script: plan.script,
    includeScript: plan.includeScript,
    another: plan.another,
    pieces: plan.pieces,
  });
  const words = spokenFromScript(scriptLines);
  const overDemo = !!demo && words.length > demo.voice_chars;

  const playSrc = (key: string, src: string | null) => {
    const el = audio.current;
    const safe = publicAudioUrl(src);
    if (!el || !safe) return;
    queue.current = [];
    if (playing === key) {
      el.pause();
      setPlaying(null);
      return;
    }
    el.src = safe;
    el.play().then(() => setPlaying(key), () => setPlaying(null));
  };

  const playThrough = () => {
    const items: { key: string; src: string }[] = [];
    if (fresh) items.push({ key: fresh.id, src: byoApi.audioUrl(fresh.id) });
    for (const piece of plan.pieces) {
      const src = publicAudioUrl(piece.audio);
      if (src) items.push({ key: piece.key, src });
    }
    queue.current = items;
    queueAt.current = 0;
    const first = items[0];
    const el = audio.current;
    if (!first || !el) return;
    el.src = first.src;
    el.play().then(() => setPlaying(first.key), () => setPlaying(null));
  };

  const askAnother = async () => {
    setAsking(true);
    setError(null);
    try {
      const prompt = plan.another.trim() || "Two or three spoken sentences to add near the end of the men's episode. One practical step. No prayer and no blessing in your own voice.";
      const wrote = await byoApi.script(prompt);
      patch({ another: wrote.script.slice(0, 4_000) });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't write that line. Try again.");
    } finally {
      setAsking(false);
    }
  };

  const voiceEpisode = async () => {
    if (!words.trim() && scriptLines.every((line) => line.kind !== "recording")) return;
    setVoicing(true);
    setError(null);
    try {
      const { draft } = await byoApi.voice(words, note(), {
        intro: week.greeting,
        outro: week.farewell,
        script: plan.script,
        include_script: plan.includeScript,
        another: plan.another,
        pieces: plan.pieces.map((piece) => ({
          key: piece.key,
          title: piece.title,
          source: piece.source,
          audio: piece.audio,
          blurb: piece.blurb,
          detail: piece.detail,
        })),
      });
      justVoiced.current = draft;
      setFresh(draft);
      setConfirmVoice(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't voice the episode. Try again.");
    } finally {
      setVoicing(false);
      await refreshByo();
    }
  };
  const sendEpisode = async () => {
    if (!fresh) return;
    setSending(true);
    setError(null);
    try {
      const { sent } = await byoApi.send(fresh.id);
      setFresh({ ...fresh, sent_at: sent.at, feed_title: sent.title, title: sent.title });
      setConfirmSend(false);
      await refreshByo();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't send it to the team. Try again.");
    } finally {
      setSending(false);
    }
  };
  const sendTestEpisode = async () => {
    if (!fresh) return;
    setSending(true);
    setError(null);
    try {
      const { sent } = await byoApi.sendTest(fresh.id);
      setFresh({ ...fresh, test_sent_at: sent.at, feed_title: sent.title, title: sent.title });
      setConfirmSendTest(false);
      await refreshByo();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't send it to your test feed. Try again.");
    } finally {
      setSending(false);
    }
  };
  const whereSent = (draft: ByoDraft) => {
    const places = [draft.sent_at ? "on the team feed" : "", draft.test_sent_at ? "on your test feed" : ""].filter(Boolean);
    return places.join(" and ") || "private draft";
  };

  return (
    <div class="eb">
      <section class="eb-card" aria-label="Who and when">
        <h3>Who it's for, and when</h3>
        <p class="eb-help">This is the default for the episode and for each new piece. A piece can go to this week, a later week, several weeks, or a one-off.</p>
        <WhoWhen
          group="episode"
          audience={plan.audience}
          menIds={plan.men}
          weeks={plan.weeks}
          once={plan.once}
          men={men}
          weekOptions={weeks}
          onAudience={(audience) => patch({ audience })}
          onMen={(id, on) => patch({ men: on ? [...plan.men, id] : plan.men.filter((x) => x !== id) })}
          onWeek={(weekStart, on) => patch({ weeks: on ? [...plan.weeks, weekStart] : plan.weeks.filter((x) => x !== weekStart) })}
          onOnce={(once) => patch({ once })}
        />
        <p class="eb-piece-meta">For {plan.audience === "men" ? men.filter((m) => plan.men.includes(m.id)).map((m) => m.name).join(", ") || "the men you pick" : "the whole team"}. {targetsLabel(plan.weeks, plan.once)}.</p>
      </section>

      <section class="eb-card" aria-label="Your words">
        <h3>Your words for this week</h3>
        <p class="eb-help">Your own words.</p>
        <p class="eb-help">The intro, notes, and outro are saved for this week. Ship it reads them when you publish. Notes can come from the calendar.</p>
        {fields}
      </section>

      <section class="eb-card" aria-label="Premade pieces">
        <h3>Premade pieces</h3>
        <p class="eb-help">Turn a piece on to put it in this episode. The content library, preached sermons, and the teaching texts sit together here.</p>
        <div class="eb-tabs" role="tablist" aria-label="Premade sources">
          {(["library", "sermons", "texts", "series"] as const).map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={source === tab} class={source === tab ? "eb-tab on" : "eb-tab"} onClick={() => setSource(tab)}>
              {tab === "library" ? "Content library" : tab === "sermons" ? "Sermon audio" : tab === "texts" ? "Texts" : "This week's series"}
            </button>
          ))}
        </div>
        {source === "library" && (
          <>
            <label class="eb-search">Search the library <input type="search" value={libQ} placeholder="Title, series, topic" onInput={(e) => setLibQ(e.currentTarget.value)} /></label>
            <ul class="eb-results">
              {libraryShown.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <p class="eb-piece-title">{entry.title}</p>
                    <p class="eb-piece-meta">{entry.row}{entry.series ? ` · ${entry.series}` : ""}{entry.duration ? ` · ${mins(entry.duration)}` : ""}{entry.status === "Script only" ? " · Script only" : ""}</p>
                  </div>
                  <button type="button" class={added(`library:${entry.id}`) ? "pp-ship-btn" : "quiet"} aria-pressed={added(`library:${entry.id}`)} onClick={() => addPiece({
                    key: `library:${entry.id}`,
                    source: "library",
                    title: entry.title,
                    detail: entry.row,
                    audio: publicAudioUrl(entry.audio),
                    blurb: entry.description,
                    audience: "team",
                    men: [],
                    weeks: [],
                    once: "",
                  })}>{added(`library:${entry.id}`) ? "Added" : "Add"}</button>
                </li>
              ))}
            </ul>
            {library.length > 0 && libraryShown.length === 0 && <p class="eb-piece-meta">Nothing matches that.</p>}
          </>
        )}
        {source === "sermons" && (
          <>
            <form class="eb-search" onSubmit={(e) => { e.preventDefault(); loadCatalog(sermonQ); }}>
              <label>Search sermon audio <input type="search" value={sermonQ} placeholder="Title or series" onInput={(e) => setSermonQ(e.currentTarget.value)} /></label>
              <button class="quiet" type="submit">Search</button>
            </form>
            {!catalog?.sermons_ready && <p class="eb-piece-meta">Sermon audio isn't available from this board right now. The content library still is.</p>}
            <ul class="eb-results">
              {(catalog?.sermons ?? []).map((sermon: BrowseSermon) => (
                <li key={sermon.id}>
                  <div>
                    <p class="eb-piece-title">{sermon.title}</p>
                    <p class="eb-piece-meta">{[sermon.preacher, sermon.series, sermon.date, sermon.seconds ? mins(sermon.seconds) : ""].filter(Boolean).join(" · ")}</p>
                  </div>
                  <button type="button" class={added(`sermon:${sermon.id}`) ? "pp-ship-btn" : "quiet"} aria-pressed={added(`sermon:${sermon.id}`)} onClick={() => addPiece({
                    key: `sermon:${sermon.id}`,
                    source: "sermon",
                    title: sermon.title,
                    detail: sermon.preacher,
                    audio: publicAudioUrl(sermon.audio),
                    blurb: sermon.blurb,
                    audience: "team",
                    men: [],
                    weeks: [],
                    once: "",
                  })}>{added(`sermon:${sermon.id}`) ? "Added" : "Add"}</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {source === "texts" && (
          <>
            <form class="eb-search" onSubmit={(e) => { e.preventDefault(); loadCatalog(textQ); }}>
              <label>Search texts <input type="search" value={textQ} placeholder="A doctrine, a book, a preacher" onInput={(e) => setTextQ(e.currentTarget.value)} /></label>
              <button class="quiet" type="submit">Search</button>
            </form>
            <p class="eb-help">Sermon notes and the teaching library. A text has no audio of its own. It stays in the episode as something to assign, or you can fold a short line into your own words.</p>
            {!catalog?.texts_ready && textQ.trim() && <p class="eb-piece-meta">The teaching texts aren't available from this board right now.</p>}
            {!textQ.trim() && <p class="eb-piece-meta">Search for a word to see texts.</p>}
            <ul class="eb-results">
              {(textQ.trim() ? catalog?.texts ?? [] : []).map((text: BrowseText) => (
                <li key={`${text.kind}:${text.id}`}>
                  <div>
                    <p class="eb-piece-title">{text.title}</p>
                    <p class="eb-piece-meta">{text.kind === "library" ? "Teaching library" : "Sermon notes"}{text.author ? ` · ${text.author}` : ""}</p>
                    <p class="eb-blurb">{text.blurb}</p>
                  </div>
                  <button type="button" class={added(`text:${text.kind}:${text.id}`) ? "pp-ship-btn" : "quiet"} aria-pressed={added(`text:${text.kind}:${text.id}`)} onClick={() => addPiece({
                    key: `text:${text.kind}:${text.id}`,
                    source: "text",
                    title: text.title,
                    detail: text.author,
                    audio: null,
                    blurb: text.blurb,
                    audience: "team",
                    men: [],
                    weeks: [],
                    once: "",
                  })}>{added(`text:${text.kind}:${text.id}`) ? "Added" : "Add"}</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {source === "series" && (
          <ul class="eb-results">
            {series.length === 0 && <li><p class="eb-piece-meta">No premade episode for this week. Page to a week that has one, or use the library.</p></li>}
            {series.map((piece) => (
              <li key={piece.key}>
                <div>
                  <p class="eb-piece-title">{piece.title}</p>
                  <p class="eb-piece-meta">{piece.detail}</p>
                </div>
                <button type="button" class={added(piece.key) ? "pp-ship-btn" : "quiet"} aria-pressed={added(piece.key)} onClick={() => addPiece(piece)}>{added(piece.key) ? "Added" : "Add"}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <label class="eb-include"><input type="checkbox" checked={plan.includeScript} onChange={(e) => patch({ includeScript: e.currentTarget.checked })} /> Include the Build your own script in this episode</label>
      <BuildYourOwn embedded scriptText={plan.script} onScript={(script) => patch({ script })} voiceNote={note()} view={byo} onRefresh={refreshByo} />

      <section class="eb-card" aria-labelledby="eb-another">
        <h3 id="eb-another">Oh, and another thing</h3>
        <p class="eb-help">A short add-on near the end. Type it, or ask Two Hats to write it from what you put in the box. That uses the same script limit as Build your own.</p>
        <textarea id="eb-another-text" rows={3} maxLength={4000} aria-labelledby="eb-another" value={plan.another} placeholder="And one more thing: call one man this week." onInput={(e) => patch({ another: e.currentTarget.value })} />
        <button class="quiet" type="button" disabled={asking} onClick={askAnother}>{asking ? "Writing…" : "Write this line"}</button>
      </section>

      <section class="eb-card" aria-label="This episode">
        <h3>This episode</h3>
        <p class="eb-help">Show order: your intro, the pieces you added, the script segment if it's included, the extra line, then your outro. Read the full script below, then confirm to have Brian voice your words and join them with the recordings into one episode. Send to the team puts that file on the men's private feed.{testFeedOk ? " Send to My test feed puts it on your private test feed, which only you have." : ""}</p>
        <ol class="eb-rundown">
          {week.greeting.trim() && <li>Your intro. For {plan.audience === "team" ? "the whole team" : "the men you picked"}.</li>}
          {plan.pieces.map((piece, index) => (
            <PieceLine
              key={piece.key}
              piece={piece}
              men={men}
              weekOptions={weeks}
              playing={playing === piece.key}
              onPlay={() => playSrc(piece.key, piece.audio)}
              onRemove={() => patch({ pieces: plan.pieces.filter((item) => item.key !== piece.key) })}
              onChange={(next) => patch({ pieces: plan.pieces.map((item, i) => (i === index ? next : item)) })}
            />
          ))}
          {plan.includeScript && plan.script.trim() && <li>Script segment, included.</li>}
          {plan.another.trim() && <li>Oh, and another thing.</li>}
          {week.farewell.trim() && <li>Your outro.</li>}
          {!week.greeting.trim() && plan.pieces.length === 0 && !plan.script.trim() && !plan.another.trim() && !week.farewell.trim() && <li class="eb-piece-meta">Nothing in the episode yet.</li>}
        </ol>
        {scriptLines.length > 0 && (
          <div class="eb-script" aria-label="Full episode script">
            <h4>Full script</h4>
            <p class="eb-help">This is everything in the episode, in the order it will play. Recordings are named; text-only pieces show the short reading Brian will voice.</p>
            {scriptLines.map((line) => (
              <section key={line.key} class={line.kind === "recording" ? "eb-line rec" : "eb-line"}>
                <p class="pp-label">{line.label}</p>
                <p>{line.text}</p>
              </section>
            ))}
          </div>
        )}
        {demo && <p class="eb-help">Brian can read your words aloud, up to {demo.voice_chars.toLocaleString("en-US")} characters each time, {demo.voicings_per_visitor} {demo.voicings_per_visitor === 1 ? "time" : "times"} a day. In the demo the finished file stays here and is not added to the feed. {demoVoicingsLeft(demo)}</p>}
        <div class="byo-row">
          {!confirmVoice && (
            <button class={overDemo ? "pp-ship-btn locked" : "pp-ship-btn"} type="button" disabled={voicing || (!words.trim() && scriptLines.every((line) => line.kind !== "recording")) || overDemo || (!!demo && Math.min(demo.voicings_left_mine, demo.voicings_left_all) === 0)} onClick={() => { setConfirmVoice(true); setError(null); }}>{voicing ? "Voicing with Brian…" : "Voice this episode"}</button>
          )}
          <span class="byo-meta">Brian is the AI narrator voice that reads your words and any short readings aloud, then they're joined with the recordings.</span>
          <button class="quiet" type="button" disabled={!fresh && plan.pieces.every((piece) => !piece.audio)} onClick={playThrough}>Play through</button>
          <span class={overDemo ? "byo-meta pp-warn-small" : "byo-meta"}>{demo ? `${words.length.toLocaleString("en-US")} / ${demo.voice_chars.toLocaleString("en-US")} characters` : `${words.length.toLocaleString("en-US")} characters Brian will read`}</span>
        </div>
        {confirmVoice && (
          <div class="pp-confirm" role="group" aria-label="Voice this episode?">
            <p>Voice your words and join them with the recordings into one episode? Read the full script above first. This uses one of today's voicings.</p>
            <div class="pp-confirm-row">
              <button class="pp-ship-btn" type="button" disabled={voicing} onClick={voiceEpisode}>{voicing ? "Voicing with Brian… (a few minutes for a long episode)" : "Voice it now"}</button>
              <button class="text-link" type="button" disabled={voicing} onClick={() => setConfirmVoice(false)}>Cancel</button>
            </div>
          </div>
        )}
        {overDemo && demo && <p class="pp-why">That's over this visit's limit of {demo.voice_chars.toLocaleString("en-US")} characters. Shorten the intro, the script, a short reading, the extra line, or the outro.</p>}
        {error && <p class="error" role="alert">{error}</p>}
        {fresh && (
          <div class="byo-fresh" role="status">
            <p><strong>{fresh.feed_title || fresh.title}</strong>{fresh.targets_label ? ` · ${fresh.targets_label}` : ""} · {whereSent(fresh)}</p>
            {fresh.pieces && fresh.pieces.length > 0 && (
              <ul class="eb-saved">
                {fresh.pieces.map((piece) => <li key={piece.title}>{piece.title}. For {piece.audience}. {piece.targets}.</li>)}
              </ul>
            )}
            <audio controls preload="metadata" src={byoApi.audioUrl(fresh.id)} />
            {!demo && !confirmSend && !confirmSendTest && (
              <div class="byo-row">
                {!fresh.sent_at && (
                  <button class="pp-ship-btn" type="button" disabled={sending} onClick={() => setConfirmSend(true)}>Send to the team</button>
                )}
                {testFeedOk && !fresh.test_sent_at && (
                  <button class={fresh.sent_at ? "pp-ship-btn" : "quiet"} type="button" disabled={sending} onClick={() => setConfirmSendTest(true)}>Send to My test feed</button>
                )}
              </div>
            )}
            {!demo && confirmSend && !fresh.sent_at && (
              <div class="pp-confirm" role="group" aria-label="Send this episode to the team?">
                <p>Add "{fresh.feed_title || fresh.title}" to the men's private feed? Everyone who already subscribed will get it. This goes to the whole team.</p>
                <div class="pp-confirm-row">
                  <button class="pp-ship-btn" type="button" disabled={sending} onClick={sendEpisode}>{sending ? "Sending…" : "Send it now"}</button>
                  <button class="text-link" type="button" disabled={sending} onClick={() => setConfirmSend(false)}>Cancel</button>
                </div>
              </div>
            )}
            {!demo && confirmSendTest && !fresh.test_sent_at && (
              <div class="pp-confirm" role="group" aria-label="Send this episode to your test feed?">
                <p>Add "{fresh.feed_title || fresh.title}" to your private test feed? This is only for you. It does not go to the team.</p>
                <div class="pp-confirm-row">
                  <button class="pp-ship-btn" type="button" disabled={sending} onClick={sendTestEpisode}>{sending ? "Sending…" : "Send it now"}</button>
                  <button class="text-link" type="button" disabled={sending} onClick={() => setConfirmSendTest(false)}>Cancel</button>
                </div>
              </div>
            )}
            {!demo && fresh.sent_at && <p class="pp-shipped">Sent to the team feed.</p>}
            {!demo && fresh.test_sent_at && <p class="pp-shipped">Sent to your test feed.</p>}
            {demo && <p class="eb-help">In the demo, this episode stays on this page.</p>}
          </div>
        )}
      </section>
      {publish}
      <audio
        ref={audio}
        preload="none"
        hidden
        onEnded={() => {
          const next = queue.current[queueAt.current + 1];
          if (!next || !audio.current) {
            setPlaying(null);
            return;
          }
          queueAt.current += 1;
          audio.current.src = next.src;
          audio.current.play().then(() => setPlaying(next.key), () => setPlaying(null));
        }}
      />
    </div>
  );
}
