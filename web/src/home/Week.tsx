// The coach: this week's five beats (drive-time listening, one Bible memory spot, one exam question,
// one thing for a brother, one person to care for), the man's paired brother, and his care log.
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError } from "../api";
import type { Tab } from "./HomeBase";
import { audioSrc, home, minutes, heard, rhythmFor, when, type Content, type HomeData } from "./model";

function useSaver(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setStatus(null);
    try {
      await fn();
      if (ok) setStatus(ok);
      reload();
      return true;
    } catch (failure) {
      setStatus(failure instanceof ApiError ? failure.message : "Couldn't save that. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, status, run };
}

function Check({ done, label, onToggle, disabled }: { done: boolean; label: string; onToggle?: () => void; disabled?: boolean }) {
  const mark = done ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg> : null;
  if (!onToggle) return <span class={done ? "hb-tick on" : "hb-tick"} role="img" aria-label={done ? "Done" : "Not yet"}>{mark}</span>;
  return (
    <button type="button" class={done ? "hb-tick on" : "hb-tick"} aria-pressed={done} aria-label={label} disabled={disabled} onClick={onToggle}>
      {mark}
    </button>
  );
}

export function CareForm({ reload, compact }: { reload: () => void; compact?: boolean }) {
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const { busy, status, run } = useSaver(reload);
  const save = async (e: Event) => {
    e.preventDefault();
    const name = who.trim();
    if (await run(() => home.care(name, note.trim() || undefined), `Logged. Thank you for caring for ${name}.`)) {
      setWho("");
      setNote("");
    }
  };
  return (
    <form class="hb-form hb-care-form" onSubmit={save}>
      <label class="hb-field"><span>Who did you care for? First name or initials</span><input type="text" maxLength={24} autoComplete="off" autoCapitalize="words" placeholder="e.g. Ruth, or J.D." value={who} onInput={(e) => setWho(e.currentTarget.value)} /></label>
      {!compact && <label class="hb-field"><span>A note for you and your pastor (optional)</span><input type="text" maxLength={280} placeholder="e.g. Hospital visit, prayed together" value={note} onInput={(e) => setNote(e.currentTarget.value)} /></label>}
      <button class="hb-btn" disabled={busy || !who.trim()}>{busy ? "Saving…" : "Log it"}</button>
      {status && <p class="hb-status" role="status">{status}</p>}
    </form>
  );
}

export function ThisWeek({ data, content, onRead, go, reload }: { data: HomeData; content: Content; onRead: (id: string) => void; go: (tab: Tab) => void; reload: () => void }) {
  const own = data.me.own;
  const n = data.study.current_week;
  const r = rhythmFor(content, n, data.brother?.first_name ?? null);
  const marks = data.study.marks;
  const { busy, status, run } = useSaver(reload);
  const [reveal, setReveal] = useState(false);
  const beat = (k: string) => marks[`rhythm:${n}-${k}`]?.status === "done";
  const toggle = (k: string) => run(() => home.mark(`rhythm:${n}-${k}`, beat(k) ? "clear" : "done"));
  const locusMark = r.locus ? marks[`locus:${r.locus.locus.id}`]?.status : undefined;
  const answered = !!marks[`answer:${n}`]?.body || !!marks[`oral:${n}`]?.body;
  const cared = data.care.this_week > 0;
  const done = [...r.drives.map((d) => beat(d.key)), locusMark === "known", answered, beat("bro"), cared];
  const count = done.filter(Boolean).length;
  const [caring, setCaring] = useState(false);

  return (
    <section class="hb-card hb-week-plan" aria-labelledby="this-week">
      <p class="hb-kicker">This week · path week {n}</p>
      <h2 id="this-week" class="hb-h2">{count === done.length ? "A full week. Well done." : count === 0 ? `${done.length} small things this week` : `${count} of ${done.length} done this week`}</h2>
      <div class="hb-progress" role="progressbar" aria-label="This week" aria-valuemin={0} aria-valuemax={done.length} aria-valuenow={count}><span style={{ width: `${Math.max(3, (count / done.length) * 100)}%` }} /></div>

      <h3 class="hb-h3">Your 30 minutes on the road</h3>
      <ol class="hb-beats">
        {r.drives.map((d) => (
          <li key={d.key} class="hb-beat">
            <Check done={beat(d.key)} label={`${d.day}: listened`} onToggle={own ? () => toggle(d.key) : undefined} disabled={busy} />
            <div class="hb-beat-body">
              <p class="hb-beat-title">{d.day}</p>
              <p class="hb-muted small">{d.lead}</p>
              {d.clips.map((a) => (
                <div class="hb-clip" key={a.id}>
                  <p class="small"><strong>{a.title}</strong> · {minutes(a.seconds)}</p>
                  <audio controls preload="none" src={audioSrc(a.id)} onPlay={() => heard(a.id, a.title)} onEnded={() => own && !beat(d.key) && a === d.clips[d.clips.length - 1] && toggle(d.key)} aria-label={`Listen: ${a.title}`} />
                </div>
              ))}
              {d.lessonId && <button class="hb-link small" onClick={() => onRead(d.lessonId!)}>Read along</button>}
            </div>
          </li>
        ))}
      </ol>

      <h3 class="hb-h3">In the Word and in the church</h3>
      <ol class="hb-beats">
        {r.locus && (
          <li class="hb-beat">
            <Check done={locusMark === "known"} label="Memory spot known" />
            <div class="hb-beat-body">
              <p class="hb-beat-title">Memory palace: {r.locus.locus.spot}</p>
              <p>{r.locus.locus.prompt}</p>
              {reveal ? (
                <>
                  <p class="hb-answer"><strong>{r.locus.locus.answer}</strong> <span class="hb-muted small">{r.locus.locus.ref}</span></p>
                  <p class="hb-muted small">Picture it: {r.locus.locus.image}.</p>
                  {own && (
                    <div class="hb-row">
                      <button class="hb-btn" disabled={busy} onClick={() => run(() => home.mark(`locus:${r.locus!.locus.id}`, "known"), "Got it. It's in the palace now.")}>Got it</button>
                      <button class="hb-btn ghost" disabled={busy} onClick={() => run(() => home.mark(`locus:${r.locus!.locus.id}`, "again"), "We'll come back to it.")}>Again</button>
                    </div>
                  )}
                </>
              ) : (
                <button class="hb-btn ghost" onClick={() => setReveal(true)}>Show me</button>
              )}
            </div>
          </li>
        )}
        <li class="hb-beat">
          <Check done={answered} label="Exam question answered" />
          <div class="hb-beat-body">
            <p class="hb-beat-title">Practice the exam question</p>
            <p><em>{r.question}</em></p>
            <p class="hb-muted small">Say it out loud in the car first. Then write five sentences.{data.church.call_line ? " Or call the line and say \"practice my exam question\"; it will ask you and save your answer here." : ""}</p>
            <button class="hb-btn ghost" onClick={() => { sessionStorage.setItem("th-study-focus", "answer"); go("study"); }}>{answered ? "See my answer" : "Write my answer"}</button>
          </div>
        </li>
        <li class="hb-beat">
          <Check done={beat("bro")} label="Brotherhood: done" onToggle={own ? () => toggle("bro") : undefined} disabled={busy} />
          <div class="hb-beat-body">
            <p class="hb-beat-title">For a brother</p>
            <p>{r.brotherhood}</p>
          </div>
        </li>
        <li class="hb-beat">
          <Check done={cared} label="Shepherding: logged" />
          <div class="hb-beat-body">
            <p class="hb-beat-title">Shepherd someone</p>
            <p>{r.shepherding}</p>
            {cared && <p class="hb-muted small">You've cared for {data.care.this_week} {data.care.this_week === 1 ? "person" : "people"} this week.</p>}
            {own && (caring ? <CareForm reload={() => { setCaring(false); reload(); }} /> : <button class="hb-btn ghost" onClick={() => setCaring(true)}>{cared ? "Log another" : "I did this"}</button>)}
          </div>
        </li>
      </ol>
      {status && <p class="hb-status" role="status">{status}</p>}
    </section>
  );
}

export function BrotherCard({ data, reload, go, today }: { data: HomeData; reload: () => void; go?: (tab: Tab) => void; today?: boolean }) {
  const own = data.me.own;
  const b = data.brother;
  const { busy, status, run } = useSaver(reload);
  const [cheering, setCheering] = useState(false);
  const [cheer, setCheer] = useState("");
  if (!b) {
    return (
      <section class="hb-card hb-pair" aria-labelledby="your-brother">
        <p class="hb-kicker">Your brother</p>
        <h2 id="your-brother" class="hb-h2">Two by two</h2>
        <p class="hb-muted">Jesus sent them out two by two. Your pastor will pair you with a brother to pray for and check on each week.</p>
      </section>
    );
  }
  const latest = b.latest;
  if (today) {
    return (
      <section class="hb-brother" aria-labelledby="your-brother">
        <p class="hb-kicker">Your brother</p>
        <h2 id="your-brother" class="hb-h2">{b.first_name} {b.last_name}</h2>
        {latest ? <p class="hb-brother-words">“{latest.body}”</p> : <p class="hb-muted">No requests from {b.first_name} yet. Ask him how you can pray.</p>}
        {own && !cheering && (
          <div class="hb-row">
            {latest?.kind === "prayer" && (
              <button class="hb-btn" disabled={busy} aria-pressed={latest.i_prayed} onClick={() => run(() => home.pray(latest.id, !latest.i_prayed), latest.i_prayed ? undefined : `${b.first_name} will see that you're praying.`)}>
                {latest.i_prayed ? "✓ I'm praying" : "I'm praying"}
              </button>
            )}
            <button class={latest?.kind === "prayer" ? "hb-btn ghost" : "hb-btn"} onClick={() => { setCheer(`Cheering you on this week, ${b.first_name}.`); setCheering(true); }}>Send a cheer</button>
          </div>
        )}
        {own && cheering && (
          <form class="hb-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => home.post("cheer", cheer.trim(), b.person_id, false), `Sent. ${b.first_name} will see it on his page.`)) setCheering(false); }}>
            <label class="hb-field"><span>Your cheer (the brothers will see it)</span><textarea rows={2} maxLength={1000} value={cheer} onInput={(e) => setCheer(e.currentTarget.value)} /></label>
            <div class="hb-row">
              <button class="hb-btn" disabled={busy || !cheer.trim()}>Send cheer</button>
              <button type="button" class="hb-btn ghost" onClick={() => setCheering(false)}>Cancel</button>
            </div>
          </form>
        )}
        {status && <p class="hb-status" role="status">{status}</p>}
      </section>
    );
  }
  return (
    <section class="hb-card hb-pair" aria-labelledby="your-brother">
      <p class="hb-kicker">Your brother this season</p>
      <h2 id="your-brother" class="hb-h2">{b.first_name} {b.last_name}</h2>
      {latest ? (
        <p class="hb-reply"><span>{latest.kind === "prayer" ? "His latest prayer request" : "His latest win"} · {when(latest.created_at)}</span>{latest.body}</p>
      ) : (
        <p class="hb-muted">No requests from {b.first_name} yet. Ask him how you can pray.</p>
      )}
      {own && (
        <div class="hb-row">
          {latest?.kind === "prayer" && (
            <button class={latest.i_prayed ? "hb-btn ghost" : "hb-btn"} disabled={busy} aria-pressed={latest.i_prayed} onClick={() => run(() => home.pray(latest.id, !latest.i_prayed), latest.i_prayed ? undefined : `${b.first_name} will see that you're praying.`)}>
              {latest.i_prayed ? "✓ I'm praying" : "I'm praying"}
            </button>
          )}
          {!cheering && <button class={latest?.kind === "prayer" ? "hb-btn ghost" : "hb-btn"} onClick={() => { setCheer(`Cheering you on this week, ${b.first_name}.`); setCheering(true); }}>Cheer {b.first_name}</button>}
        </div>
      )}
      {own && cheering && (
        <form class="hb-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => home.post("cheer", cheer.trim(), b.person_id, false), `Sent. ${b.first_name} will see it on his page.`)) setCheering(false); }}>
          <label class="hb-field"><span>Your cheer (the brothers will see it)</span><textarea rows={2} maxLength={1000} value={cheer} onInput={(e) => setCheer(e.currentTarget.value)} /></label>
          <div class="hb-row">
            <button class="hb-btn" disabled={busy || !cheer.trim()}>Send cheer</button>
            <button type="button" class="hb-btn ghost" onClick={() => setCheering(false)}>Cancel</button>
          </div>
        </form>
      )}
      {status && <p class="hb-status" role="status">{status}</p>}
    </section>
  );
}

export function CareLog({ data, reload }: { data: HomeData; reload: () => void }) {
  const own = data.me.own;
  const { busy, status, run } = useSaver(reload);
  return (
    <section class="hb-card" aria-labelledby="care-log">
      <p class="hb-kicker">Shepherding log · private to you and your pastor</p>
      <h2 id="care-log" class="hb-h2">Who did you care for?</h2>
      <p class="hb-muted small">Ten seconds. A first name or initials is plenty. Only you and your pastor can see this. It isn't a score; it's a way to remember the people God put in front of you.</p>
      <ul class="hb-care-weeks" aria-label="The last four weeks">
        {data.care.weeks.map((c, i) => <li key={i}><strong>{c}</strong><span>{i === 0 ? "this week" : i === 1 ? "last week" : `${i} weeks ago`}</span></li>)}
      </ul>
      {own && <CareForm reload={reload} />}
      {data.care.entries.length > 0 && (
        <details class="hb-done-list">
          <summary>Recent ({data.care.entries.length})</summary>
          <ul class="hb-care-list">
            {data.care.entries.map((c) => (
              <li key={c.id}>
                <span><strong>{c.who}</strong>{c.note ? ` · ${c.note}` : ""} <span class="hb-muted small">{when(`${c.day}T18:00:00Z`)}</span></span>
                {own && <button class="hb-link small" disabled={busy} onClick={() => run(() => home.uncare(c.id))} aria-label={`Remove ${c.who}`}>Remove</button>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {status && <p class="hb-status" role="status">{status}</p>}
    </section>
  );
}

// ---------- Today, v1: one featured drive, a compact checklist, the brother card ----------

const DAY_ORDER = ["mon", "wed", "fri"] as const;
const SHORT: Record<string, string> = { mon: "Mon", wed: "Wed", fri: "Fri" };

/** Mon, Wed or Fri: today's drive, else the next one, else (past Friday) the last one. */
export function featuredDay(now = new Date()): "mon" | "wed" | "fri" {
  const day = now.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Chicago" });
  return day === "Mon" ? "mon" : day === "Tue" || day === "Wed" ? "wed" : "fri";
}

const clock = (seconds: number) => {
  const t = Math.max(0, Math.floor(seconds));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

function usePlayer(clips: { id: string; title: string }[], onFinished: () => void) {
  const refs = useRef<(HTMLAudioElement | null)[]>([]);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState(0);
  useEffect(() => {
    refs.current.forEach((a) => a?.pause());
    setPlaying(false);
    setAt(0);
    setPos(0);
  }, [clips.map((c) => c.id).join(",")]);
  const toggle = () => {
    const audio = refs.current[at];
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };
  const bind = (i: number) => ({
    ref: (el: HTMLAudioElement | null) => {
      refs.current[i] = el;
    },
    onPlay: () => {
      setAt(i);
      setPlaying(true);
      heard(clips[i]!.id, clips[i]!.title);
    },
    onPause: () => setPlaying(false),
    onTimeUpdate: (e: Event) => setPos((e.currentTarget as HTMLAudioElement).currentTime),
    onEnded: () => {
      const next = refs.current[i + 1];
      setPos(0);
      if (next) {
        setAt(i + 1);
        next.play().catch(() => setPlaying(false));
      } else {
        setPlaying(false);
        setAt(0);
        onFinished();
      }
    },
  });
  return { playing, toggle, bind, at, pos };
}

export function DriveCard({ data, content, onRead, reload }: { data: HomeData; content: Content; onRead: (id: string) => void; reload: () => void }) {
  const own = data.me.own;
  const n = data.study.current_week;
  const r = rhythmFor(content, n, data.brother?.first_name ?? null);
  const marks = data.study.marks;
  const { run } = useSaver(reload);
  const today = featuredDay();
  const isDriveDay = ["Mon", "Wed", "Fri"].includes(new Date().toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Chicago" }));
  const [picked, setPicked] = useState<"mon" | "wed" | "fri">(today);
  const d = r.drives.find((x) => x.key === picked) ?? r.drives[0]!;
  const done = (k: string) => marks[`rhythm:${n}-${k}`]?.status === "done";
  const finished = r.drives.filter((x) => done(x.key)).length;
  const total = d.clips.reduce((s, c) => s + c.seconds, 0);
  const { playing, toggle, bind, at, pos } = usePlayer(d.clips, () => {
    if (own && !done(d.key)) run(() => home.mark(`rhythm:${n}-${d.key}`, "done"));
  });
  const name = `${d.day}'s drive`;
  // Where he is in the whole drive, across its clips (Nov 27 QA: the bar under Play only counts drives done).
  const elapsed = Math.min(total, d.clips.slice(0, at).reduce((sum, c) => sum + c.seconds, 0) + pos);
  const started = playing || elapsed > 0;
  return (
    <section class="hb-drive" aria-labelledby="drive-title">
      <p class="hb-kicker">{d.day} · Your 30 minutes on the road</p>
      <div class="hb-drive-head">
        <div class="hb-drive-copy">
          <h2 id="drive-title" aria-label={`${d.day}: ${d.lead}`} title={`${d.day}: ${d.lead}`}><span class="hb-drive-title">{d.lead}</span></h2>
          <p class="hb-drive-meta">{d.clips.length} {d.clips.length === 1 ? "clip" : "clips"} · {minutes(total)}</p>
        </div>
        {d.clips.length > 0 && (
          <button type="button" class="hb-play" aria-label={`${playing ? "Pause" : "Play"} ${name}`} onClick={toggle}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5.5v13l11-6.5z" />}</svg>
          </button>
        )}
      </div>
      {started && total > 0 && (
        <div class="hb-drive-now">
          <div class="hb-drive-playbar" role="progressbar" aria-label={`${name}: listened`} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(elapsed)} aria-valuetext={`${clock(elapsed)} of ${clock(total)}`}>
            <span style={{ width: `${(elapsed / total) * 100}%` }} />
          </div>
          <p class="hb-drive-time"><span>{clock(elapsed)}</span><span>{d.clips.length > 1 ? `Clip ${at + 1} of ${d.clips.length} · ` : ""}{clock(total)}</span></p>
        </div>
      )}
      {d.clips.map((a, i) => (
        <audio key={a.id} class="hb-sr-audio" preload="none" src={audioSrc(a.id)} aria-label={`Listen: ${a.title}`} {...bind(i)} />
      ))}
      <div class="hb-drive-progress" role="progressbar" aria-label="Drives this week" aria-valuemin={0} aria-valuemax={3} aria-valuenow={finished}>
        <span style={{ width: `${(finished / 3) * 100}%` }} />
      </div>
      {d.lessonId && <button type="button" class="hb-drive-read" onClick={() => onRead(d.lessonId!)}>Read along</button>}
      <div class="hb-days" role="group" aria-label="This week's drives">
        {DAY_ORDER.map((k) => {
          const isOn = k === picked;
          const state = done(k) ? "✓ Done" : k === today ? (isDriveDay ? "Today" : "Up next") : DAY_ORDER.indexOf(k) < DAY_ORDER.indexOf(today) ? "Not yet" : "Upcoming";
          return (
            <button type="button" key={k} class={isOn ? "hb-day on" : "hb-day"} aria-pressed={isOn} aria-current={k === today && isDriveDay ? "date" : undefined} onClick={() => setPicked(k)}>
              <strong>{SHORT[k]}</strong>
              <span>{state}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function SmallThings({ data, content, go, reload }: { data: HomeData; content: Content; go: (tab: Tab) => void; reload: () => void }) {
  const own = data.me.own;
  const n = data.study.current_week;
  const r = rhythmFor(content, n, data.brother?.first_name ?? null);
  const marks = data.study.marks;
  const { busy, status, run } = useSaver(reload);
  const beat = (k: string) => marks[`rhythm:${n}-${k}`]?.status === "done";
  const toggle = (k: string) => run(() => home.mark(`rhythm:${n}-${k}`, beat(k) ? "clear" : "done"));
  const locusMark = r.locus ? marks[`locus:${r.locus.locus.id}`]?.status : undefined;
  const answered = !!marks[`answer:${n}`]?.body || !!marks[`oral:${n}`]?.body;
  const cared = data.care.this_week > 0;
  const done = [...r.drives.map((d) => beat(d.key)), locusMark === "known", answered, beat("bro"), cared];
  const count = done.filter(Boolean).length;
  const [caring, setCaring] = useState(false);
  const heading = count === done.length ? "A full week. Well done." : `${count} of ${done.length} small things this week`;
  return (
    <section class="hb-things" aria-labelledby="small-things">
      <h2 id="small-things" class="hb-h2">{heading}</h2>
      <div class="hb-bar" role="progressbar" aria-label="This week" aria-valuemin={0} aria-valuemax={done.length} aria-valuenow={count}><span style={{ width: `${(count / done.length) * 100}%` }} /></div>
      <p class="hb-helper">Drives tick themselves when you finish them.</p>
      <ol class="hb-list">
        {r.drives.map((d) => (
          <li key={d.key}>
            <Check done={beat(d.key)} label={`${d.day} drive: ${beat(d.key) ? "done" : "not yet"}`} onToggle={own ? () => toggle(d.key) : undefined} disabled={busy} />
            <span class="hb-list-label">{d.day} drive</span>
          </li>
        ))}
        <li>
          <Check done={locusMark === "known"} label="Memory spot known" />
          <span class="hb-list-label">Memory palace spot</span>
        </li>
        <li>
          <Check done={answered} label="Exam question answered" />
          <span class="hb-list-label">Exam question</span>
          <button type="button" class="hb-list-act" onClick={() => { sessionStorage.setItem("th-study-focus", "answer"); go("study"); }}>{answered ? "See my answer" : "Write my answer"}</button>
        </li>
        <li>
          <Check done={beat("bro")} label={`For a brother: ${beat("bro") ? "done" : "not yet"}`} onToggle={own ? () => toggle("bro") : undefined} disabled={busy} />
          <span class="hb-list-label">For a brother</span>
        </li>
        <li>
          <Check done={cared} label="Shepherding: logged" />
          <span class="hb-list-label">Shepherd someone</span>
          {own && !caring && <button type="button" class="hb-btn hb-list-btn" onClick={() => setCaring(true)}>{cared ? "Log another" : "I did this"}</button>}
        </li>
      </ol>
      {own && caring && <CareForm compact reload={() => { setCaring(false); reload(); }} />}
      {status && <p class="hb-status" role="status">{status}</p>}
    </section>
  );
}
