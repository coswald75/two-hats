// The leader-only Activity page for one man: what he's used, and what he hasn't tried yet.
import { useEffect, useState } from "preact/hooks";
import type { ManActivity } from "@two-hats/shared/activity";
import { formatDay } from "@two-hats/shared/activity";
import { api, ApiError } from "./api";
import "./activity.css";

export function Activity({ path, go }: { path: string; go: (to: string) => void }) {
  const [data, setData] = useState<ManActivity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api.activity(path)
      .then(setData)
      .catch((failure) => setError(failure instanceof ApiError ? failure.message : "Couldn't load that activity."));
  }, [path]);

  const max = Math.max(1, ...(data?.weeks.map((w) => w.count) ?? [1]));

  return (
    <div class="act">
      <header class="page-head">
        <p class="crumb">
          <button type="button" class="crumb-link" onClick={() => go("/team")}>Team</button>
          {data && <span aria-hidden="true"> · </span>}
          {data && <span>{data.name}</span>}
        </p>
        <p class="eyebrow">Activity</p>
        <h1>{data?.name ?? "Activity"}</h1>
        <hr class="rule" />
        <p class="intro">What he's been using, and what he hasn't tried yet.</p>
      </header>

      {error && <p class="error" role="alert">{error}</p>}
      {!data && !error && <div class="loading" aria-busy="true" aria-label="Loading activity"><div class="skeleton heading" /><div class="skeleton line" /><div class="skeleton line short" /></div>}

      {data && (
        <>
          <div class="act-actions">
            <a class="btn ghost" href={data.path}>Open his page</a>
          </div>
          <div class="act-stats">
            <div class="stat">
              <span class="stat-value">{data.last_on_page ? formatDay(data.last_on_page, "America/Chicago") : "Not yet"}</span>
              <span class="stat-label">last on his page</span>
            </div>
            <div class="stat">
              <span class="stat-value">{data.done_this_week} of {data.done_this_week + data.open_this_week}</span>
              <span class="stat-label">done this week</span>
            </div>
            <div class="stat">
              <span class="stat-value">{data.touches_30d}</span>
              <span class="stat-label">touches in the last 30 days</span>
            </div>
          </div>

          <div class="act-grid">
            <section class="act-card" aria-labelledby="trend-h">
              <h2 id="trend-h">The last four weeks</h2>
              <p class="act-sub">A simple count of times he used the tools below.</p>
              <div class="trend" aria-hidden="true">
                {data.weeks.map((w) => (
                  <div class={w.current ? "bar now" : "bar"} key={w.start}>
                    <i style={{ height: `${Math.round((w.count / max) * 100)}%` }} />
                    <span>{w.label}<br />{w.count}</span>
                  </div>
                ))}
              </div>
              <p class="trend-note">{data.trend_note}</p>
            </section>
            {data.nudge && (
              <section class="act-card nudge" aria-labelledby="nudge-h">
                <p class="act-kicker" id="nudge-h">A kind nudge</p>
                <p>{data.nudge}</p>
              </section>
            )}
          </div>

          <section class="act-feat" aria-labelledby="used-h">
            <h2 id="used-h">Used in the last 30 days</h2>
            <p class="act-lead">Last used date and how often, from what the system can already see.</p>
            {data.used.length === 0 ? (
              <p class="empty">Nothing recorded for him in the last 30 days yet.</p>
            ) : (
              <table class="act-table">
                <thead>
                  <tr><th>Feature</th><th>Last used</th><th>Last 30 days</th></tr>
                </thead>
                <tbody>
                  {data.used.map((row) => (
                    <tr key={row.tool} class={row.private ? "priv" : undefined}>
                      <td class="name">{row.tool}{row.note && <span class="note">{row.note}</span>}</td>
                      <td class="when">{row.last_used ? formatDay(row.last_used, "America/Chicago") : "Not yet"}</td>
                      <td class="qty">{row.count_label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section class="act-feat" aria-labelledby="not-h">
            <h2 id="not-h">Hasn't tried yet</h2>
            <p class="act-lead">Nothing here is a mark against him. It's just what he hasn't reached for.</p>
            {data.unused.length === 0 ? (
              <p class="empty">He's reached for the main tools.</p>
            ) : (
              <ul class="unused">
                {data.unused.map((row) => (
                  <li key={row.tool}><span class="name">{row.tool}</span><span class="why">{row.why}</span></li>
                ))}
              </ul>
            )}
          </section>

          <p class="act-foot">{data.footer}</p>
        </>
      )}
    </div>
  );
}
