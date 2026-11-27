// Board v2 Team: one card per man with his face (demo church only) or initials, a role line when one is
// set, this week's counts, his tool history in one line, and two plain links: His page and Activity.
import type { BoardData, TeamMemberView } from "@two-hats/shared/types";
import { ManAvatar } from "./Brand";

const shortDay = (iso: string, timezone: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: timezone });

/** "Last on his page, Nov 25", "Last on Web Bot, Nov 21", or "No tools recorded yet." */
export function toolLine(person: Pick<TeamMemberView, "tools_accessed">, timezone: string) {
  const last = person.tools_accessed?.[0];
  if (!last) return "No tools recorded yet.";
  const tool = last.tool === "His page" ? "his page" : last.tool;
  return `Last on ${tool}, ${shortDay(last.at, timezone)}`;
}

export function TeamBoard({ board, homeLinks, roles, photos, go }: {
  board: BoardData;
  homeLinks: Record<string, string>;
  roles: Record<string, string>;
  photos: Record<string, string>;
  go: (path: string) => void;
}) {
  if (board.team.length === 0) return <p class="empty">No men on the team yet.</p>;
  const tz = board.church.timezone;
  return (
    <ul class="people team-v2">
      {board.team.map((p) => {
        const href = homeLinks[p.person_id];
        const role = roles[p.person_id] ?? (p.teams.length ? p.teams.join(", ") : null);
        return (
          <li class="person team-card-v2" key={p.person_id} aria-label={p.name}>
            <div class="tc-who">
              <ManAvatar name={p.name} photo={photos[p.person_id]} size={48} />
              <div>
                <h3>{p.name}</h3>
                {role && <p class="tc-role">{role}</p>}
              </div>
            </div>
            <p class="tc-meta">{p.open_items} open · {p.done_this_week} done this week</p>
            <p class="tc-last">{toolLine(p, tz)}</p>
            {p.signal && <span class="chip">{p.signal}</span>}
            {href && (
              <div class="tc-links">
                <a href={href} aria-label={`His page, ${p.name}`}>His page</a>
                <a href={`${href}/activity`} aria-label={`Activity, ${p.name}`} onClick={(e) => { e.preventDefault(); go(`${href}/activity`); }}>Activity</a>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
