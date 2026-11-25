// A lesson, full screen, in big serif type. "Read it to me" uses the phone's own voice, one paragraph at
// a time, so a man can listen on the drive until the recorded version is ready.
import { useEffect, useRef, useState } from "preact/hooks";
import { audioSrc, heard, type AudioMeta, type Lesson } from "./model";

const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  return voices.find((v) => /Aaron|Daniel|Alex|Evan|Nathan|Tom/i.test(v.name) && v.lang === "en-US") ?? voices.find((v) => v.lang === "en-US") ?? voices[0];
}

export function Reader({ lesson, audio, onClose }: { lesson: Lesson; audio: AudioMeta | null; onClose: () => void }) {
  const [at, setAt] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  const [size, setSize] = useState(20);
  const playing = useRef(false);
  const refs = useRef<(HTMLParagraphElement | null)[]>([]);

  const stop = () => {
    playing.current = false;
    if (canSpeak) window.speechSynthesis.cancel();
    setAt(null);
    setPaused(false);
  };

  const speakFrom = (index: number) => {
    if (!canSpeak) return;
    window.speechSynthesis.cancel();
    playing.current = true;
    setPaused(false);
    const say = (i: number) => {
      if (!playing.current || i >= lesson.paragraphs.length) {
        if (i >= lesson.paragraphs.length) stop();
        return;
      }
      setAt(i);
      refs.current[i]?.scrollIntoView({ block: "center", behavior: "smooth" });
      const u = new SpeechSynthesisUtterance(lesson.paragraphs[i]!.replace(/[*_#]/g, ""));
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.rate = rate;
      u.onend = () => say(i + 1);
      window.speechSynthesis.speak(u);
    };
    say(index);
  };

  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      playing.current = false;
      if (canSpeak) window.speechSynthesis.cancel();
    };
  }, [onClose]);

  return (
    <div class="hb-reader" role="dialog" aria-modal="true" aria-labelledby="reader-title">
      <header class="hb-reader-top">
        <button class="hb-link" onClick={onClose}>← Back</button>
        <div class="hb-row tight">
          <button class="hb-link" aria-label="Smaller text" onClick={() => setSize(Math.max(16, size - 2))}>A−</button>
          <button class="hb-link" aria-label="Larger text" onClick={() => setSize(Math.min(30, size + 2))}>A+</button>
        </div>
      </header>
      <div class="hb-reader-body" style={{ fontSize: `${size}px` }}>
        <p class="hb-kicker">Theology · week {lesson.week} · about {lesson.minutes} minutes</p>
        <h1 id="reader-title">{lesson.title}</h1>
        {lesson.paragraphs.map((p, i) => (
          <p key={i} ref={(el) => { refs.current[i] = el; }} class={at === i ? "now" : undefined} onClick={() => at !== null && speakFrom(i)}>{p.replace(/\*\*/g, "")}</p>
        ))}
        <p class="hb-muted small">Scripture quotations are from the ESV® Bible, copyright © 2001 by Crossway. Used by permission.</p>
      </div>
      {audio && (
        <footer class="hb-player">
          <audio controls autoPlay={false} preload="none" src={audioSrc(audio.id)} onPlay={() => heard(audio.id, lesson.title)} aria-label={`Listen: ${lesson.title}`} />
          <p class="hb-muted small">Recorded audio. It keeps playing with the screen locked.</p>
        </footer>
      )}
      {!audio && canSpeak && (
        <footer class="hb-player">
          {at === null ? (
            <button class="hb-btn big" onClick={() => speakFrom(0)}>▶ Read it to me</button>
          ) : (
            <div class="hb-row">
              {paused ? (
                <button class="hb-btn" onClick={() => { window.speechSynthesis.resume(); setPaused(false); }}>▶ Resume</button>
              ) : (
                <button class="hb-btn" onClick={() => { window.speechSynthesis.pause(); setPaused(true); }}>❚❚ Pause</button>
              )}
              <button class="hb-btn ghost" onClick={stop}>Stop</button>
            </div>
          )}
          <label class="hb-rate">
            Speed
            <select value={rate} onChange={(e) => { setRate(Number(e.currentTarget.value)); if (at !== null) setTimeout(() => speakFrom(at), 0); }}>
              <option value={0.9}>Slower</option>
              <option value={1}>Normal</option>
              <option value={1.15}>Faster</option>
              <option value={1.3}>Fastest</option>
            </select>
          </label>
          <p class="hb-muted small">Keep the screen on while it reads. Tap any paragraph to jump there.</p>
        </footer>
      )}
    </div>
  );
}
