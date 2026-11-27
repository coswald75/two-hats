// "Build your own" on Podcast Planning: the pastor says what he wants an episode to be about and to
// accomplish; Sonnet writes a spoken script; he edits it; Brian voices it as a private draft he can play
// here. A draft is never added to the men's feed from this card.
import { useEffect, useState } from "preact/hooks";
import { ApiError, byoApi, type ByoDemoCaps, type ByoDraft, type ByoView, type VoiceNoteBody } from "./api";

const words = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);
const mins = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
const drafts = (n: number) => `${n} voiced ${n === 1 ? "draft" : "drafts"}`;

/** The open demo's voicing allowance, in the same words the limit message uses. */
export function demoVoicingsLeft(demo: ByoDemoCaps): string {
  if (demo.voicings_left_all === 0) return `Everyone trying the demo has used today's ${drafts(demo.voicings_per_day)}. It resets tomorrow.`;
  if (demo.voicings_left_mine === 0) return `You've used your ${drafts(demo.voicings_per_visitor)} for today. It resets tomorrow.`;
  return `${drafts(demo.voicings_left_mine)} left for you today, of ${demo.voicings_per_visitor}.`;
}

/** The open demo's rules for voicing, said once. */
export const demoVoicingRules = (demo: ByoDemoCaps) =>
  `In this demo Brian can voice up to ${drafts(demo.voicings_per_visitor)} a day for you, up to ${demo.voice_chars.toLocaleString("en-US")} characters each (${demo.voicings_per_day} across everyone today). They stay on this page and are not added to the feed.`;

const stamp = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

