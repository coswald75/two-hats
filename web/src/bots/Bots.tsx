// Bots: the AA Bot (phone and text line) and the Web Bot (church website chat).
// Everything here is for the signed-in leader's church. AA Bot settings are read by the phone line;
// Web Bot permissions are saved per church but not enforced on the website chat yet.
import type { BoardData } from "@two-hats/shared/types";
import { useEffect, useRef, useState } from "preact/hooks";
import { CallLine } from "../CallLine";
import type { AaBotView, AaSettings, ElderRow, GreetingStyle } from "@two-hats/shared/bot-settings";
import { api } from "../api";
import { AA_NUMBER, GREETINGS, LIVE_TOPICS, REPORT_TOPICS, sampleElders, showPhone } from "./aa-settings";
import { currentLabel, defaults, LEVEL_LABEL, LEVELS, matches, type Inventory, type Level, type PermissionState } from "./permissions";
import "./bots.css";
import { BackLink } from "../Brand";
import { ErrorText } from "../ErrorText";

export const BOTS_PATHS = { index: "/bots", aa: "/bots/aa", web: "/bots/web" } as const;

export function isBotsPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/bots" || path.startsWith("/bots/");
}

export function botsTitle(pathname: string): string {
  const path = pathname.replace(/\/+$/, "");
  return path === BOTS_PATHS.aa ? "AA Bot" : path === BOTS_PATHS.web ? "Web Bot" : "Bots";
}

const AA_SUMMARY = `AA Bot stands for Almost Analog Bot. It connects AI to your elders' phone number, ${AA_NUMBER}, by voice and text. It's the least technically intrusive way in, so it works well for older guys: no app, no password, just call or text.`;
const WEB_SUMMARY = "Web Bot is a traditional chat assistant on the church website. Visitors and members type a question and get an answer from what the church has published. You decide here what it may see, and at what clearance.";

function Tag({ kind, children }: { kind: "live" | "sample" | "soon"; children: string }) {
  return <span class={`bot-tag ${kind}`}>{children}</span>;
}

function Head({ eyebrow, title, intro, go }: { eyebrow: string; title: string; intro: string; go: (path: string) => void }) {
  return (
    <header class="page-head">
      {/* A sub-view (AA Bot, Web Bot) gets the way back to the Bots index; the index itself doesn't. */}
      {title !== "Bots" && <BackLink to={BOTS_PATHS.index} label="Bots" go={go} />}
      <p class="eyebrow">{eyebrow || "Bots"}</p>
      <h1>{title}</h1>
      <hr class="rule" />
      <p class="intro">{intro}</p>
    </header>
  );
}

export function Bots({ pathname, go, board, demo }: { pathname: string; go: (path: string) => void; board: BoardData | null; demo?: boolean }) {
  const path = pathname.replace(/\/+$/, "");
  if (path === BOTS_PATHS.aa) return <AaBot go={go} board={board} />;
  // Until the board is in, hide Providence internals rather than flash them at a demo visitor.
  const hideInternals = Boolean(demo || !board || board.church.name === "Demo Community Church");
  if (path === BOTS_PATHS.web) return <WebBot go={go} hideInternals={hideInternals} />;
  return (
    <>
      <Head eyebrow="" title="Bots" intro="The assistants that answer for your church, and how each one behaves." go={go} />
      <div class="bot-cards">
        <a class="bot-card" href={BOTS_PATHS.aa} onClick={(e) => { e.preventDefault(); go(BOTS_PATHS.aa); }}>
          <h2>AA Bot</h2>
          <p class="bot-sub">Phone and text line · {AA_NUMBER}</p>
          <p>{AA_SUMMARY}</p>
          <span class="bot-open">Open settings</span>
        </a>
        <a class="bot-card" href={BOTS_PATHS.web} onClick={(e) => { e.preventDefault(); go(BOTS_PATHS.web); }}>
          <h2>Web Bot</h2>
          <p class="bot-sub">Church website chat</p>
          <p>{WEB_SUMMARY}</p>
          <span class="bot-open">Open permissions</span>
        </a>
      </div>
    </>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label class="bot-toggle">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span>{label}</span>
    </label>
  );
}

