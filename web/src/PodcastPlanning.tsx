// The leader's Podcast Planning page, after Chris's mockup (Nov 24): one row per week with Monday,
// Wednesday and Friday; his greeting, Aristoi's premade content, the dates and prayer requests, and his
// farewell; and a Ship it button per day on the far right. Nothing here is public: a shipped episode
// goes only to the team's private feed.
import { useEffect, useState } from "preact/hooks";
import { ApiError, connectorApi, podcastApi, type ConnectorView, type PodcastDay, type PodcastDayKey, type PodcastPlan, type PodcastWeek } from "./api";
import "./podcast-planning.css";

const DAY_NAME: Record<PodcastDayKey, string> = { mon: "Monday", wed: "Wednesday", fri: "Friday" };
const short = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
const mins = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

type Field = "greeting" | "notes" | "farewell";

function TextCell({ week, field, label, hint, placeholder, onSaved, importers }: { week: PodcastWeek; field: Field; label: string; hint?: preact.ComponentChildren; placeholder: string; onSaved: (value: string) => void; importers?: ConnectorView[] }) {
  const [value, setValue] = useState(week[field]);
  const [status, setStatus] = useState<string | null>(null);
  const [found, setFound] = useState<{ name: string; text: string; count: number } | null>(null);
  useEffect(() => setValue(week[field]), [week.week_start, week[field]]);
  const save = async (next = value) => {
    if (next === week[field]) return;
    setStatus("Saving…");
    try {
      await podcastApi.save(week.week_start, field, next);
      onSaved(next);
      setStatus("Saved");
    } catch (error) {
      setStatus(error instanceof ApiError ? error.message : "Couldn't save. Try again.");
    }
  };
  const put = (next: string) => {
    setValue(next);
    setFound(null);
    save(next);
  };
  const importFrom = async (c: ConnectorView) => {
    setStatus(`Looking in ${c.name}…`);
    try {
      const { lines, note } = await connectorApi.events(c.provider, week.week_start);
      if (!lines.length) return setStatus(`No events that week in ${c.name}.${note ? ` ${note}` : ""}`);
      const text = lines.join("\n");
      setStatus(note);
      // Never write over what he typed without asking.
      if (!value.trim()) put(text);
      else setFound({ name: c.name, text, count: lines.length });
    } catch (error) {
      setStatus(error instanceof ApiError ? error.message : "Couldn't import. Try again.");
    }
  };
  const id = `pp-${field}-${week.week_start}`;
  return (
    <div class={`pp-cell pp-${field}`}>
      <label class="pp-label" for={id}>{label}</label>
      <textarea id={id} maxLength={4000} rows={6} value={value} placeholder={placeholder} onInput={(e) => { setValue(e.currentTarget.value); setStatus(null); }} onBlur={() => save()} />
      {importers && importers.length > 0 && (
        <div class="pp-import">
          {importers.map((c) => <button class="quiet pp-import-btn" key={c.provider} onClick={() => importFrom(c)}>Import from {c.name}</button>)}
        </div>
      )}
      {found && (
        <div class="pp-confirm" role="group" aria-label="Add the imported events?">
          <p>Found {found.count} event{found.count === 1 ? "" : "s"} in {found.name}. You've already typed something here.</p>
          <button class="pp-ship-btn" onClick={() => put(`${value.trimEnd()}\n${found.text}`.slice(0, 4000))}>Add below what I typed</button>
          <button class="quiet" onClick={() => put(found.text)}>Replace what I typed</button>
          <button class="text-link" onClick={() => setFound(null)}>Cancel</button>
        </div>
      )}
      {hint && <p class="pp-hint">{hint}</p>}
      <p class="pp-status" role="status">{status ?? ""}</p>
    </div>
  );
}