export function BuildYourOwn({ embedded = false, scriptText, onScript, voiceNote }: { embedded?: boolean; scriptText?: string; onScript?: (script: string) => void; voiceNote?: VoiceNoteBody }) {
  const [view, setView] = useState<ByoView | null>(null);
  const [prompt, setPrompt] = useState("");
  const [ownScript, setOwnScript] = useState("");
  const script = scriptText ?? ownScript;
  const setScript = (next: string) => {
    if (next !== script) setError(null);
    if (onScript) onScript(next);
    else setOwnScript(next);
  };
  const [writing, setWriting] = useState(false);
  const [voicing, setVoicing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ByoDraft | null>(null);
  const load = () => byoApi.view().then(setView, () => setView(null));
  useEffect(() => { load(); }, []);
  if (!view) return null;
  const count = words(script);
  const voiceCap = view.demo?.voice_chars ?? null;
  const shortLine = voiceCap == null ? "" : "Good morning, men. Take one quiet evening this week, and read Hebrews 4:9-10.".slice(0, voiceCap).trim();
  const overDemo = voiceCap != null && script.length > voiceCap;
  const tooLong = count > view.limits.script_words;
  const write = async (shorter = false) => {
    setWriting(true);
    setError(null);
    const cap = view.demo?.voice_chars;
    const limit = cap ? ` Keep the spoken script under ${cap} characters.` : "";
    const room = Math.max(0, view.limits.prompt_chars - limit.length);
    const body = shorter && script.trim() ? `Rewrite this shorter, same point.\n\n${script}` : prompt.trim();
    const ask = `${body.slice(0, room)}${limit}`.trim();
    try {
      const r = await byoApi.script(ask);
      setScript(r.script);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't write the script. Try again.");
    } finally {
      setWriting(false);
    }
  };
  const voice = async () => {
    setVoicing(true);
    setError(null);
    try {
      const { draft } = await byoApi.voice(script, voiceNote);
      setFresh(draft);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't voice it. Try again.");
    } finally {
      setVoicing(false);
    }
  };
  return (
    <section class={embedded ? "byo in-builder" : "byo"} aria-labelledby="byo-h">
      <p class="tf-kicker">Podcast</p>
      <h2 id="byo-h">Build your own</h2>
      <p class="tf-lead">{embedded
        ? "One segment of the episode above. Say what this part should do. Two Hats writes a script you can edit, then Brian can voice it on its own or with the rest of the episode. Drafts stay on this page. They are not added to the men's feed."
        : "Say what you want an episode to be about and what you want it to accomplish. Two Hats writes a script for you to edit, then Brian voices it as a private draft. Drafts stay here; they don't go to the men's feed."}</p>
      {view.demo && <p class="byo-meta">{demoVoicingRules(view.demo)} {demoVoicingsLeft(view.demo)}</p>}
      <p class="pp-label" id="byo-prompt-l">Your instructions</p>
      <textarea
        id="byo-prompt"
        aria-labelledby="byo-h byo-prompt-l"
        class="byo-prompt"
        rows={4}
        maxLength={view.limits.prompt_chars}
        value={prompt}
        placeholder={view.demo ? shortLine : "A 5-minute episode for the men on keeping the Sabbath when work runs long. Encourage them, give one practical step, and end with Hebrews 4:9-10."}
        onInput={(e) => setPrompt(e.currentTarget.value)}
      />
      {view.demo && shortLine && (
        <div class="byo-row">
          <button type="button" class="quiet" onClick={() => setScript(shortLine)}>Use a short line ({shortLine.length.toLocaleString("en-US")} characters)</button>
          <span class="byo-meta">Fits this visit's voicing limit of {view.demo.voice_chars.toLocaleString("en-US")} characters.</span>
        </div>
      )}
      <div class="byo-row">
        <button class="pp-ship-btn" disabled={writing || voicing || !prompt.trim() || view.scripts_left === 0} onClick={() => write(false)}>
          {writing ? "Writing the script… (about 30 seconds)" : script ? "Write a new script" : "Write the script"}
        </button>
        {view.demo && script.trim() && (
          <button type="button" class="quiet" disabled={writing || voicing || view.scripts_left === 0} onClick={() => write(true)}>Make it shorter</button>
        )}
        <span class="byo-meta">{prompt.length.toLocaleString("en-US")} / {view.limits.prompt_chars.toLocaleString("en-US")} characters · {view.scripts_left} scripts left today</span>
      </div>
      {script && (
        <>
          <label class="pp-label" for="byo-script">Script (edit anything before it's voiced)</label>
          <textarea id="byo-script" class="byo-script" rows={16} value={script} onInput={(e) => setScript(e.currentTarget.value)} />
          <div class="byo-row">
            <button class={tooLong || overDemo || !view.voicing_ready ? "pp-ship-btn locked" : "pp-ship-btn"} disabled={voicing || writing || tooLong || overDemo || !view.voicing_ready || view.voicings_left === 0 || !script.trim()} onClick={voice}>
              {voicing ? "Voicing with Brian… (a few minutes for a long script)" : "Voice it with Brian"}
            </button>
            <span class={tooLong || overDemo ? "byo-meta pp-warn-small" : "byo-meta"}>
              {view.demo
                ? `${script.length.toLocaleString("en-US")} / ${view.demo.voice_chars.toLocaleString("en-US")} characters`
                : `${count.toLocaleString("en-US")} of ${view.limits.script_words.toLocaleString("en-US")} words`}
              {" "}· about {Math.max(1, Math.round(count / 150))} min · {view.demo ? demoVoicingsLeft(view.demo) : `${view.voicings_left} ${view.voicings_left === 1 ? "voicing" : "voicings"} left today`}
            </span>
          </div>
          {!view.voicing_ready && (view.demo
            ? <p class="pp-why">Voicing is resting right now in the demo; try again later or read the script.</p>
            : <p class="pp-why">Voicing isn't connected yet. <a href="/connectors">Add an ElevenLabs key on Connectors.</a></p>)}
        </>
      )}
      {error && <p class="error" role="alert">{error}</p>}
      {fresh && (
        <div class="byo-fresh" role="status">
          <p><strong>{fresh.title}</strong> · {mins(fresh.seconds)} · private draft{fresh.for_label ? ` · For ${fresh.for_label}` : ""}</p>
          <audio controls preload="metadata" src={byoApi.audioUrl(fresh.id)} />
        </div>
      )}
      {view.drafts.filter((d) => d.id !== fresh?.id).length > 0 && (
        <details class="byo-drafts">
          <summary>Your recent drafts ({view.drafts.filter((d) => d.id !== fresh?.id).length})</summary>
          <ol>
            {view.drafts.filter((d) => d.id !== fresh?.id).map((d) => (
              <li key={d.id}>
                <span class="tf-t">{d.title}</span>
                <span class="tf-m">{stamp(d.made_at)} · {mins(d.seconds)} · {d.words.toLocaleString("en-US")} words{d.for_label ? ` · For ${d.for_label}` : ""}</span>
                <audio controls preload="none" src={byoApi.audioUrl(d.id)} />
              </li>
            ))}
          </ol>
          <p class="tf-sub">{view.demo ? "Demo drafts are cleared after 24 hours." : "Drafts are kept for 30 days."} Publishing a draft to the men's feed isn't part of this yet.</p>
        </details>
      )}
    </section>
  );
}
