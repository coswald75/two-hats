// The ordination path, one week at a time, and the memory palace for Bible knowledge.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError } from "../api";
import { audioSrc, checksIn, esvLink, home, isScripture, lessonFor, minutes, heard, weekOf, weekQuestion, SELF_CHECK_URL, type Content, type ExamFeedback, type HomeData, type Room, type Week } from "./model";

function Readings({ text }: { text: string }) {
  return (
    <ul class="hb-readings">
      {text.split(/;\s*/).filter(Boolean).map((r, i) => (
        <li key={i}>{isScripture(r) ? <a href={esvLink(r)} target="_blank" rel="noopener">{r}</a> : r}</li>
      ))}
    </ul>
  );
}

function WeekCard({ n, week, data, content, onRead, reload }: { n: number; week: Week; data: HomeData; content: Content; onRead: (id: string) => void; reload: () => void }) {
  const own = data.me.own;
  // The pastor viewing a man's page sees the man's tile and acts as himself (the banner says so).
  // His saves and feedback are his own; the man's private words never come to this browser.
  const viewAs = !own && data.me.can_lead;
  const acting = own || viewAs;
  const done = data.study.marks[`week:${n}`]?.status === "done";
  const saved = data.study.marks[`answer:${n}`];
  const spoken = data.study.marks[`oral:${n}`]?.body ?? null;
  const spokenAnswer = spoken ? spoken.split(/\n\n/).slice(1).join("\n\n") || spoken : null;
  const [answer, setAnswer] = useState(own ? saved?.body ?? "" : "");
  const [shared, setShared] = useState(saved?.shared ?? true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const lesson = lessonFor(content, n);
  const checks = checksIn(week.touch);
  const hisCheck = data.study.marks[`check:${n}`]?.status === "done";
  const [myCheck, setMyCheck] = useState(false);
  const checked = own ? hisCheck : myCheck;
  const [feedback, setFeedback] = useState<ExamFeedback | null>(null);
  const [thinking, setThinking] = useState(false);
  const question = weekQuestion(content, n);
  const answerBox = useRef<HTMLTextAreaElement>(null);
  // "Write my answer" on Today lands here, on the box itself.
  useEffect(() => {
    if (sessionStorage.getItem("th-study-focus") !== "answer") return;
    sessionStorage.removeItem("th-study-focus");
    const box = answerBox.current;
    if (!box) return;
    box.scrollIntoView({ block: "center" });
    box.focus({ preventScroll: true });
  }, []);

  const getFeedback = async () => {
    if (thinking || !answer.trim()) return;
    setThinking(true);
    setNote(null);
    setFeedback(null);
    try {
      setFeedback((await home.feedback(n, answer)).feedback);
    } catch (failure) {
      setNote(failure instanceof ApiError ? failure.message : "Couldn't get feedback just now. Try again.");
    } finally {
      setThinking(false);
    }
  };

  const save = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      setNote(ok);
      reload();
    } catch (failure) {
      setNote(failure instanceof ApiError ? failure.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="hb-card hb-week">
      <p class="hb-kicker">Week {week.from === week.to ? n : `${week.from} to ${week.to}`}{done ? " · done ✓" : ""}</p>
      <h2 class="hb-h2">{week.title}</h2>
      {week.objective && <p>{week.objective}</p>}
      {lesson && (
        <button class="hb-btn big" onClick={() => onRead(lesson.id)}>▶ This week's lesson: {lesson.title} ({lesson.minutes} min)</button>
      )}
      {week.readings && (
        <>
          <h3 class="hb-h3">Read</h3>
          <Readings text={week.readings} />
        </>
      )}
      {week.touch && (
        <>
          <h3 class="hb-h3">Also this week</h3>
          <p class="hb-muted">{week.touch}</p>
          {checks.length > 0 && viewAs && <p class="hb-muted small">{hisCheck ? "His self-sabotage check: used ✓" : "His self-sabotage check: not used yet"}</p>}
          {checks.length > 0 && (acting ? (
            <div class="hb-check-row">
              {data.church.demo ? (
                // The made-up demo church never links to Providence's real tool, so a judge's scores can't land there.
                <p class="hb-muted small hb-demo-check">In a real church this opens your self-sabotage check. Scores stay private to you.</p>
              ) : (
                <a class="hb-btn ghost" href={SELF_CHECK_URL} target="_blank" rel="noopener">Take this week's check</a>
              )}
              <label class="hb-check"><input type="checkbox" checked={checked} disabled={busy} onChange={(e) => { const on = e.currentTarget.checked; if (viewAs) setMyCheck(on); save(() => home.mark(`check:${n}`, on ? "done" : "clear"), on ? (viewAs ? "Noted as you. Your scores stay in the check tool." : "Noted. Your scores stay in the check tool.") : "Unticked."); }} /> I took it</label>
              <p class="hb-muted small">This week: {checks.join(", ")}. {viewAs ? "Your tick is saved as you, not him." : "Your scores stay private to you. Your pastor only sees that you took it."}</p>
            </div>
          ) : (
            <p class="hb-muted small">{checked ? "Self-sabotage check used ✓" : "Self-sabotage check not used yet"}</p>
          ))}
        </>
      )}
      {question && (
        <>
          <h3 class="hb-h3">Practice the exam question</h3>
          <p class="hb-prompt">{question}</p>
          {viewAs && (saved ? (
            <p class="hb-reply"><span>His answer{saved.shared ? "" : " (private)"}</span>{saved.shared && saved.body ? saved.body : "He kept this one to himself."}</p>
          ) : (
            <p class="hb-muted">His answer: No answer saved yet.</p>
          ))}
          {acting ? (
            <form class="hb-form" onSubmit={(e) => { e.preventDefault(); save(() => home.mark(`answer:${n}`, "answer", answer, shared), viewAs ? "Saved to your own practice answers." : shared ? "Saved, and shared with your pastor." : "Saved for you only."); }}>
              <label class="hb-field"><span>{viewAs ? "Your answer, saved as you (5 to 7 sentences)" : "Your answer, in your own words (5 to 7 sentences)"}</span><textarea ref={answerBox} rows={6} maxLength={6000} value={answer} onInput={(e) => setAnswer(e.currentTarget.value)} /></label>
              {!viewAs && <label class="hb-check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.currentTarget.checked)} /> Let my pastor read it</label>}
              <div class="hb-row tight">
                <button class="hb-btn" disabled={busy || !answer.trim()}>Save my answer</button>
                <button type="button" class="hb-btn ghost" disabled={thinking || !answer.trim()} onClick={getFeedback}>{thinking ? "Reading your answer…" : "Get feedback"}</button>
              </div>
            </form>
          ) : saved ? (
            <p class="hb-reply"><span>His answer{saved.shared ? "" : " (private)"}</span>{saved.shared && saved.body ? saved.body : "He kept this one to himself."}</p>
          ) : (
            <p class="hb-muted">No answer saved yet.</p>
          )}
          {acting && feedback && (
            <div class="hb-reply hb-feedback" aria-live="polite">
              <span>Feedback (only you can see this)</span>
              <p>{feedback.summary}</p>
              <ul class="hb-points">
                {feedback.points.map((p, i) => (
                  <li key={i} class={p.hit ? "hit" : "miss"}><b aria-label={p.hit ? "Covered" : "Missing"}>{p.hit ? "✓" : "○"}</b> <strong>{p.point}.</strong> {p.note}</li>
                ))}
              </ul>
              {feedback.verse && (
                <p class="hb-verse">One verse to add: <a href={esvLink(feedback.verse.reference)} target="_blank" rel="noopener">{feedback.verse.reference}</a>{feedback.verse.text ? <> "{feedback.verse.text}" (ESV)</> : " (ESV)"}</p>
              )}
              <button type="button" class="hb-link small" onClick={() => setFeedback(null)}>Try again</button>
            </div>
          )}
          {own && spoken && (
            <div class="hb-reply">
              <span>{spoken.split(".")[0]}. Only you can see this.</span>
              {spokenAnswer}
              <button type="button" class="hb-link small" onClick={() => setAnswer(spokenAnswer ?? "")}>Use it as my written answer</button>
            </div>
          )}
        </>
      )}
      {note && <p class="hb-status" role="status">{note}</p>}
      {own && (
        <div class="hb-row">
          {done ? (
            <button class="hb-btn ghost" disabled={busy} onClick={() => save(() => home.mark(`week:${n}`, "clear"), "Marked not done.")}>Mark not done</button>
          ) : (
            <button class="hb-btn" disabled={busy} onClick={() => save(() => home.mark(`week:${n}`, "done"), "Well done. On to the next.")}>I finished this week</button>
          )}
        </div>
      )}
    </section>
  );
}

function Palace({ content, data, reload }: { content: Content; data: HomeData; reload: () => void }) {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const own = data.me.own;
  const known = (id: string) => data.study.marks[`locus:${id}`]?.status === "known";
  const room = content.palace.rooms.find((r) => r.id === roomId) as Room | undefined;

  if (room) {
    const locus = room.loci[i];
    const mark = async (status: "known" | "again") => {
      if (own && locus) await home.mark(`locus:${locus.id}`, status).catch(() => {});
      setShown(false);
      if (i + 1 < room.loci.length) setI(i + 1);
      else {
        setRoomId(null);
        setI(0);
        reload();
      }
    };
    return (
      <section class="hb-card hb-palace">
        <button class="hb-link" onClick={() => { setRoomId(null); setI(0); setShown(false); reload(); }}>← All rooms</button>
        <p class="hb-kicker">Room {room.id}: {room.name} · spot {i + 1} of {room.loci.length}</p>
        <h2 class="hb-h2">{room.section}</h2>
        {i === 0 && !shown && <p class="hb-muted">{room.description}</p>}
        {locus && (
          <div class="hb-flash">
            <p class="hb-spot">{locus.spot.replace(/^[^:]+:\s*/, "")}</p>
            <p class="hb-prompt">{locus.prompt}</p>
            {shown ? (
              <>
                <p class="hb-answer">{locus.answer}</p>
                {locus.image && <p class="hb-image">Picture it: {locus.image}.</p>}
                {locus.ref && <p><a href={esvLink(locus.ref.split(";")[0]!)} target="_blank" rel="noopener">{locus.ref}</a></p>}
                <div class="hb-row">
                  <button class="hb-btn" onClick={() => mark("known")}>I knew it</button>
                  <button class="hb-btn ghost" onClick={() => mark("again")}>Walk it again</button>
                </div>
              </>
            ) : (
              <button class="hb-btn big" onClick={() => setShown(true)}>Show me</button>
            )}
          </div>
        )}
      </section>
    );
  }

  const total = content.palace.rooms.reduce((n, r) => n + r.loci.length, 0);
  const knownAll = content.palace.rooms.reduce((n, r) => n + r.loci.filter((l) => known(l.id)).length, 0);
  return (
    <section aria-labelledby="palace-title">
      <h2 id="palace-title" class="hb-h2">The memory palace</h2>
      <p class="hb-muted">An old way to remember: picture one house, ten rooms, walked in the same order every time. Each spot holds one Bible fact for the Bible knowledge exam. {knownAll} of {total} spots are yours.</p>
      <div class="hb-rooms">
        {content.palace.rooms.map((r) => {
          const k = r.loci.filter((l) => known(l.id)).length;
          return (
            <button class="hb-room" key={r.id} onClick={() => { setRoomId(r.id); setI(0); setShown(false); }}>
              <span class="hb-room-id">{r.id}</span>
              <span class="hb-room-name">{r.name}</span>
              <span class="hb-room-sec">{r.section}</span>
              <span class="hb-room-count">{k}/{r.loci.length}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const GROUPS: { kind: string; title: string; blurb: string }[] = [
  { kind: "theology", title: "Theology for the path", blurb: "Our Statement of Faith, read and explained, with the Scripture in full. One per week on the path." },
  { kind: "episode", title: "Episodes", blurb: "Full Two Hats episodes for the team." },
  { kind: "leadership", title: "Leading as an elder", blurb: "Short talks, about three minutes each." },
  { kind: "devotional", title: "Devotional", blurb: "A passage, a word, and room to pray yourself." },
  { kind: "brotherhood", title: "Brotherhood", blurb: "On the welds between brothers." },
];

function Listen({ content }: { content: Content }) {
  return (
    <section>
      <p class="hb-muted">Press play, lock your phone and drive. For CarPlay, add your private feed to Apple Podcasts from the Tools tab.</p>
      {GROUPS.map((g) => {
        const items = content.audio.filter((a) => a.kind === g.kind);
        if (!items.length) return null;
        return (
          <div key={g.kind}>
            <h2 class="hb-h2 hb-group">{g.title}</h2>
            <p class="hb-muted small">{g.blurb}</p>
            {items.map((a) => (
              <article class="hb-card hb-track" key={a.id}>
                <p class="hb-kicker">{a.week ? `Week ${a.week} · ` : ""}{minutes(a.seconds)}</p>
                <p class="hb-note-title">{a.title}</p>
                <audio controls preload="none" src={audioSrc(a.id)} onPlay={() => heard(a.id, a.title)} aria-label={`Listen: ${a.title}`} />
              </article>
            ))}
          </div>
        );
      })}
    </section>
  );
}

export function Study({ data, content, onRead, reload }: { data: HomeData; content: Content | null; onRead: (id: string) => void; reload: () => void }) {
  type View = "week" | "path" | "palace" | "lessons" | "listen";
  const [view, setView] = useState<View>(() => {
    const asked = sessionStorage.getItem("th-study-view");
    sessionStorage.removeItem("th-study-view");
    return (["palace", "listen", "lessons", "path"] as string[]).includes(asked ?? "") ? (asked as View) : "week";
  });
  const [picked, setPicked] = useState<number | null>(null);
  const current = picked ?? data.study.current_week;
  const at = useMemo(() => (content ? weekOf(content, current) : null), [content, current]);
  const doneWeeks = Object.entries(data.study.marks).filter(([k, m]) => k.startsWith("week:") && m.status === "done").map(([k]) => Number(k.slice(5)));

  if (!content) return <div class="hb-skeleton" aria-busy="true" />;
  return (
    <>
      <section class="hb-hero small">
        <h1>Study to show yourself approved</h1>
        <p class="hb-muted">The road to ordination, one week at a time. Week {data.study.current_week} of 104{data.study.set_by_pastor ? ", set by your pastor" : ""}. {doneWeeks.length} {doneWeeks.length === 1 ? "week" : "weeks"} done.</p>
        <div class="hb-progress"><span style={{ width: `${Math.max(2, (doneWeeks.length / 104) * 100)}%` }} /></div>
      </section>
      <div class="hb-seg" role="tablist">
        {([["week", "This week"], ["listen", "Listen"], ["palace", "Memory palace"], ["lessons", "Read"], ["path", "Whole path"]] as const).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} class={view === v ? "on" : ""} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      {view === "week" && at && (
        <>
          {picked !== null && picked !== data.study.current_week && <button class="hb-link" onClick={() => setPicked(null)}>← Back to my week ({data.study.current_week})</button>}
          <p class="hb-kicker">{at.phase.title}</p>
          <WeekCard key={current} n={current} week={at.week} data={data} content={content} onRead={onRead} reload={reload} />
        </>
      )}
      {view === "listen" && <Listen content={content} />}
      {view === "palace" && <Palace content={content} data={data} reload={reload} />}
      {view === "lessons" && (
        <section>
          <p class="hb-muted">Theology lessons built on our Statement of Faith, with the Scripture read in full. Each one matches a week on the path.</p>
          {content.theology.map((l) => (
            <button class="hb-card hb-lesson" key={l.id} onClick={() => onRead(l.id)}>
              <span class="hb-kicker">Week {l.week} · {l.minutes} min{data.study.marks[`week:${l.week}`]?.status === "done" ? " · done ✓" : ""}</span>
              <span class="hb-note-title">{l.title}</span>
            </button>
          ))}
        </section>
      )}
      {view === "path" && (
        <section>
          {content.path.map((phase) => (
            <details class="hb-phase" key={phase.id} open={phase.weeks.some((w) => current >= w.from && current <= w.to)}>
              <summary><strong>{phase.title}</strong><span>{phase.blurb}</span></summary>
              <ol class="hb-weeks">
                {phase.weeks.map((w) => {
                  const done = doneWeeks.includes(w.from);
                  const here = data.study.current_week >= w.from && data.study.current_week <= w.to;
                  return (
                    <li key={w.from}>
                      <button class={here ? "here" : done ? "done" : ""} onClick={() => { setPicked(w.from); setView("week"); window.scrollTo({ top: 0 }); }}>
                        <span class="hb-wk">{done ? "✓" : w.from === w.to ? w.from : `${w.from}-${w.to}`}</span>
                        <span>{w.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </details>
          ))}
        </section>
      )}
    </>
  );
}