function AristoiDay({ day }: { day: PodcastDay }) {
  const a = day.aristoi;
  if (!a) {
    return (
      <div class="pp-aristoi-day">
        <p class="pp-day-tag">{DAY_NAME[day.day].slice(0, 3)}</p>
        <p class="pp-subject muted">Not ready yet: no Aristoi episode for this day.</p>
      </div>
    );
  }
  return (
    <div class={a.needs_new.length ? "pp-aristoi-day gaps" : "pp-aristoi-day ready"}>
      <p class="pp-day-tag">{DAY_NAME[day.day].slice(0, 3)} · Week {a.week}{a.episode}{a.seasonal_note ? ` · ${a.seasonal_note}` : ""}</p>
      <p class="pp-subject">{a.week_theme}</p>
      <p class="pp-summary">{a.summary}</p>
      {a.sources.length > 0 && <ul class="pp-sources">{a.sources.map((s) => <li key={s}>{s}</li>)}</ul>}
      <p class="pp-time"><strong>{a.gap_to_30}</strong> left for your greeting, calendar and farewell ({a.placed_length} premade)</p>
      {a.needs_new.length > 0 && <p class="pp-needs">You cover: {a.needs_new.join(", ")}</p>}
    </div>
  );
}

function ShipButton({ week, day, onShipped }: { week: PodcastWeek; day: PodcastDay; onShipped: (shipped: NonNullable<PodcastDay["shipped"]>) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = DAY_NAME[day.day];
  const missing = !week.greeting.trim() || !week.farewell.trim();
  const reason = day.blocked ?? (missing ? "Write this week's greeting and farewell first." : null);
  const warn = day.warning;
  const ship = async () => {
    setBusy(true);
    setError(null);
    try {
      const { shipped } = await podcastApi.ship(week.week_start, day.day);
      onShipped(shipped);
      setConfirming(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't ship. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="pp-ship">
      <p class="pp-day-tag">{name.slice(0, 3)}, {short(day.date)}</p>
      {!confirming && (
        <button class="pp-ship-btn" disabled={!!reason} aria-describedby={reason ? `why-${week.week_start}-${day.day}` : undefined} onClick={() => setConfirming(true)} aria-label={`${day.shipped ? "Re-ship" : "Ship it"}: ${name}, ${short(day.date)}`}>
          {day.shipped ? "Re-ship" : "Ship it"}
        </button>
      )}
      {confirming && (
        <div class="pp-confirm" role="group" aria-label={`Ship ${name}?`}>
          <p>Voice your greeting, dates and prayer requests, and farewell around {name}'s premade audio, and add it to the men's private feed{day.shipped ? ", replacing the one shipped before" : ""}?</p>
          {warn && <p class="pp-warn"><strong>Heads up:</strong> {warn}</p>}
          <button class="pp-ship-btn" disabled={busy} onClick={ship}>{busy ? "Shipping… (about a minute)" : `Ship ${name} now`}</button>
          <button class="text-link" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      )}
      {day.shipped && <p class="pp-shipped">Shipped {stamp(day.shipped.at)} · {mins(day.shipped.seconds)}</p>}
      {!reason && warn && !confirming && <p class="pp-warn-small">{warn}</p>}
      {reason && <p class="pp-why" id={`why-${week.week_start}-${day.day}`}>{reason}</p>}
      {error && <p class="error" role="alert">{error}</p>}
    </div>
  );
}

function WeekRow({ week, onChange, importers }: { week: PodcastWeek; onChange: (week: PodcastWeek) => void; importers: ConnectorView[] }) {
  const set = (field: Field) => (value: string) => onChange({ ...week, [field]: value });
  return (
    <section class="pp-row" aria-label={`Week of ${short(week.week_start)}`}>
      <div class="pp-cell pp-days">
        <p class="pp-week">Week of {short(week.week_start)}</p>
        {week.days[0]?.aristoi && <p class="pp-path">Week {week.days[0].aristoi.week}</p>}
        <ul>{week.days.map((d) => <li key={d.day}>{DAY_NAME[d.day]}, {short(d.date)}</li>)}</ul>
      </div>
      <TextCell week={week} field="greeting" label="Your weekly greeting" placeholder="Good morning, men. ..." onSaved={set("greeting")} />
      {week.days.map((d, i) => (
        <div class="pp-cell pp-aristoi" style={{ gridRow: i + 1 }} key={`a-${d.day}`}>
          {i === 0 && <p class="pp-label">Premade Aristoi content</p>}
          <AristoiDay day={d} />
        </div>
      ))}
      <TextCell
        week={week}
        field="notes"
        label="Dates, prayer requests, etc."
        importers={importers}
        hint={importers.length ? "This goes only into the men's private episode." : <>Connect Google Calendar or Planning Center on <a href="/connectors">Connectors</a> to import the week's events. Type them here for now. This goes only into the men's private episode.</>}
        placeholder="Elders meeting Thursday 7 PM. Pray for ..."
        onSaved={set("notes")}
      />
      <TextCell week={week} field="farewell" label="Your weekly farewell" placeholder="See you Sunday. ..." onSaved={set("farewell")} />
      {week.days.map((d, i) => (
        <div class="pp-cell pp-ships" style={{ gridRow: i + 1 }} key={`s-${d.day}`}>
          {i === 0 && <p class="pp-label">Ship it</p>}
          <ShipButton week={week} day={d} onShipped={(shipped) => onChange({ ...week, days: week.days.map((x) => (x.day === d.day ? { ...x, shipped } : x)) })} />
        </div>
      ))}
    </section>
  );
}

/** Calls back with false when the team pages aren't set up here, so the board can show the sample planner instead. */
export function PodcastPlanning({ onUnavailable }: { onUnavailable: () => void }) {
  const [plan, setPlan] = useState<PodcastPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importers, setImporters] = useState<ConnectorView[]>([]);
  useEffect(() => {
    connectorApi.list().then((r) => setImporters(r.connectors.filter((c) => c.status === "connected")), () => setImporters([]));
  }, []);
  const load = async (from?: string) => {
    setError(null);
    try {
      const next = await podcastApi.plan(from);
      if (!next.available) return onUnavailable();
      setPlan(next);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return onUnavailable();
      setError(e instanceof ApiError ? e.message : "Couldn't load the plan.");
    }
  };
  useEffect(() => {
    load();
  }, []);
  return (
    <div class="pp">
      <header class="pp-head">
        <h1>Podcast Planning</h1>
        <p class="intro">Three drives a week. Write your greeting, the week's dates and prayer requests, and your farewell; Aristoi's premade segments go in the middle. Ship it builds that day's episode for the men's private feed.</p>
      </header>
      {error && <p class="error" role="alert">{error}</p>}
      {!plan && !error && <div class="loading" aria-busy="true"><div class="skeleton line" /></div>}
      {plan && (
        <>
          <div class="pp-bar">
            <button class="quiet" onClick={() => load(plan.prev)}>‹ Earlier weeks</button>
            <button class="quiet" onClick={() => load()}>This week</button>
            <button class="quiet" onClick={() => load(plan.next)}>Later weeks ›</button>
          </div>
          {!plan.voicing_ready && <p class="hint" role="status">Ship it is off until voicing is connected (an ElevenLabs key on the site). Everything you write here is saved.</p>}
          <div class="pp-table">
            <div class="pp-headers" aria-hidden="true">
              <span>Days</span>
              <span>Your weekly greeting</span>
              <span>Premade Aristoi content</span>
              <span>Dates, prayer requests, etc.</span>
              <span>Your weekly farewell</span>
              <span>Ship it</span>
            </div>
            {plan.weeks.map((w) => (
              <WeekRow key={w.week_start} week={w} importers={importers} onChange={(next) => setPlan({ ...plan, weeks: plan.weeks.map((x) => (x.week_start === next.week_start ? next : x)) })} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
