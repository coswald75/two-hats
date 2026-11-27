// Plain-text helpers for Build your own voicing. fitVoiceChars lives with the page helpers so a saved
// script and a newly written one share one cut.

const PIECE_CHARS = 4_000; // well under ElevenLabs' per-request limit

export { fitVoiceChars } from "../src/builder-plan.ts";

/** A short reason from an ElevenLabs error body. No key, no spoken text. */
export function voiceFailureNote(status: number, body: string): string {
  let detail = "";
  try {
    const data = JSON.parse(body) as { detail?: unknown };
    const d = data.detail;
    if (typeof d === "string") detail = d;
    else if (Array.isArray(d)) {
      detail = d.map((item) => (item && typeof item === "object" && "msg" in item ? String((item as { msg: unknown }).msg) : "")).filter(Boolean).join("; ");
    } else if (d && typeof d === "object") {
      const row = d as { status?: unknown; message?: unknown };
      detail = [row.status, row.message].filter((part) => typeof part === "string" && part).join(": ");
    }
  } catch {
    detail = "";
  }
  detail = detail.replace(/\b(?:sk|xi)_[A-Za-z0-9_-]{8,}\b/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
  return detail ? `${status}: ${detail}` : String(status);
}

/** What Brian reads: his edited script, with dashes the voice would stumble on smoothed out. */
export function voiceText(script: string) {
  return script.replace(/\r\n/g, "\n").replace(/[ \t]*\u2014[ \t]*/g, ", ").replace(/\u2013/g, "-").replace(/\n{3,}/g, "\n\n").trim();
}

/** Splits a script into pieces the voice service takes in one request, at paragraph, then sentence, ends. */
export function pieces(text: string, max = PIECE_CHARS): string[] {
  const out: string[] = [];
  let cur = "";
  const push = (part: string, sep: string) => {
    if (!part) return;
    if (cur && cur.length + sep.length + part.length > max) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}${sep}${part}` : part;
  };
  for (const para of text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (para.length <= max) {
      push(para, "\n\n");
      continue;
    }
    for (const sentence of para.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [para]) {
      const s = sentence.trim();
      if (s.length <= max) push(s, " ");
      else for (let i = 0; i < s.length; i += max) push(s.slice(i, i + max), " ");
    }
  }
  if (cur) out.push(cur);
  return out;
}

