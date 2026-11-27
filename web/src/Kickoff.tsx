// /podcasts/kickoff opens Podcasts. The episode builder is the podcast page now.
// PLANNER_PATH and KICKOFF_PATH stay exported so the planner link and the router still compile.
import { useEffect } from "preact/hooks";

export const PLANNER_PATH = "/podcasts";
export const KICKOFF_PATH = "/podcasts/kickoff";

export function Kickoff({ go }: { onFailure: (failure: unknown) => string; go: (path: string) => void }) {
  useEffect(() => {
    go(PLANNER_PATH);
  }, [go]);
  return (
    <div class="planner kickoff">
      <p class="details">Opening Podcasts…</p>
    </div>
  );
}
