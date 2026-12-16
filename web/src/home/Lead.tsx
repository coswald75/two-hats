// The pastor's side: send anything to one man or all of them in a few taps, see how each man is doing,
// and read what they sent back. Sending here publishes at once: the pastor writing it is the approval.
// He can also preview exactly what the men will see, or save it as a draft and send it later.
import { useCallback, useEffect, useState } from "preact/hooks";
import { ApiError } from "../api";
import { home, when, type Content, type Draft, type LeadData, type Note, type SendType } from "./model";
import { NoteCard } from "./Today";
import { ErrorText } from "../ErrorText";
import { Loading } from "./Loading";

const TYPES: { type: SendType; label: string }[] = [
  { type: "assignment", label: "Ministry assignment" },
  { type: "devotional", label: "Read and reflect" },
  { type: "announcement", label: "A word from me" },
  { type: "todo", label: "To do" },
];

// Starting points, so sending something good takes ten seconds. Every one is editable before it goes.
const IDEAS: { label: string; type: SendType; title: string; body: string; scripture?: string }[] = [
  { label: "Visit a family", type: "assignment", title: "Visit one family this week", body: "Pick one family from your care list. Ask how they are really doing, ask how you can pray, and pray with them before you leave. Reply here with one thing you learned." },
  { label: "Call someone who's missing", type: "assignment", title: "Call someone we haven't seen lately", body: "Think of someone who has been missing on Sundays. Give them a call this week, not to scold, just to say you noticed and you care. Reply with how it went." },
  { label: "Encourage a brother", type: "assignment", title: "Encourage one of your brothers by name", body: "Go to the Brothers tab and cheer one of the men. Be specific about the grace of God you see in him." },
  { label: "Read and reflect", type: "devotional", title: "Read and reflect", body: "Read the passage slowly twice. Then reply with one sentence: what does this show you about the Chief Shepherd?", scripture: "1 Peter 5:1-4" },
  { label: "Prep for Sunday", type: "todo", title: "Get ready for Sunday", body: "Read the sermon text ahead of time and come ready to pray with people after the service." },
  { label: "Thank you", type: "announcement", title: "Thank you", body: "I want you to know I see what you are carrying, at work, at home and in the church. Thank you. It is not in vain." },
];


function messageKind(kind: string) {
  if (kind === "prayer_need") return "Prayer need, just for you";
  if (kind === "debrief") return "Meeting debrief";
  if (kind === "request") return "Request";
  if (kind === "pass_along") return "Passed along";
  return "Longer message";
}

