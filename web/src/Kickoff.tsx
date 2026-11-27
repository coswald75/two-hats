// The weekly kickoff: the leader says what matters this week, and matching library segments go into that
// week's rows. Only the tags read from the answers choose segments. Those words stay on the leader's own
// list. Household details are separate: entered on purpose for a man's prayer, they do reach that script.
// Nothing here is sent or voiced.
import type { FocusArea } from "@two-hats/shared/elder-prayer";
import type { KickoffHouseholdDetail, PlannerAction, PlannerView } from "@two-hats/shared/planner";
import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { BackLink } from "./Brand";

export const PLANNER_PATH = "/podcasts";
export const KICKOFF_PATH = "/podcasts/kickoff";

export function Kickoff({ onFailure, go }: { onFailure: (failure: unknown) => string; go: (path: string) => void }) {
  const [plan, setPlan] = useState<PlannerView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priorities, setPriorities] = useState("");
  const [issues, setIssues] = useState("");
  const [household, setHousehold] = useState<Record<string, { area?: FocusArea; detail: string }>>({});

  useEffect(() => {
    api.planner()
      .then(({ planner }) => {
        setPlan(planner);
        setPriorities(planner?.kickoff?.priorities ?? "");
        setIssues(planner?.kickoff?.issues ?? "");
      })
      .catch((failure) => setError(onFailure(failure)))
      .finally(() => setLoaded(true));
  }, [onFailure]);

  const send = async (action: PlannerAction) => {
    setBusy(true);
    setError(null);
    try {
      await api.changePlanner(action);
      go(PLANNER_PATH);
    } catch (failure) {
      setError(onFailure(failure));
      setBusy(false);
    }
  };

  const elders = (plan?.episodes ?? []).filter((e) => e.status !== "published").flatMap((episode) => {
    const row = episode.segments.find((s) => s.kind === "elder_prayer");
    return row?.household ? [{ episode, profile: row.household }] : [];
  });
  const householdDetails: KickoffHouseholdDetail[] = elders.flatMap(({ episode, profile }) => {
    const entry = household[episode.id];
    const detail = entry?.detail.trim();
    return detail ? [{ episode_id: episode.id, area: entry!.area ?? profile.fields[0]!.area, detail }] : [];
  });

  const submit = (event: Event) => {
    event.preventDefault();
    send({ action: "kickoff", priorities: priorities.trim(), issues: issues.trim(), ...(householdDetails.length ? { household: householdDetails } : {}) });
  };

  return (
    <div class="planner kickoff">
      <BackLink to={PLANNER_PATH} label="Podcasts" go={go} />
      <header class="page-head">
        <p class="eyebrow">Podcasts</p>
        <h1>Weekly Kickoff</h1>
        <hr class="rule" />
      </header>
      {error && <p class="error" role="alert">{error}</p>}
      {!plan && !error && !loaded && <p class="details" aria-busy="true">Loading the week's plan…</p>}
      {!plan && loaded && !error && (
        <div class="empty-block">
          <p class="empty">Weekly Kickoff isn't used with this church's planner yet.</p>
          <a class="btn-teal" href={PLANNER_PATH} onClick={(e) => { e.preventDefault(); go(PLANNER_PATH); }}>Go to Podcast Planning</a>
        </div>
      )}
      {plan && (
        <>
          <p class="pl-sub">
            Week of {new Date(`${plan.week_of}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} · Let's build this week's episodes. Your answers choose segments for Leadership, Devotional and Brotherhood. You can change any of them in the grid.
          </p>
          <form class="kickoff-form" onSubmit={submit}>
            <label class="field">
              <span>What priorities do you have for your team?</span>
              <textarea rows={4} maxLength={2000} placeholder={'e.g. "Growing in humility, and working better as a team."'} value={priorities} onInput={(e) => setPriorities(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>Any issues you're seeing?</span>
              <textarea rows={4} maxLength={2000} placeholder={'e.g. "Some friction after last week\'s criticism."'} value={issues} onInput={(e) => setIssues(e.currentTarget.value)} />
            </label>
            <p class="details">Describe the issue rather than the man. Your words go on this week's fresh content list on the Podcasts tab, and only their topics are used to choose segments. Changing an episode's rows turns its Auto off until you approve it again.</p>
            {elders.length > 0 && (
              <fieldset class="kickoff-household">
                <legend>Anything new in this week's elder households? (optional)</legend>
                <p class="details">These words are read to all the men in that episode's prayer, dated today. Add only what the man has agreed to share.</p>
                {elders.map(({ episode, profile }) => (
                  <div class="kickoff-household-row" key={episode.id}>
                    <label class="field">
                      <span>{profile.person}: area</span>
                      <select value={household[episode.id]?.area ?? profile.fields[0]!.area} onChange={(e) => setHousehold({ ...household, [episode.id]: { detail: household[episode.id]?.detail ?? "", area: e.currentTarget.value as FocusArea } })}>
                        {profile.fields.map((field) => <option value={field.area} key={field.area}>{field.label}</option>)}
                      </select>
                    </label>
                    <label class="field">
                      <span>{profile.person}: what's new</span>
                      <input maxLength={500} value={household[episode.id]?.detail ?? ""} onInput={(e) => setHousehold({ ...household, [episode.id]: { ...household[episode.id], detail: e.currentTarget.value } })} />
                    </label>
                  </div>
                ))}
              </fieldset>
            )}
            <div class="actions">
              <button class="primary" disabled={busy || (!priorities.trim() && !issues.trim() && householdDetails.length === 0)}>Match segments</button>
              <button type="button" class="quiet" disabled={busy} onClick={() => send({ action: "skip_kickoff" })}>Skip this week</button>
            </div>
          </form>
          <details class="kickoff-library">
            <summary>The segment library ({plan.library.length})</summary>
            <table>
              <thead><tr><th>Segment</th><th>Row</th><th>Issues</th><th>Scripture</th><th>Length</th><th>Source</th></tr></thead>
              <tbody>
                {plan.library.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td class="kickoff-row">{item.row}</td>
                    <td>{item.issue_labels.join(", ")}</td>
                    <td>{item.scripture}</td>
                    <td>{item.minutes} min</td>
                    <td>{item.source_label}{item.source.date ? `, ${item.source.date}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}
