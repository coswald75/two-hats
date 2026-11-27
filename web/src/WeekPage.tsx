// The board's This Week, design v1: what needs the pastor, three numbers, what's gone out with each
// man's tick, the week's calendar (Google and Planning Center), and the call line announcement in the
// side column.
import { TYPE_LABEL } from "@two-hats/shared/ui/views";
import type { BoardData } from "@two-hats/shared/types";
import { useEffect, useState } from "preact/hooks";
import { CallLine } from "./CallLine";
import { weekCalendar, type WeekCalendar } from "./api";
import "./board-v1.css";
import { ManAvatar } from "./Brand";

const dueDay = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));

export function NeedsYou({ board, go }: { board: BoardData; go: (path: string) => void }) {
  const n = board.stats.drafts;
  if (n <= 0) return null;
  return (
    <section class="wk-needs" aria-label="Needs you">
      <div>
        <p class="wk-needs-kicker">Needs you</p>
        <p class="wk-needs-line">{n === 1 ? "1 draft is waiting for your approval" : `${n} drafts are waiting for your approval`}</p>
      </div>
      <a class="wk-needs-btn" href="/drafts" onClick={(e) => { e.preventDefault(); go("/drafts"); }}>{n === 1 ? "Review draft" : "Review drafts"}</a>
    </section>
  );
}

export function WeekStats({ board }: { board: BoardData }) {
  const { items, done, assigned, drafts } = board.stats;
  const stat = (value: string | number, label: string) => <div class="stat"><span class="stat-value">{value}</span><span class="stat-label">{label}</span></div>;
  return (
    <div class="stats wk-stats">
      {stat(items, items === 1 ? "item this week" : "items this week")}
      {stat(`${done} of ${assigned}`, "done")}
      {stat(drafts, drafts === 1 ? "draft waiting" : "drafts waiting")}
    </div>
  );
}

const TAG: Record<string, [string, string]> = { ical: ["Calendar", "b"], "google-calendar": ["Google", "g"], "planning-center": ["Planning Center", "p"] };
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/** The week's events from the church's connected calendars. Loads after the board, so items come first. */
export function CalendarWeek({ weekOf, go }: { weekOf: string; go: (path: string) => void }) {
  const [cal, setCal] = useState<WeekCalendar | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    weekCalendar(weekOf).then((c) => live && setCal(c)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [weekOf]);
  const toConnectors = (e: Event) => { e.preventDefault(); go("/connectors"); };
  const ok = cal?.sources.filter((s) => s.status === "ok") ?? [];
  const names = ok.map((s) => s.name).join(" and ");
  return (
    <section class="cal" aria-labelledby="cal-h">
      <div class="cal-head">
        <h2 id="cal-h" class="wk-h2">On the calendar</h2>
        {cal && ok.length > 0 && <span class="cal-src">{cal.sample ? `Sample events · ${names}` : `${names} · updated ${clock(cal.updated_at)}`}</span>}
      </div>
      {!cal && !failed && <p class="cal-quiet">Checking the calendars…</p>}
      {failed && <p class="cal-quiet">Couldn't load the calendars just now.</p>}
      {cal && cal.sources.length === 0 && (
        <p class="cal-quiet">Connect a calendar link, Google Calendar, or Planning Center to see the week's events here. <a href="/connectors" onClick={toConnectors}>Connect a calendar</a></p>
      )}
      {cal?.sources.filter((s) => s.status === "reconnect").map((s) => (
        <p class="cal-quiet" key={s.provider}>{s.name} needs reconnecting. <a href="/connectors" onClick={toConnectors}>Reconnect</a></p>
      ))}
      {cal && ok.length > 0 && (
        <ul class="cal-days">
          {cal.days.map((d) => (
            <li class={d.date === cal.today ? "cal-day today" : d.date < cal.today ? "cal-day past" : "cal-day"} key={d.date}>
              <p class="cal-date">{d.label}{d.date === cal.today && <small>Today</small>}</p>
              {d.events.length === 0 ? (
                <p class="cal-none">Nothing scheduled</p>
              ) : (
                <ul class="cal-ev">
                  {d.events.map((e, i) => (
                    <li key={i}>
                      <span class="cal-time">{e.time ?? "All day"}</span>
                      <span class="cal-title">{e.title}</span>
                      <span class="cal-tags">{e.sources.map((p) => <span class={`tag ${TAG[p]?.[1] ?? ""}`} key={p}>{TAG[p]?.[0] ?? p}</span>)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WeekPage({ board, go, photos = {} }: { board: BoardData; go: (path: string) => void; photos?: Record<string, string> }) {
  const tz = board.church.timezone;
  return (
    <>
      <NeedsYou board={board} go={go} />
      <WeekStats board={board} />
      <div class="wk-grid">
        <section aria-labelledby="gone-out">
          <h2 id="gone-out" class="wk-h2">What's gone out</h2>
          {board.this_week.length === 0 ? (
            <p class="empty">No items this week yet. Approve a draft and it shows up here.</p>
          ) : (
            <ul class="wk-items">
              {board.this_week.map((item) => {
                const finished = item.progress.filter((p) => p.done).length;
                return (
                  <li class="wk-item" key={item.id}>
                    <p class="wk-kicker">{TYPE_LABEL[item.type]}{item.approved_by ? ` · Approved by ${item.approved_by}` : ""}</p>
                    <h3>{item.title}</h3>
                    <p class="wk-meta">{[item.audience_label, item.due_at ? `Due ${dueDay(item.due_at, tz)}` : item.approved_at ? `Sent ${dueDay(item.approved_at, tz)}` : null].filter(Boolean).join(" · ")}</p>
                    {item.progress.length > 0 && (
                      <div class="wk-men">
                        <ul aria-label="Who has done it">
                          {item.progress.map((p) => (
                            <li key={p.person_id} title={p.name}>
                              <span class={p.done ? "wk-tick on" : "wk-tick"} role="img" aria-label={`${p.name}: ${p.done ? "done" : p.seen ? "seen" : "not yet seen"}`}>
                                {p.done && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>}
                              </span>
                              <ManAvatar name={p.name} photo={photos[p.person_id]} size={20} />
                              <span aria-hidden="true">{p.name.split(" ")[0]}</span>
                            </li>
                          ))}
                        </ul>
                        <p class="wk-count">{finished} of {item.progress.length} done</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <CalendarWeek weekOf={board.week_of} go={go} />
        </section>
        <aside class="wk-side" aria-label="This week's side notes">
          <CallLine />
        </aside>
      </div>
    </>
  );
}
