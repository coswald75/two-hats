// This morning, on one screen: what the pastor sent, this week's plan (with the 30 minutes on the road), his brother, and the wall.
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../api";
import { dueText, esvLink, home, TYPE_LABEL, when, type Content, type HomeData, type Note, type Phase, type Week } from "./model";
import { BrotherCard, ThisWeek } from "./Week";
import type { Tab } from "./HomeBase";

export function NoteCard({ note, own, reload }: { note: Note; own: boolean; reload: () => void }) {
  const [open, setOpen] = useState(!note.done);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (kind: "done" | "undone" | "reply") => {
    setBusy(true);
    setError(null);
    try {
      await home.note(note.id, kind, kind === "reply" ? reply : undefined);
      if (kind === "reply") {
        setReply("");
        setReplying(false);
      }
      reload();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article class={note.done ? "hb-card hb-note done" : "hb-card hb-note"}>
      <button class="hb-note-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="hb-kicker">{TYPE_LABEL[note.type] ?? "Note"} · {when(note.sent_at)}</span>
        <span class="hb-note-title">{note.done && <span aria-label="Done">✓ </span>}{note.title}</span>
        {note.due_at && !note.done && <span class="hb-due">{dueText(note.due_at)}</span>}
      </button>
      {open && (
        <div class="hb-note-body">
          {note.scripture_ref && <p><a class="hb-scripture" href={esvLink(note.scripture_ref)} target="_blank" rel="noopener">{note.scripture_ref}</a></p>}
          {note.body && note.body.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
          {note.media_url && <p><a class="hb-btn ghost" href={note.media_url} target="_blank" rel="noopener">{note.type === "podcast" ? "Listen" : "Open the link"}</a></p>}
          {note.replies.map((r, i) => <p class="hb-reply" key={i}><span>You replied {when(r.at)}</span>{r.body}</p>)}
          {error && <p class="hb-error" role="alert">{error}</p>}
          {own && (
            <div class="hb-row">
              {note.done ? (
                <button class="hb-btn ghost" disabled={busy} onClick={() => act("undone")}>Not done yet</button>
              ) : (
                <button class="hb-btn" disabled={busy} onClick={() => act("done")}>Done</button>
              )}
              {!replying && <button class="hb-btn ghost" disabled={busy} onClick={() => setReplying(true)}>Reply</button>}
            </div>
          )}
          {own && replying && (
            <form class="hb-form" onSubmit={(e) => { e.preventDefault(); act("reply"); }}>
              <label class="hb-field"><span>Your reply to your pastor</span><textarea rows={3} maxLength={2000} value={reply} onInput={(e) => setReply(e.currentTarget.value)} /></label>
              <div class="hb-row">
                <button class="hb-btn" disabled={busy || !reply.trim()}>{busy ? "Sending…" : "Send reply"}</button>
                <button type="button" class="hb-btn ghost" onClick={() => setReplying(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

// One verse a week for the man carrying two jobs and a flock (ESV). The same week, the same verse for every man.
const VERSES = [
  { text: "Do your best to present yourself to God as one approved, a worker who has no need to be ashamed, rightly handling the word of truth.", ref: "2 Timothy 2:15" },
  { text: "Therefore, my beloved brothers, be steadfast, immovable, always abounding in the work of the Lord, knowing that in the Lord your labor is not in vain.", ref: "1 Corinthians 15:58" },
  { text: "And let us not grow weary of doing good, for in due season we will reap, if we do not give up.", ref: "Galatians 6:9" },
  { text: "Whatever you do, work heartily, as for the Lord and not for men, knowing that from the Lord you will receive the inheritance as your reward. You are serving the Lord Christ.", ref: "Colossians 3:23-24" },
  { text: "Pay careful attention to yourselves and to all the flock, in which the Holy Spirit has made you overseers, to care for the church of God, which he obtained with his own blood.", ref: "Acts 20:28" },
  { text: "But we have this treasure in jars of clay, to show that the surpassing power belongs to God and not to us.", ref: "2 Corinthians 4:7" },
  { text: "And I am sure of this, that he who began a good work in you will bring it to completion at the day of Jesus Christ.", ref: "Philippians 1:6" },
  { text: "But they who wait for the LORD shall renew their strength; they shall mount up with wings like eagles; they shall run and not be weary; they shall walk and not faint.", ref: "Isaiah 40:31" },
];
const verseOfTheWeek = (now = new Date()) => VERSES[Math.floor((now.getTime() / 86_400_000 + 3) / 7) % VERSES.length]!;

export function Today({ data, content, greeting, week, onRead, go, reload }: {
  data: HomeData;
  content: Content | null;
  greeting: string;
  week: { phase: Phase; week: Week } | null;
  onRead: (id: string) => void;
  go: (tab: Tab) => void;
  reload: () => void;
}) {
  const own = data.me.own;
  const open = data.notes.filter((n) => !n.done);
  const [allOpen, setAllOpen] = useState(false);
  const shown = allOpen ? open : open.slice(0, 2);
  const verse = verseOfTheWeek();
  const finished = data.notes.filter((n) => n.done).slice(0, 3);
  const brother = data.brothers.find((b) => b.person_id === data.brother_of_the_day);
  const weeksDone = Object.entries(data.study.marks).filter(([k, m]) => k.startsWith("week:") && m.status === "done").length;
  const latest = data.wall.filter((p) => p.kind !== "prayer" || !p.pastor_only).slice(0, 2);

  // Opening the page is how he sees what's new; mark it seen so his pastor knows it landed.
  useEffect(() => {
    if (!own) return;
    for (const n of data.notes) if (!n.seen) home.note(n.id, "seen").catch(() => {});
  }, [own, data.notes]);

  return (
    <>
      <section class="hb-hero">
        <h1>{greeting}</h1>
        {data.me.role_title && <p class="hb-role">{data.me.role_title}</p>}
        <p class="hb-verse">"{verse.text}" <span>{verse.ref}</span></p>
      </section>

      <section aria-labelledby="from-pastor">
        <h2 id="from-pastor" class="hb-h2">From your pastor</h2>
        {open.length === 0 && <p class="hb-empty">Nothing new right now. When your pastor sends something, it shows up here first.</p>}
        {shown.map((n) => <NoteCard key={n.id} note={n} own={own} reload={reload} />)}
        {open.length > shown.length && (
          <button class="hb-btn ghost hb-more-notes" onClick={() => setAllOpen(true)}>{open.length - shown.length} more from your pastor</button>
        )}
        {finished.length > 0 && (
          <details class="hb-done-list">
            <summary>Recently done ({data.notes.filter((n) => n.done).length})</summary>
            {finished.map((n) => <NoteCard key={n.id} note={n} own={own} reload={reload} />)}
          </details>
        )}
      </section>

      {content ? (
        <ThisWeek data={data} content={content} onRead={onRead} go={go} reload={reload} />
      ) : (
        <div class="hb-skeleton" aria-busy="true" aria-label="Loading this week" />
      )}
      <div class="hb-row hb-more-links">
        <button class="hb-link" onClick={() => { sessionStorage.setItem("th-study-view", "listen"); go("study"); }}>Everything to listen to</button>
        <button class="hb-link" onClick={() => { sessionStorage.setItem("th-study-view", "palace"); go("study"); }}>Walk the memory palace</button>
      </div>

      {data.brother && <BrotherCard data={data} reload={reload} go={go} />}

      {week && (
        <section class="hb-card" aria-labelledby="path-now">
          <p class="hb-kicker">On the path · week {data.study.current_week} of 104 · {weeksDone} done</p>
          <h2 id="path-now" class="hb-h2">{week.week.title}</h2>
          <div class="hb-progress" role="progressbar" aria-valuemin={0} aria-valuemax={104} aria-valuenow={weeksDone}><span style={{ width: `${Math.max(2, (weeksDone / 104) * 100)}%` }} /></div>
          {week.week.prompt && <p class="hb-muted">This week's exam question: <em>{week.week.prompt}</em></p>}
          <button class="hb-btn ghost" onClick={() => go("study")}>Open this week</button>
        </section>
      )}

      {brother && (
        <section class="hb-card hb-pray" aria-labelledby="pray-for">
          <p class="hb-kicker">Today, carry one brother</p>
          <h2 id="pray-for" class="hb-h2">Pray for {brother.first_name} {brother.last_name}</h2>
          <p class="hb-muted">{brother.role_title ? `${brother.role_title}. ` : ""}Ask God to strengthen him for his work and his flock today. Then tell him you did.</p>
          {own && <button class="hb-btn" onClick={() => { sessionStorage.setItem("th-cheer-for", brother.person_id); go("brothers"); }}>Send {brother.first_name} a cheer</button>}
        </section>
      )}

      {latest.length > 0 && (
        <section aria-labelledby="brothers-now">
          <h2 id="brothers-now" class="hb-h2">Among the brothers</h2>
          {latest.map((p) => (
            <button class="hb-card hb-mini" key={p.id} onClick={() => go("brothers")}>
              <span class="hb-kicker">{p.kind === "cheer" ? `${p.author} cheered ${p.about}` : p.kind === "win" ? `${p.author} shared a win` : `${p.author} asked for prayer`} · {when(p.created_at)}</span>
              <span class="hb-mini-body">{p.body}</span>
            </button>
          ))}
        </section>
      )}

      <section class="hb-quick" aria-label="Quick tools">
        {data.church.call_line && <a class="hb-quick-btn" href={`tel:${data.church.call_line}`}><strong>Call the line</strong><span>Talk instead of type</span></a>}
        <button class="hb-quick-btn" onClick={() => go("tools")}><strong>Ask a question</strong><span>Church info, fast</span></button>
        <button class="hb-quick-btn" onClick={() => { go("tools"); setTimeout(() => document.getElementById("prep-king")?.scrollIntoView({ behavior: "smooth" }), 150); }}><strong>Prep a sermon</strong><span>Prep King brief</span></button>
      </section>
    </>
  );
}