function Composer({ men, sent }: { men: LeadData["men"]; sent: () => void }) {
  const [type, setType] = useState<SendType>("assignment");
  const [to, setTo] = useState("all");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [scripture, setScripture] = useState("");
  const [link, setLink] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const [previewing, setPreviewing] = useState(false);
  const preview: Note = { id: "preview", type, title: title.trim() || "Your title", body: body.trim() || null, scripture_ref: scripture.trim() || null, media_url: link.trim() || null, due_at: due ? `${due}T18:00:00.000Z` : null, sent_at: new Date().toISOString(), done: false, seen: false, replies: [] };
  const who = to === "all" ? "everyone" : men.find((m) => m.person_id === to)?.first_name ?? "him";

  const send = async (e: Event, draft = false) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      await home.send({ type, to, title, body: body || undefined, scripture_ref: scripture || undefined, media_url: link || undefined, due_on: due || undefined, draft });
      setTitle("");
      setBody("");
      setScripture("");
      setLink("");
      setDue("");
      setPreviewing(false);
      setStatus(draft ? `Saved as a draft for ${who}. Nobody sees it until you send it.` : to === "all" ? "Sent to everyone. It's at the top of their Today page." : `Sent to ${who}.`);
      sent();
    } catch (failure) {
      setStatus(failure instanceof ApiError ? failure.message : "Couldn't send that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="hb-card hb-form" onSubmit={send} aria-labelledby="send-title">
      <h2 id="send-title" class="hb-h2">Send to your men</h2>
      <p class="hb-muted small">It lands at the top of their Today page right away. Nothing is emailed or texted.</p>
      <div class="hb-ideas" aria-label="Start from an idea">
        {IDEAS.map((idea) => (
          <button type="button" class="hb-chip" key={idea.label} onClick={() => { setType(idea.type); setTitle(idea.title); setBody(idea.body); setScripture(idea.scripture ?? ""); }}>{idea.label}</button>
        ))}
      </div>
      <label class="hb-field"><span>To</span>
        <select value={to} onChange={(e) => setTo(e.currentTarget.value)}>
          <option value="all">Everyone</option>
          {men.filter((m) => !m.me).map((m) => <option key={m.person_id} value={m.person_id}>{m.name}</option>)}
        </select>
      </label>
      <label class="hb-field"><span>Kind</span>
        <select value={type} onChange={(e) => setType(e.currentTarget.value as SendType)}>
          {TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
        </select>
      </label>
      <label class="hb-field"><span>Title</span><input type="text" required maxLength={140} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
      <label class="hb-field"><span>Message</span><textarea rows={5} maxLength={8000} value={body} onInput={(e) => setBody(e.currentTarget.value)} /></label>
      <details class="hb-more">
        <summary>Add a passage, link or due date</summary>
        <label class="hb-field"><span>Scripture (optional)</span><input type="text" maxLength={200} placeholder="e.g. Acts 20:28-32" value={scripture} onInput={(e) => setScripture(e.currentTarget.value)} /></label>
        <label class="hb-field"><span>Link (optional, https://)</span><input type="url" maxLength={500} value={link} onInput={(e) => setLink(e.currentTarget.value)} /></label>
        <label class="hb-field"><span>Due (optional)</span><input type="date" value={due} onInput={(e) => setDue(e.currentTarget.value)} /></label>
      </details>
      {previewing && (
        <div class="hb-preview" aria-label="Preview">
          <p class="hb-kicker">What {who === "everyone" ? "each man" : who} will see</p>
          <NoteCard note={preview} own={false} reload={() => {}} />
        </div>
      )}
      <button class="hb-btn big" disabled={busy || !title.trim()}>{busy ? "Sending…" : `Send now to ${who}`}</button>
      <div class="hb-row">
        <button type="button" class="hb-btn ghost" disabled={!title.trim()} aria-pressed={previewing} onClick={() => setPreviewing(!previewing)}>{previewing ? "Hide preview" : "Preview"}</button>
        <button type="button" class="hb-btn ghost" disabled={busy || !title.trim()} onClick={(e) => send(e, true)}>Save as draft</button>
      </div>
      {status && <p class="hb-status" role="status">{status}</p>}
    </form>
  );
}

function DraftCard({ draft, changed }: { draft: Draft; changed: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const act = async (what: "publish" | "discard") => {
    if (what === "discard" && !confirm("Delete this draft?")) return;
    try {
      await (what === "publish" ? home.publish(draft.id) : home.discard(draft.id));
      changed();
    } catch (failure) {
      setStatus(failure instanceof ApiError ? failure.message : "Couldn't do that. Try again.");
    }
  };
  const note: Note = { id: draft.id, type: draft.type, title: draft.title, body: draft.body, scripture_ref: draft.scripture_ref, media_url: draft.media_url, due_at: draft.due_at, sent_at: draft.saved_at, done: false, seen: false, replies: [] };
  return (
    <article class="hb-card hb-sent">
      <p class="hb-kicker">Draft for {draft.audience} · saved {when(draft.saved_at)}</p>
      <p class="hb-note-title">{draft.title}</p>
      {open && <NoteCard note={note} own={false} reload={() => {}} />}
      <div class="hb-row tight">
        <button class="hb-btn" onClick={() => act("publish")}>Send now</button>
        <button class="hb-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide preview" : "Preview"}</button>
        <button class="hb-link small" onClick={() => act("discard")}>Delete</button>
      </div>
      {status && <p class="hb-status" role="status">{status}</p>}
    </article>
  );
}

function ManCard({ man, men, content, saved }: { man: LeadData["men"][number]; men: LeadData["men"]; content: Content | null; saved: () => void }) {
  const [role, setRole] = useState(man.role_title ?? "");
  const [brother, setBrother] = useState(man.brother_id ?? "");
  const pairedWith = men.find((m) => m.person_id === man.brother_id);
  const [week, setWeek] = useState(man.path_week ? String(man.path_week) : "");
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const weekTitle = content?.path.flatMap((p) => p.weeks).find((w) => man.current_week >= w.from && man.current_week <= w.to)?.title;

  const save = async (e: Event) => {
    e.preventDefault();
    try {
      await home.profile(man.person_id, { role_title: role || null, path_week: week ? Number(week) : null, ...(brother !== (man.brother_id ?? "") ? { brother_id: brother || null } : {}) });
      setEditing(false);
      setStatus("Saved.");
      saved();
    } catch (failure) {
      setStatus(failure instanceof ApiError ? failure.message : "Couldn't save that.");
    }
  };

  const quiet = !man.last_seen_at || Date.now() - new Date(man.last_seen_at).getTime() > 7 * 86_400_000;
  return (
    <article class="hb-card hb-man">
      <div class="hb-man-head">
        <span class="hb-avatar" aria-hidden="true">{man.name.split(" ").map((p) => p[0]).join("").slice(0, 2)}</span>
        <div>
          <p class="hb-note-title">{man.name}{man.me ? " (you)" : ""}</p>
          <p class="hb-muted small">{man.role_title ?? "No role set"} · {man.last_seen_at ? `last on ${when(man.last_seen_at)}` : "hasn't opened his page yet"}</p>
        </div>
      </div>
      {quiet && !man.me && <p class="hb-flag">Quiet for a while. A call from you might mean a lot.</p>}
      <ul class="hb-stats">
        <li><strong>{man.current_week}</strong><span>path week</span></li>
        <li><strong>{man.weeks_done}</strong><span>weeks done</span></li>
        <li><strong>{man.notes_done}/{man.notes_total}</strong><span>notes done</span></li>
        <li><strong>{man.palace_known}</strong><span>palace</span></li>
        <li><strong>{man.care_this_week}</strong><span>cared for this week</span></li>
      </ul>
      <p class="hb-muted small">{pairedWith ? `Paired with ${pairedWith.first_name}.` : "Not paired with a brother yet."} {man.care_four_weeks > 0 ? `${man.care_four_weeks} ${man.care_four_weeks === 1 ? "person" : "people"} cared for in the last four weeks.` : ""}</p>
      {weekTitle && <p class="hb-muted small">Now on: {weekTitle}</p>}
      {man.pastor_prayers.map((p) => <p class="hb-reply pastor" key={p.id}><span>Prayer request, just for you · {when(p.at)}</span>{p.body}</p>)}
      {(man.line_messages ?? []).map((msg) => <p class={msg.kind === "prayer_need" ? "hb-reply pastor" : "hb-reply"} key={msg.id}><span>{messageKind(msg.kind)} · {when(msg.at)}</span>{msg.body}</p>)}
      {man.replies.map((r, i) => <p class="hb-reply" key={i}><span>Replied to "{r.title}" · {when(r.at)}</span>{r.body}</p>)}
      {man.shared_answers.map((a, i) => <p class="hb-reply" key={`a${i}`}><span>Practice answer, week {a.week} · {when(a.at)}</span>{a.body}</p>)}
      <div class="hb-row tight">
        <a class="hb-link" href={man.path}>Open his page</a>
        <button class="hb-link" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Role, week and brother"}</button>
      </div>
      {editing && (
        <form class="hb-form" onSubmit={save}>
          <label class="hb-field"><span>Church role (shown on the team's private pages)</span><input type="text" maxLength={80} placeholder="e.g. Elder, Pastoral intern, Deacon" value={role} onInput={(e) => setRole(e.currentTarget.value)} /></label>
          <label class="hb-field"><span>Put him on path week (blank lets him move himself)</span><input type="number" min={1} max={104} value={week} onInput={(e) => setWeek(e.currentTarget.value)} /></label>
          <label class="hb-field"><span>His brother (they pray for and check on each other)</span>
            <select value={brother} onChange={(e) => setBrother(e.currentTarget.value)}>
              <option value="">No one yet</option>
              {men.filter((m) => m.person_id !== man.person_id).map((m) => <option key={m.person_id} value={m.person_id}>{m.name}</option>)}
            </select>
          </label>
          <button class="hb-btn">Save</button>
        </form>
      )}
      {status && <p class="hb-status" role="status">{status}</p>}
    </article>
  );
}

export function Lead({ content }: { content: Content | null }) {
  const [data, setData] = useState<LeadData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    home.lead().then(setData).catch((failure) => setError(failure instanceof ApiError ? failure.message : "Couldn't load the team."));
  }, []);
  useEffect(load, [load]);

  if (error) return <ErrorText text={error} home />;
  if (!data) return <Loading label="Loading your team: each man's week, notes and drafts…" />;
  const archive = async (id: string) => {
    if (!confirm("Take this off their pages?")) return;
    await home.archive(id).catch(() => {});
    load();
  };
  return (
    <>
      <section class="hb-hero small">
        <h1>Lead</h1>
        <p class="hb-muted">"Shepherd the flock of God that is among you." 1 Peter 5:2. Send, see and respond. Only you see this tab.</p>
      </section>
      <Composer men={data.men} sent={load} />
      <section aria-labelledby="inbox-title">
        <h2 id="inbox-title" class="hb-h2">Messages from the phone line</h2>
        <p class="hb-muted small">When a man presses 2, his message lands here. If the line cannot answer and he says yes, that question lands here too. Prayer needs stay on this tab only. Nothing on this list is emailed.</p>
        {(data.messages ?? []).length === 0 && <p class="hb-empty">No longer messages yet. The men can press 2 on the call line to leave one.</p>}
        {(data.messages ?? []).map((msg) => (
          <article class="hb-card hb-sent" key={msg.id}>
            <p class="hb-kicker">{msg.name} · {messageKind(msg.kind)} · {when(msg.at)}</p>
            <p class={msg.kind === "prayer_need" ? "hb-reply pastor" : "hb-reply"}>{msg.body}</p>
          </article>
        ))}
      </section>
      {data.drafts.length > 0 && (
        <section aria-labelledby="drafts-title">
          <h2 id="drafts-title" class="hb-h2">Drafts</h2>
          <p class="hb-muted small">Only you see these. Send when you're ready.</p>
          {data.drafts.map((d) => <DraftCard key={d.id} draft={d} changed={load} />)}
        </section>
      )}
      <section aria-labelledby="team-title">
        <h2 id="team-title" class="hb-h2">Your men</h2>
        {data.men.map((m) => <ManCard key={`${m.person_id}:${m.brother_id ?? ""}`} man={m} men={data.men} content={content} saved={load} />)}
      </section>
      <section aria-labelledby="sent-title">
        <h2 id="sent-title" class="hb-h2">What you've sent</h2>
        {data.sent.length === 0 && <p class="hb-empty">Nothing yet. Start with one of the ideas above.</p>}
        {data.sent.map((s) => (
          <article class="hb-card hb-sent" key={s.id}>
            <p class="hb-kicker">{s.audience} · {when(s.sent_at)}</p>
            <p class="hb-note-title">{s.title}</p>
            <p class="hb-muted small">Seen by {s.seen} of {s.of} · done by {s.done} · {s.replies} {s.replies === 1 ? "reply" : "replies"}</p>
            <button class="hb-link small" onClick={() => archive(s.id)}>Take it down</button>
          </article>
        ))}
      </section>
    </>
  );
}
