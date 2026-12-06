// The leader's Podcast Planning page, design v1 (approved Nov 24): one week at a time, picked from week
// tabs. His greeting, the dates and prayer requests, and his farewell across the top; then a card per
// drive (Monday, Wednesday, Friday) with the premade series, his time budget and Ship it.
// Nothing here is public: a shipped episode goes only to the team's private feed.
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, api, appleLink, connectorApi, feedApi, overcastLink, podcastApi, testFeedApi, type OwnerTestFeed, type TeamFeed, type ConnectorView, type PodcastDay, type PodcastDayKey, type PodcastPlan, type PodcastWeek } from "./api";
import { EpisodeBuilder } from "./EpisodeBuilder";
import "./podcast-planning.css";

const DAY_NAME: Record<PodcastDayKey, string> = { mon: "Monday", wed: "Wednesday", fri: "Friday" };
const short = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
const mins = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
const secondsOf = (mmss: string) => {
  const [m, s] = mmss.split(":").map(Number);
  return (m || 0) * 60 + (s || 0);
};
const titleCase = (slot: string) => slot.replace(/\b\w/g, (c) => c.toUpperCase());

type Field = "greeting" | "notes" | "farewell";

function TextCell({ week, field, label, helper, hint, placeholder, onSaved, importers }: { week: PodcastWeek; field: Field; label: string; helper?: string; hint?: preact.ComponentChildren; placeholder: string; onSaved: (value: string) => void; importers?: ConnectorView[] }) {
  const [value, setValue] = useState(week[field]);
  const [status, setStatus] = useState<string | null>(null);
  const [found, setFound] = useState<{ name: string; text: string; count: number } | null>(null);
  const saveGen = useRef(0);
  const saveChain = useRef(Promise.resolve());
  useEffect(() => setValue(week[field]), [week.week_start, week[field]]);
  const save = (next = value) => {
    if (next === week[field]) return;
    const gen = ++saveGen.current;
    setStatus("Saving…");
    saveChain.current = saveChain.current.then(async () => {
      if (gen !== saveGen.current) return;
      try {
        await podcastApi.save(week.week_start, field, next);
        if (gen !== saveGen.current) return;
        onSaved(next);
        setStatus("Saved");
      } catch (error) {
        if (gen !== saveGen.current) return;
        setStatus(error instanceof ApiError ? error.message : "Couldn't save. Try again.");
      }
    });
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
      {helper && <p class="pp-helper">{helper}</p>}
      <textarea id={id} maxLength={4000} rows={4} value={value} placeholder={placeholder} onInput={(e) => { setValue(e.currentTarget.value); setStatus(null); }} onBlur={() => save()} />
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

function DayCard({ week, day, voicing, onShipped }: { week: PodcastWeek; day: PodcastDay; voicing: boolean; onShipped: (shipped: NonNullable<PodcastDay["shipped"]>) => void }) {
  const a = day.aristoi;
  const name = DAY_NAME[day.day];
  const waiting = a && a.pieces_on_site < a.pieces;
  const recorded = a ? a.segments.filter((s) => s.recorded) : [];
  const open = a ? a.segments.filter((s) => !s.recorded) : [];
  const premade = a ? secondsOf(a.placed_length) : 0;
  return (
    <article class="pp-day" aria-label={`${name}, ${short(day.date)}`}>
      <div class="pp-day-top">
        <div>
          <p class="pp-dayname">{name}</p>
          <p class="pp-date">{short(day.date)}{a ? ` · Week ${a.week}${a.episode}` : ""}</p>
        </div>
        {a && (waiting
          ? <span class="pp-pill waiting">Waiting on series audio ({a.pieces_on_site} of {a.pieces})</span>
          : <span class="pp-pill ready">{voicing ? "Ready to ship" : "Script ready"}</span>)}
      </div>
      {!a ? (
        <p class="pp-none" id={`why-${week.week_start}-${day.day}`}>Not ready yet: no premade episode for this day.</p>
      ) : (
        <>
          <h3 class="pp-theme">{a.week_theme}</h3>
          <p class="pp-label">This week's series</p>
          <ul class="pp-chips">
            {recorded.map((s) => <li key={s.segment_id} class="pp-chip">{titleCase(s.slot)}</li>)}
            {open.map((s) => <li key={s.segment_id} class="pp-chip mute">{titleCase(s.slot)}</li>)}
            {waiting && <li class="pp-chip mute">{a.pieces - a.pieces_on_site} more awaiting audio</li>}
          </ul>
          <p class="pp-budget"><strong>Your part: {a.gap_to_30} of 30:00</strong> · {a.placed_length} premade</p>
          <div class="pp-meter" role="progressbar" aria-label={`${name}'s episode: premade time`} aria-valuemin={0} aria-valuemax={1800} aria-valuenow={Math.min(1800, premade)} aria-valuetext={`${a.placed_length} premade of 30:00`}>
            <span style={{ width: `${Math.min(100, (premade / 1800) * 100)}%` }} />
          </div>
        </>
      )}
      <p class="pp-hint">Publishes this day's episode to the men's private feed.</p>
      <ShipButton week={week} day={day} voicing={voicing} onShipped={onShipped} />
      {a?.summary && (
        <details class="pp-notes-more">
          <summary>Show episode notes</summary>
          <p>{a.summary}</p>
          {a.seasonal_note && <p>{a.seasonal_note}</p>}
          {a.sources.length > 0 && <ul>{a.sources.map((x) => <li key={x}>{x}</li>)}</ul>}
        </details>
      )}
    </article>
  );
}

function ShipButton({ week, day, voicing, onShipped }: { week: PodcastWeek; day: PodcastDay; voicing: boolean; onShipped: (shipped: NonNullable<PodcastDay["shipped"]>) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = DAY_NAME[day.day];
  const missing = !week.greeting.trim() || !week.farewell.trim();
  const a = day.aristoi;
  // One reason, the first thing in the way. No episode is said on the card itself, so nothing repeats here.
  const reason = !a
    ? day.blocked ?? "No premade episode for this day."
    : a.pieces_on_site < a.pieces
      ? "Waiting on this week's audio. It isn't on the site yet."
      : missing
        ? "Write this week's greeting and farewell first."
        : !voicing
          ? "Needs voicing"
          : day.blocked;
  const locked = !!reason;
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
  const label = `${day.shipped ? "Re-ship" : "Ship it"}: ${name}, ${short(day.date)}`;
  const why = `why-${week.week_start}-${day.day}`;
  return (
    <div class="pp-ship">
      {!confirming && (
        <button
          class={locked ? "pp-ship-btn locked" : "pp-ship-btn"}
          aria-disabled={locked ? "true" : undefined}
          aria-describedby={locked ? why : undefined}
          onClick={() => { if (!locked) setConfirming(true); }}
          aria-label={label}
        >
          {locked && <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" /></svg>}
          {day.shipped ? "Re-ship" : "Ship it"}
        </button>
      )}
      {confirming && (
        <div class="pp-confirm" role="group" aria-label={`Ship ${name}?`}>
          <p>Voice your greeting, dates and prayer requests, and farewell around {name}'s premade audio, and add it to the men's private feed{day.shipped ? ", replacing the one shipped before" : ""}?</p>
          {warn && <p class="pp-warn"><strong>Heads up:</strong> {warn}</p>}
          <div class="pp-confirm-row">
            <button class="pp-ship-btn" disabled={busy} onClick={ship}>{busy ? "Shipping… (about a minute)" : `Ship ${name} now`}</button>
            <button class="text-link" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      )}
      {day.shipped && <p class="pp-shipped">Shipped {stamp(day.shipped.at)} · {mins(day.shipped.seconds)}</p>}
      {!locked && warn && !confirming && <p class="pp-warn-small">{warn}</p>}
      {locked && a && <p class="pp-why" id={why}>{reason}</p>}
      {error && <p class="error" role="alert">{error}</p>}
    </div>
  );
}

const addedOn = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });
const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;
const clockTime = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/** The team's one private podcast feed: the link to give the men, one-tap adds, and what's in it now. */
const SAMPLE_FEED = "https://twohats.example/feed/sample/podcast.xml";

export function TeamFeedCard() {
  const [feed, setFeed] = useState<TeamFeed | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    feedApi.get().then((f) => { setFeed(f); setLoadedAt(new Date()); }, () => setFeed(null));
    api.session().then((s) => setDemo(!!s.demo), () => setDemo(false));
  }, []);
  if (!feed || !feed.can_manage) return null;
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      setFeed(await feedApi.make());
      setLoadedAt(new Date());
      setAsking(false);
      setCopied(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't make the link. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!feed.url) return;
    await navigator.clipboard?.writeText(feed.url).catch(() => {});
    setCopied(true);
  };
  return (
    <div class="tf">
      <section class="tf-card" aria-labelledby="tf-h">
        <p class="tf-kicker">Almost Analog</p>
        <h2 id="tf-h">Subscribe in your podcast app</h2>
        <p class="tf-lead">One private feed for the whole team. Each man adds it once, and every episode you ship shows up on its own, ready for the drive. Listening on this site stays as it is.</p>
        {error && <p class="error" role="alert">{error}</p>}
        {feed.url ? (
          <>
            <div class="tf-link">
              <code aria-label="Team feed link">{feed.url}</code>
              <button class="tf-btn solid" onClick={copy}>{copied ? "Copied" : "Copy link"}</button>
            </div>
            <div class="tf-apps">
              <a class="tf-btn ghost" href={appleLink(feed.url)}>Add to Apple Podcasts</a>
              <a class="tf-btn ghost" href={overcastLink(feed.url)}>Add to Overcast</a>
              <button class="tf-btn ghost" onClick={copy}>Other apps: paste the link</button>
            </div>
            <div class="tf-steps">
              <h3>How a man adds it on his phone</h3>
              <ol>
                <li>Open the link you send him, on his phone, or use the card on his Tools tab.</li>
                <li>Tap <strong>Add to Apple Podcasts</strong> or <strong>Add to Overcast</strong>. In any other app, choose "Add by URL" and paste it.</li>
                <li>New episodes download by themselves and play through CarPlay.</li>
              </ol>
            </div>
            <div class="tf-foot">
              <span>Private: kept out of Apple's directory and search. Please keep it inside the team.</span>
              {asking ? (
                <span class="tf-confirm" role="group" aria-label="Make a new link?">
                  The old link stops at once, and every man re-adds the new one.
                  <button class="tf-quiet" disabled={busy} onClick={make}>{busy ? "Making…" : "Make new link"}</button>
                  <button class="tf-quiet" onClick={() => setAsking(false)}>Keep this one</button>
                </span>
              ) : (
                <span>Link got out? <button class="tf-quiet" onClick={() => setAsking(true)}>Make a new link</button></span>
              )}
            </div>
          </>
        ) : (
          <>
            {demo ? (
              <p class="tf-sample"><strong>Sample link:</strong> this is what your men would add in Apple Podcasts. The demo doesn't make real links. <code>{SAMPLE_FEED}</code></p>
            ) : (
              <button class="tf-btn solid" disabled={busy} onClick={make}>{busy ? "Making the link…" : "Make the team's feed link"}</button>
            )}
          </>
        )}
      </section>
      <section class="tf-card tf-inside" aria-labelledby="tf-in">
        <h3 id="tf-in">In the feed now</h3>
        <p class="tf-sub">Newest first{loadedAt ? ` · updated ${clockTime(loadedAt)}` : ""} · {feed.items.length === 1 ? "1 episode" : `${feed.items.length} episodes`}</p>
        {feed.items.length === 0 ? (
          <p class="tf-sub">Nothing yet. Episodes appear here when you ship them.</p>
        ) : (
          <ol>
            {feed.items.map((item) => (
              <li key={item.id}>
                <span class="tf-t">{item.title}</span>
                <span class="tf-m">Added {addedOn(item.at)} · {minutes(item.seconds)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/** The pastor's private test feed: a separate link, only for him, not the team feed. */
export function OwnerTestFeedCard() {
  const [feed, setFeed] = useState<OwnerTestFeed | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [copied, setCopied] = useState<"feed" | "share" | null>(null);
  useEffect(() => {
    testFeedApi.get().then((f) => { setFeed(f); setLoadedAt(new Date()); }, () => setFeed(null));
  }, []);
  if (!feed?.available || !feed.url) return null;
  const shareUrl = feed.url.replace(/\/podcast\.xml$/, "/apple");
  const copy = async () => {
    await navigator.clipboard?.writeText(feed.url!).catch(() => {});
    setCopied("feed");
  };
  const share = async () => {
    await navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopied("share");
  };
  return (
    <div class="tf">
      <section class="tf-card" aria-labelledby="otf-h">
        <p class="tf-kicker">Private test</p>
        <h2 id="otf-h">My test feed</h2>
        <p class="tf-lead">A private feed just for you, so you can try episodes in Apple Podcasts or Overcast before anything goes to the team. This is not the team feed. Please keep the link to yourself.</p>
        <div class="tf-link">
          <code aria-label="My test feed link">{feed.url}</code>
          <button class="tf-btn solid" onClick={copy}>{copied === "feed" ? "Copied" : "Copy link"}</button>
        </div>
        <div class="tf-apps">
          <a class="tf-btn ghost" href={appleLink(feed.url)}>Add to Apple Podcasts</a>
          <a class="tf-btn ghost" href={overcastLink(feed.url)}>Add to Overcast</a>
          <button class="tf-btn ghost" onClick={copy}>Other apps: paste the link</button>
          <button class="tf-btn ghost" onClick={share}>{copied === "share" ? "Copied" : "Share with someone"}</button>
        </div>
        <div class="tf-steps">
          <h3>How to add it on your phone</h3>
          <ol>
            <li>On your phone, tap <strong>Add to Apple Podcasts</strong> or <strong>Add to Overcast</strong>. In any other app, choose "Add by URL" and paste the link.</li>
            <li>Episodes you send to My test feed show up here. The team feed stays as it is.</li>
          </ol>
        </div>
        <div class="tf-foot">
          <span>Private: kept out of Apple's directory and search. This link is only for you.</span>
        </div>
      </section>
      <section class="tf-card tf-inside" aria-labelledby="otf-in">
        <h3 id="otf-in">In your test feed now</h3>
        <p class="tf-sub">Newest first{loadedAt ? ` · updated ${clockTime(loadedAt)}` : ""} · {feed.items.length === 1 ? "1 episode" : `${feed.items.length} episodes`}</p>
        {feed.items.length === 0 ? (
          <p class="tf-sub">Nothing yet. The seeded demo episode appears here once the feed is live, and anything you send to My test feed after that.</p>
        ) : (
          <ol>
            {feed.items.map((item) => (
              <li key={item.id}>
                <span class="tf-t">{item.title}</span>
                <span class="tf-m">Added {addedOn(item.at)} · {minutes(item.seconds)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/** Calls back with false when the team pages aren't set up here, so the board can show the sample planner instead. */
export function PodcastPlanning({ onUnavailable }: { onUnavailable: () => void }) {
  const [plan, setPlan] = useState<PodcastPlan | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demoVisit, setDemoVisit] = useState(false);
  const [importers, setImporters] = useState<ConnectorView[]>([]);
  useEffect(() => {
    api.session().then((s) => setDemoVisit(!!s.demo), () => setDemoVisit(false));
  }, []);
  useEffect(() => {
    connectorApi.list().then((r) => {
        const calendars = r.connectors.filter((c) => c.status === "connected" && c.provider !== "elevenlabs");
        const main = calendars.find((c) => c.provider === "ical" && c.main !== false);
        setImporters(main ? [main] : calendars);
      }, () => setImporters([]));
  }, []);
  const load = async (from?: string, pick: "first" | "last" = "first") => {
    setError(null);
    try {
      const next = await podcastApi.plan(from);
      if (!next.available) return onUnavailable();
      setPlan(next);
      // The current week first; paging back lands on the newest of the earlier weeks.
      const weeks = next.weeks;
      setActive((pick === "last" ? weeks[weeks.length - 1] : weeks[0])?.week_start ?? null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return onUnavailable();
      setError(e instanceof ApiError ? e.message : "Couldn't load the plan.");
    }
  };
  useEffect(() => {
    load();
  }, []);
  const week = plan?.weeks.find((w) => w.week_start === active) ?? plan?.weeks[0];
  const onWeek = (next: PodcastWeek) => setPlan(plan ? { ...plan, weeks: plan.weeks.map((x) => (x.week_start === next.week_start ? next : x)) } : plan);
  const cover = week ? [...new Set(week.days.flatMap((d) => d.aristoi?.needs_new ?? []))] : [];
  const coverDays = week ? week.days.filter((d) => d.aristoi?.needs_new.length).map((d) => DAY_NAME[d.day]) : [];
  return (
    <div class="pp">
      <header class="pp-head">
        <h1>Build an episode</h1>
        <hr class="rule" />
        <p class="tf-lead">This week's episode: your words, premade pieces, and a private draft. The men's feed is the last step.</p>
        <details class="eb-plain">
          <summary>What these words mean</summary>
          <ul>
            <li><strong>Intro, notes, and outro.</strong> What you say at the start, the dates and prayer requests in the middle, and the close.</li>
            <li><strong>This week's series.</strong> The premade middle already recorded for that Monday, Wednesday, or Friday.</li>
            <li><strong>Build your own.</strong> A script segment written from your instructions. You can edit every line. Voicing it makes a private draft. It is not on the men's feed unless you ship a day.</li>
            <li><strong>One-off.</strong> One episode that is not tied to a Monday on the list.</li>
            <li><strong>Ship it.</strong> Read that day's intro, notes, and outro around the series, and add the episode to the private feed.</li>
            <li><strong>Feed link.</strong> The private address a man pastes into his podcast app. It stays the same until you choose to make a new one.</li>
          </ul>
        </details>
      </header>
      {error && <p class="error" role="alert">{error}</p>}
      {!plan && !error && <div class="loading" aria-busy="true"><div class="skeleton line" /></div>}
      {plan && week && (
        <>
          <nav class="pp-tabs" aria-label="Weeks">
            <button class="pp-chev" aria-label="Earlier weeks" onClick={() => load(plan.prev, "last")}>‹</button>
            {plan.weeks.map((w) => (
              <button key={w.week_start} class={w.week_start === week.week_start ? "pp-tab on" : "pp-tab"} aria-current={w.week_start === week.week_start ? "page" : undefined} onClick={() => setActive(w.week_start)}>
                Week of {short(w.week_start)}
              </button>
            ))}
            <button class="pp-chev" aria-label="Later weeks" onClick={() => load(plan.next)}>›</button>
          </nav>
          {!plan.voicing_ready && (
            <div class="pp-voicing" role="status">
              {demoVisit ? (
                <p>Voicing is resting right now in the demo; try again later or read the script.</p>
              ) : (
                <>
                  <p>Brian can't read this aloud yet. Everything you type is still saved. Add an ElevenLabs key on Connectors, and both Voice my words and Ship it can use it.</p>
                  <a href="/connectors">Connect a voice</a>
                </>
              )}
            </div>
          )}
          <section class="pp-week" aria-label={`Week of ${short(week.week_start)}`}>
            <EpisodeBuilder
              key={week.week_start}
              week={week}
              fields={
                <div class="pp-fields">
                  {cover.length > 0 && (
                    <p class="pp-needs">You cover: {cover.join(", ")}<span class="pp-needs-days"> ({coverDays.join(", ")})</span></p>
                  )}
                  <TextCell week={week} field="greeting" label="Your intro" placeholder="Good morning, men. ..." onSaved={(greeting) => onWeek({ ...week, greeting })} />
                    <TextCell
                      week={week}
                      field="notes"
                      label="Notes"
                      helper="Pulls from Google Calendar or Planning Center when connected."
                      importers={importers}
                      hint={importers.length ? null : <a href="/connectors">Connect a calendar</a>}
                      placeholder="Elders meeting Thursday 7 PM. Pray for ..."
                      onSaved={(notes) => onWeek({ ...week, notes })}
                    />
                    <TextCell week={week} field="farewell" label="Your outro" placeholder="See you Sunday. ..." onSaved={(farewell) => onWeek({ ...week, farewell })} />
                </div>
              }
              publish={
                <section class="eb-card" aria-labelledby="eb-publish">
                  <h2 id="eb-publish">Publish to the team feed</h2>
                  <p class="eb-help">Ship it reads your intro, notes, and outro around this week's series (the premade middle already recorded for that day) and adds that episode to the men's private feed. The link below is the one they already subscribed to. Making a new link is only for when the old one got out.</p>
                  <div class="pp-days3">
                    {week.days.map((d) => (
                      <DayCard key={d.day} week={week} day={d} voicing={plan.voicing_ready} onShipped={(shipped) => onWeek({ ...week, days: week.days.map((x) => (x.day === d.day ? { ...x, shipped } : x)) })} />
                    ))}
                  </div>
                  <TeamFeedCard />
                  <OwnerTestFeedCard />
                </section>
              }
            />
          </section>
        </>
      )}
    </div>
  );
}
