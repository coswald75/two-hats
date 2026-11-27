// The relational weld: the team, this week's brother, what brothers said to you, and the care log.
// The wall was taken off this tab (Chris, Nov 27 review).
import { when, type HomeData } from "./model";
import { BrotherCard, CareLog } from "./Week";

export function Brothers({ data, reload }: { data: HomeData; reload: () => void }) {
  const me = data.me.person_id;
  const forMe = data.wall.filter((p) => p.kind === "cheer" && p.about_id === me);

  return (
    <>
      <section class="hb-hero small">
        <h1>Brothers</h1>
        <p class="hb-muted">"Let us consider how to stir up one another to love and good works." Hebrews 10:24</p>
      </section>

      <BrotherCard data={data} reload={reload} />

      <section class="hb-team" aria-label="The team">
        {data.brothers.map((b) => (
          <div class={b.path && !b.me ? "hb-person linked" : "hb-person"} key={b.person_id}>
            <span class="hb-avatar" aria-hidden="true">{b.first_name[0]}{b.last_name[0] ?? ""}</span>
            {b.path && !b.me ? (
              <a class="hb-person-name hb-person-link" href={b.path} aria-label={`Open ${b.first_name} ${b.last_name}'s page`}>{b.first_name} {b.last_name}</a>
            ) : (
              <span class="hb-person-name">{b.first_name} {b.last_name}{b.me ? " (you)" : ""}</span>
            )}
            {b.role_title && <span class="hb-person-role">{b.role_title}</span>}
          </div>
        ))}
      </section>

      {forMe.length > 0 && (
        <section class="hb-card hb-for-me" aria-labelledby="for-me">
          <h2 id="for-me" class="hb-h2">Your brothers said</h2>
          {forMe.slice(0, 3).map((p) => <p key={p.id} class="hb-quote">"{p.body}" <span>{p.author}, {when(p.created_at)}</span></p>)}
        </section>
      )}

      <CareLog data={data} reload={reload} />
    </>
  );
}
