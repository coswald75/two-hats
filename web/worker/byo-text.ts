// Plain-text helpers for Build your own voicing. No imports, so the tests can load them directly.

const PIECE_CHARS = 4_000; // well under ElevenLabs' per-request limit

/** Cuts a script so a demo voicing can read it, at a sentence end when one is in reach. */
export function fitVoiceChars(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (max <= 0) return "";
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (end > max * 0.5 ? cut.slice(0, end + 1) : cut).trim();
}

/**
 * The reason code from an ElevenLabs error, such as api_key_id_used_as_api_key.
 * The message is ignored: it can echo a key. Returns nothing when there is no code.
 */
export function voiceFailureReason(body: string): string | undefined {
  let data: { detail?: unknown };
  try {
    data = JSON.parse(body) as { detail?: unknown };
  } catch {
    return undefined;
  }
  const d = data.detail;
  if (!d || typeof d !== "object" || Array.isArray(d)) return undefined;
  const row = d as { status?: unknown; code?: unknown };
  const codes = [row.status, row.code].filter((part): part is string => typeof part === "string" && /^[a-z0-9_]+$/i.test(part));
  const unique = [...new Set(codes)];
  return unique.length ? unique.join(" ") : undefined;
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

