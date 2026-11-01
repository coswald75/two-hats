// The weekly kickoff: the leader says what matters this week, and matching library segments go into that
// week's rows. Only the tags read from the answers choose segments. The words themselves stay on the
// leader's own list, and nothing here is sent or voiced.
import type { PlannerAction, PlannerView } from "@two-hats/shared/planner";
import { useEffect, useState } from "preact/hooks";
import { api } from "./api";

export const PLANNER_PATH = "/podcasts";
export const KICKOFF_PATH = "/podcasts/kickoff";

export function Kickoff({ onFailure, go }: { onFailure: (failure: unknown) => string; go: (path: string) => void }) {
  const [plan, setPlan] = useState<PlannerView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priorities, setPriorities] = useState("");
  const [issues, setIssues] = useState("");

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

  const submit = (event: Event) => {
    event.preventDefault();
    send({ action: "kickoff", priorities: priorities.trim(), issues: issues.trim() });
  };

  return (
    <div class="planner kickoff">
      <div class="pl-top"><h1>Weekly Kickoff</h1></div>
      {error && <p class="error" role="alert">{error}</p>}
      {!plan && !error && !loaded && <p class="details" aria-busy="true">Loading the week's plan…</p>}
      {!plan && loaded && !error && <p class="details">The podcast planner isn't set up for this church yet.</p>}
      {plan && (
        <>
          <p class="pl-sub">
            Week of {new Date(`${plan.week_of}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} · Your answers choose segments for Leadership, Devotional and Brotherhood. You can change any of them in the grid.
          </p>
          <form class="kickoff-form" onSubmit={submit}>
            <label class="field">
              <span>What are your priorities for the men this week?</span>
              <textarea rows={4} maxLength={2000} placeholder={'e.g. "Growing in humility, and working better as a team."'} value={priorities} onInput={(e) => setPriorities(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>What issues are you seeing?</span>
              <textarea rows={4} maxLength={2000} placeholder={'e.g. "Some friction after last week\'s criticism."'} value={issues} onInput={(e) => setIssues(e.currentTarget.value)} />
            </label>
            <p class="details">Describe the issue rather than the man. Your words go on this week's fresh content list on the Podcasts tab, and only their topics are used to choose segments. Changing an episode's rows turns its Auto off until you approve it again.</p>
            <div class="actions">
              <button class="primary" disabled={busy || (!priorities.trim() && !issues.trim())}>Match segments</button>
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
                    <td>{item.source}</td>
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
