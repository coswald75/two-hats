// The relational weld: cheer a brother by name, ask for prayer, tell what God did, and pray for each other.
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../api";
import { home, when, type HomeData, type Post } from "./model";
import { BrotherCard, CareLog } from "./Week";

const KINDS: { kind: Post["kind"]; label: string; hint: string }[] = [
  { kind: "cheer", label: "Cheer a brother", hint: "What did you see God doing in him? Be specific." },
  { kind: "prayer", label: "Ask for prayer", hint: "What can your brothers carry with you this week?" },
  { kind: "win", label: "Share a win", hint: "A visit that went well, a text that landed, a prayer answered." },
];

export function Brothers({ data, reload }: { data: HomeData; reload: () => void }) {
  const own = data.me.own;
  const me = data.me.person_id;
  const [kind, setKind] = useState<Post["kind"]>("cheer");
  const [about, setAbout] = useState<string>("");
  const [body, setBody] = useState("");
  const [pastorOnly, setPastorOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const others = data.brothers.filter((b) => b.person_id !== me);

  useEffect(() => {
    const pending = sessionStorage.getItem("th-cheer-for");
    if (pending) {
      sessionStorage.removeItem("th-cheer-for");
      setKind("cheer");
      setAbout(pending);
      setTimeout(() => document.getElementById("wall-body")?.focus(), 50);
    }
  }, []);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      await home.post(kind, body, kind === "cheer" ? about : null, kind === "prayer" && pastorOnly);
      setBody("");
      setPastorOnly(false);
      setStatus(kind === "cheer" ? "Sent. He'll see it on his page." : kind === "prayer" ? (pastorOnly ? "Sent to your pastor only." : "Your brothers will pray.") : "Shared. Thank God for it.");
      reload();
    } catch (failure) {
      setStatus(failure instanceof ApiError ? failure.message : "Couldn't post that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (p: Post) => {
    await home.pray(p.id, !p.i_prayed).catch(() => {});
    reload();
  };
  const remove = async (p: Post) => {
    if (!confirm("Take this post down?")) return;
    await home.hide(p.id).catch(() => {});
    reload();
  };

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
            {own && !b.me && <button class="hb-link" onClick={() => { setKind("cheer"); setAbout(b.person_id); document.getElementById("wall-body")?.focus(); }}>Cheer</button>}
          </div>
        ))}
      </section>

      {forMe.length > 0 && (
        <section class="hb-card hb-for-me" aria-labelledby="for-me">
          <h2 id="for-me" class="hb-h2">Your brothers said</h2>
          {forMe.slice(0, 3).map((p) => <p key={p.id} class="hb-quote">"{p.body}" <span>{p.author}, {when(p.created_at)}</span></p>)}
        </section>
      )}

      {own && (
        <form class="hb-card hb-form" onSubmit={submit}>
          <div class="hb-seg" role="tablist">
            {KINDS.map((k) => <button type="button" key={k.kind} role="tab" aria-selected={kind === k.kind} class={kind === k.kind ? "on" : ""} onClick={() => setKind(k.kind)}>{k.label}</button>)}
          </div>
          {kind === "cheer" && (
            <label class="hb-field"><span>Which brother?</span>
              <select value={about} required onChange={(e) => setAbout(e.currentTarget.value)}>
                <option value="">Pick a brother</option>
                {others.map((b) => <option key={b.person_id} value={b.person_id}>{b.first_name} {b.last_name}</option>)}
              </select>
            </label>
          )}
          <label class="hb-field"><span>{KINDS.find((k) => k.kind === kind)!.hint}</span><textarea id="wall-body" rows={3} maxLength={1000} value={body} onInput={(e) => setBody(e.currentTarget.value)} /></label>
          {kind === "prayer" && <label class="hb-check"><input type="checkbox" checked={pastorOnly} onChange={(e) => setPastorOnly(e.currentTarget.checked)} /> Just my pastor, not the whole team</label>}
          <button class="hb-btn" disabled={busy || !body.trim() || (kind === "cheer" && !about)}>{busy ? "Posting…" : "Post"}</button>
          {status && <p class="hb-status" role="status">{status}</p>}
        </form>
      )}

      <section aria-labelledby="wall-title">
        <h2 id="wall-title" class="hb-h2">The wall</h2>
        {data.wall.length === 0 && <p class="hb-empty">Be the first. Cheer a brother by name.</p>}
        {data.wall.map((p) => (
          <article class={`hb-card hb-post ${p.kind}`} key={p.id}>
            <p class="hb-kicker">
              {p.kind === "cheer" ? `${p.author} cheered ${p.about}` : p.kind === "win" ? `${p.author} shared a win` : `${p.author} asked for prayer${p.pastor_only ? " (pastor only)" : ""}`} · {when(p.created_at)}
            </p>
            <p class="hb-post-body">{p.body}</p>
            <div class="hb-row tight">
              {p.kind === "prayer" && own && <button class={p.i_prayed ? "hb-chip on" : "hb-chip"} onClick={() => toggle(p)}>{p.i_prayed ? "✓ I prayed" : "I prayed"}{p.prayed ? ` · ${p.prayed}` : ""}</button>}
              {p.kind === "prayer" && !own && p.prayed > 0 && <span class="hb-chip">{p.prayed} prayed</span>}
              {(p.mine || data.me.can_lead) && <button class="hb-link small" onClick={() => remove(p)}>Take down</button>}
            </div>
          </article>
        ))}
      </section>

      <CareLog data={data} reload={reload} />
    </>
  );
}