function useFlash(): [boolean, () => void] {
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [flash]);
  return [flash, () => setFlash(true)];
}

function ElderEditor({ row, sample, busy, onSave, onLine }: { row: ElderRow; sample: boolean; busy: boolean; onSave: (patch: { phone?: string; email?: string }) => void; onLine: (patch: { calls?: boolean; texts?: boolean }) => void }) {
  const [phone, setPhone] = useState(showPhone(row.phone));
  const [email, setEmail] = useState(row.email);
  useEffect(() => { setPhone(showPhone(row.phone)); setEmail(row.email); }, [row.phone, row.email]);
  return (
    <tr>
      <td>{row.name}</td>
      <td>
        <input aria-label={`${row.name} phone`} value={phone} disabled={sample || busy} onInput={(e) => setPhone((e.target as HTMLInputElement).value.slice(0, 20))}
          onBlur={() => phone !== showPhone(row.phone) && onSave({ phone })} />
      </td>
      <td>
        <input aria-label={`${row.name} email`} type="email" value={email} disabled={sample || busy} onInput={(e) => setEmail((e.target as HTMLInputElement).value.slice(0, 120))}
          onBlur={() => email !== row.email && onSave({ email })} />
      </td>
      <td><input type="checkbox" aria-label={`${row.name} may call`} checked={row.calls} disabled={busy} onChange={(e) => onLine({ calls: (e.target as HTMLInputElement).checked })} /></td>
      <td><input type="checkbox" aria-label={`${row.name} may text`} checked={row.texts} disabled={busy} onChange={(e) => onLine({ texts: (e.target as HTMLInputElement).checked })} /></td>
      <td><Tag kind="soon">Coming soon</Tag></td>
    </tr>
  );
}

function AaBot({ go, board }: { go: (path: string) => void; board: BoardData | null }) {
  const [view, setView] = useState<AaBotView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, saved] = useFlash();

  useEffect(() => {
    api.aaBot().then(setView).catch((e: Error) => setError(e.message));
  }, []);

  const save = async (change: { settings?: AaSettings; elder?: { person_id: string; phone?: string; email?: string } }) => {
    // Show the change straight away; the server's answer replaces it, or the error says it didn't take.
    if (change.settings) setView((current) => current && { ...current, settings: change.settings! });
    setBusy(true);
    setError(null);
    try {
      setView(await api.saveAaBot(change));
      saved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const settings = view?.settings;
  const set = (patch: Partial<AaSettings>) => settings && save({ settings: { ...settings, ...patch } });
  const sample = Boolean(view?.sample);
  const elders: ElderRow[] = view
    ? view.elders.length || !sample
      ? view.elders
      : sampleElders(board?.team ?? []).map((row) => ({ ...row, calls: view.settings.elders[row.person_id]?.calls ?? true, texts: view.settings.elders[row.person_id]?.texts ?? true }))
    : [];
  const setLine = (row: ElderRow, patch: { calls?: boolean; texts?: boolean }) =>
    settings && set({ elders: { ...settings.elders, [row.person_id]: { calls: patch.calls ?? row.calls, texts: patch.texts ?? row.texts } } });

  return (
    <>
      <Head eyebrow={board?.church.name ?? ""} title="AA Bot" intro={AA_SUMMARY} go={go} />
      <p class="bot-note" role="note">
        {sample
          ? "You're signed in to the sample church. Changes here are saved for the sample church and don't change the real phone line."
          : "Changes here are saved for your church and the phone line uses them from the next call."}
        {flash && <span class="bot-saved" role="status"> Saved.</span>}
      </p>
      {error && <ErrorText text={error} />}
      {!view && !error && <p class="hint">Loading the line's settings…</p>}
      {settings && (
        <>
          <section class="bot-section" aria-labelledby="aa-greeting">
            <h2 id="aa-greeting">Greeting <Tag kind="live">Live</Tag></h2>
            <p class="hint">How the line answers a man it knows by caller ID. Callers it doesn't know always get a plain welcome.</p>
            {(Object.keys(GREETINGS) as GreetingStyle[]).map((key) => (
              <label class="bot-radio" key={key}>
                <input type="radio" name="aa-greeting" checked={settings.greeting === key} disabled={busy} onChange={() => set({ greeting: key })} />
                <span>
                  {GREETINGS[key].label}
                  <span class="bot-quote">"{GREETINGS[key].sample}{settings.pressOne ? " Press 1 for a report, press 2 to leave a longer message, or just ask." : " Press 2 to leave a longer message, or just ask."}"</span>
                </span>
              </label>
            ))}
          </section>

          <section class="bot-section" aria-labelledby="aa-announce">
            <h2 id="aa-announce">What's coming up <Tag kind="live">Live</Tag></h2>
            <p class="hint">The same announcement as on This Week, for your church.</p>
            <CallLine />
          </section>

          <section class="bot-section" aria-labelledby="aa-press1">
            <h2 id="aa-press1">Press 1 for a report <Tag kind="live">Live</Tag></h2>
            <Toggle label={'Offer "Press 1 for a report" in the greeting'} checked={settings.pressOne} disabled={busy} onChange={(v) => set({ pressOne: v })} />
            <p class="hint">Pressing 1 asks what the report should be about, then emails it. Men can still ask for a report by voice when this is off.</p>
          </section>

          <section class="bot-section" aria-labelledby="aa-live">
            <h2 id="aa-live">Answered live on the call <Tag kind="live">Live</Tag></h2>
            <p class="hint">Quick lookups, one or two sentences each. Anything turned off here is offered as an emailed report instead.</p>
            <div class="bot-grid">
              {LIVE_TOPICS.map((t) => (
                <Toggle key={t.id} label={t.label} checked={settings.live[t.id]} disabled={busy} onChange={(v) => set({ live: { ...settings.live, [t.id]: v } })} />
              ))}
            </div>
            <h3>Sent as an emailed report</h3>
            <p class="hint">The line confirms the topic in one line, then writes the report and emails it to the caller's address on file.</p>
            <ul class="bot-list">{REPORT_TOPICS.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>

          <section class="bot-section" aria-labelledby="aa-texts">
            <h2 id="aa-texts">Texts and photos <Tag kind="live">Live</Tag></h2>
            <Toggle label="Take photos by text (receipts, handwritten notes, anything) and ask what to do with them" checked={settings.photos} disabled={busy} onChange={(v) => set({ photos: v })} />
            <p class="hint">A man can answer "keep this", "email me", or "add it to his notes".</p>
            <div class="bot-row">
              <span>Text replies</span>
              <Tag kind="soon">Waiting on Twilio registration</Tag>
            </div>
            <p class="hint">Until the carrier approves the texting registration, replies to texts go to the man's email instead.</p>
          </section>

          <section class="bot-section" aria-labelledby="aa-elders">
            <h2 id="aa-elders">Elders on the line <Tag kind={sample ? "sample" : "live"}>{sample ? "Sample only" : "Live"}</Tag></h2>
            <p class="hint">
              {sample
                ? "The sample church's men with made-up numbers. Phone and email can't be edited here."
                : "Each man's caller ID, where his reports go, and whether he can call or text. The line matches callers by this phone number."}
            </p>
            {!elders.length && <p class="hint">No men are on the line for this church yet.</p>}
            {elders.length > 0 && (
              <div class="bot-table-wrap">
                <table class="bot-table">
                  <thead>
                    <tr><th>Name</th><th>Phone</th><th>Email for reports</th><th>Calls</th><th>Texts</th><th>PIN</th></tr>
                  </thead>
                  <tbody>
                    {elders.map((row) => (
                      <ElderEditor key={row.person_id} row={row} sample={sample} busy={busy}
                        onSave={(patch) => save({ elder: { person_id: row.person_id, ...patch } })}
                        onLine={(patch) => setLine(row, patch)} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}


function DemoPermissions() {
  return (
    <section class="bot-section" aria-labelledby="web-perms">
      <h2 id="web-perms">Permissions</h2>
      <p class="hint">
        Check what the assistant may use, and pick who may see it: Public, Members, Leaders, Elders. The website chat is public today, so anything above Public stays out of it until a members sign-in exists.
      </p>
      <ul class="bot-demo-perms">
        <li>
          <strong>Church FAQ answers</strong>
          <span>Public. What the chat reads when a visitor asks about the church.</span>
        </li>
        <li>
          <strong>This week's calendar and announcements</strong>
          <span>Public. Dates and notes the church has already published.</span>
        </li>
        <li>
          <strong>Published sermons</strong>
          <span>Public. Sermons this church has posted for anyone to hear.</span>
        </li>
        <li>
          <strong>Leadership notes</strong>
          <span>Leaders. Held out of the public chat.</span>
        </li>
      </ul>
      <p class="hint">This is a sample plan for Demo Community Church. Choices on this page are not a live switch.</p>
    </section>
  );
}

function WebBot({ go, hideInternals }: { go: (path: string) => void; hideInternals: boolean }) {
  // Providence's inventory comes from the server for signed-in real churches only; the demo never loads it.
  const [INV, setInv] = useState<Inventory | null>(null);
  const [state, setState] = useState<PermissionState>({ version: 1, updatedAt: null, resources: {} });
  const [error, setError] = useState<string | null>(null);
  const [flash, saved] = useFlash();
  const [query, setQuery] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (hideInternals) return;
    api.webBotInventory().then((inv) => {
      setInv(inv);
      setState(defaults(inv));
      return api.webBot().then((view) => {
        if (!view.resources) return;
        const base = defaults(inv);
        for (const [id, value] of Object.entries(view.resources)) {
          if (!base.resources[id]) continue;
          base.resources[id] = { enabled: value.enabled, level: (LEVELS as readonly string[]).includes(value.level) ? (value.level as Level) : base.resources[id]!.level };
        }
        setState({ ...base, updatedAt: view.updated_at });
      });
    }).catch((e: Error) => setError(e.message));
  }, [hideInternals]);

  const persist = (next: PermissionState) => {
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api.saveWebBot(next.resources).then(() => { setError(null); saved(); }).catch((e: Error) => setError(e.message));
    }, 400);
  };
  const get = (id: string) => state.resources[id] ?? { enabled: false, level: "leaders" as Level };
  const change = (id: string, patch: Partial<{ enabled: boolean; level: Level }>) =>
    persist({ ...state, updatedAt: new Date().toISOString(), resources: { ...state.resources, [id]: { ...get(id), ...patch } } });
  const items = INV ? INV.groups.flatMap((g) => g.items) : [];
  const enabled = items.filter((i) => get(i.id).enabled).length;
  const liveToday = items.filter((i) => i.current && i.current !== "none").length;

  return (
    <>
      <Head eyebrow="Church website chat" title="Web Bot" intro={WEB_SUMMARY} go={go} />
      <div class="bot-soon-banner" role="note">
        <p class="bot-soon-kicker">{hideInternals ? "Sample plan" : "Not enforced yet"}</p>
        <p>
          {hideInternals
            ? "This page is where a pastor decides what the church's website chat may read, and who may see each answer. For the made-up church it's a sample, not a live switch."
            : "These boxes are a plan, not a switch. Choices are saved for your church but don't change the live website chat. Making them enforce access needs a chat update, and that waits on your OK."}
          {flash && <span class="bot-saved" role="status"> Saved.</span>}
        </p>
      </div>
      {error && <ErrorText text={error} />}
      {hideInternals ? <DemoPermissions /> : !INV ? (!error && <div class="loading" aria-busy="true" aria-label="Loading permissions"><div class="skeleton line" /><div class="skeleton line short" /></div>) : <section class="bot-section" aria-labelledby="web-perms">
        <h2 id="web-perms">Permissions</h2>
        <p class="hint">
          Check what the assistant may use, and pick who may see it: {LEVELS.map((l) => LEVEL_LABEL[l]).join(", ")}. The website chat is public today, so anything above Public stays out of it until a members sign-in exists.
          Inventory from {INV.generatedAt}: names and counts only, no personal data.
        </p>
        <div class="bot-stats">
          <span><strong>{enabled}</strong> of {items.length} checked</span>
          <span><strong>{liveToday}</strong> in the live chat today</span>
          <span>{INV.counts.publicTables} tables · {INV.counts.edgeFunctions} functions</span>
        </div>
        <div class="bot-search">
          <input type="search" placeholder="Filter by name, table, or column" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} aria-label="Filter" />
          <button class="quiet" onClick={() => persist(defaults(INV))}>Reset to today's access</button>
        </div>
        {INV.advisories.map((a) => <p class="hint bot-advisory" key={a}>{a}</p>)}
        {INV.groups.map((group) => {
          const shown = group.items.filter((item) => matches(group, item, query));
          if (!shown.length) return null;
          return (
            <details class={group.warning ? "bot-group warning" : "bot-group"} key={group.id} open={Boolean(query) || group.id === "faq"}>
              <summary>
                <span class="bot-group-title">{group.title}</span>
                <span class="bot-group-count">{shown.filter((i) => get(i.id).enabled).length}/{shown.length}</span>
              </summary>
              <p class="hint">{group.blurb}</p>
              <ul class="bot-perms">
                {shown.map((item) => {
                  const access = get(item.id);
                  return (
                    <li key={item.id} class={access.enabled ? "" : "dim"}>
                      <div class="bot-perm">
                        <Toggle label={item.label} checked={access.enabled} onChange={(v) => change(item.id, { enabled: v })} />
                        <select aria-label={`${item.label} clearance`} value={access.level} onChange={(e) => change(item.id, { level: (e.target as HTMLSelectElement).value as Level })}>
                          {LEVELS.map((l) => <option value={l} key={l}>{LEVEL_LABEL[l]}</option>)}
                        </select>
                      </div>
                      <p class="bot-meta">
                        {currentLabel(item.current)}
                        {item.rows != null ? ` · ${item.rows.toLocaleString("en-US")} ${item.rows === 1 ? "row" : "rows"}` : ""}
                        {item.rls === false ? " · RLS off" : ""}
                        {item.currentNote ? ` · ${item.currentNote}` : ""}
                      </p>
                      {item.columns && <p class="bot-cols">{item.columns}</p>}
                      {(item.sensitive ?? []).map((col) => {
                        const c = get(col.id);
                        return (
                          <div class={c.enabled ? "bot-perm child" : "bot-perm child dim"} key={col.id}>
                            <Toggle label={`${col.label}${col.current ? " (used today)" : ""}`} checked={c.enabled} onChange={(v) => change(col.id, { enabled: v })} />
                            <select aria-label={`${col.label} clearance`} value={c.level} onChange={(e) => change(col.id, { level: (e.target as HTMLSelectElement).value as Level })}>
                              {LEVELS.map((l) => <option value={l} key={l}>{LEVEL_LABEL[l]}</option>)}
                            </select>
                          </div>
                        );
                      })}
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </section>}

      {hideInternals && (
        <section class="bot-section" aria-labelledby="web-try">
          <h2 id="web-try">Try the Web Bot</h2>
          <p>The same assistant answers on each man's page. Ask it about the made-up church's week, its people, or a Bible question.</p>
          <p><a class="text-link" href="/demo/dmercer#tools">Open the Web Bot on your page</a></p>
        </section>
      )}

      <section class="bot-section bot-preview" aria-labelledby="web-test-chat">
        <h2 id="web-test-chat">Test chat <Tag kind="soon">Coming soon</Tag></h2>
        <p>When the Web Bot is finished, this page will have a test chat box right here. Whoever is setting it up can ask it questions while they work, pick which clearance to test as (Public, Members, Leaders or Elders), and see how each checkbox changes its answers before anything goes on the church website.</p>
        <p class="hint">Not built yet. Nothing on this page talks to the live chat.</p>
      </section>

      <section class="bot-section">
        <h2>More settings <Tag kind="soon">Coming soon</Tag></h2>
        <p class="hint">Tone, the greeting on the website, hours, and who gets meeting requests.</p>
      </section>
    </>
  );
}
