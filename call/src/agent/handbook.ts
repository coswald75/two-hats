// The church's leader handbook, for the Providence Web Bot only. The text lives in Cloudflare KV
// (CHURCH_DOCS, key handbook:<church id>), uploaded from the vault with phones and private emails
// stripped. It is never in this repo, never in the demo, and never on the phone line or texts.
import type { Env } from "../env.ts";
import { provbotChurchId } from "./church.ts";
import type { CallerRecord } from "./types.ts";

export const HANDBOOK_TOOL = {
  name: "leader_handbook",
  description:
    "Providence's PCC Leader Handbook: how each ministry runs (A/V, counseling, care couples, child dedication, coffee, communion, community groups, greeters, His Kids, huddles, Jos1.89, marriage, Mom University, potlucks, pre-service prayer, security, worship), who leads it, forms, schedules, and open questions. Call it for any church admin or ministry-process question. Pass a few keywords; an empty query returns the table of contents.",
  input_schema: { type: "object" as const, properties: { query: { type: "string", description: "Keywords, like 'greeter team schedule' or 'child dedication steps'." } } },
};

const STOP = new Set(["the", "and", "for", "with", "what", "how", "who", "does", "our", "are", "about", "that", "this", "from", "into", "when", "where", "which", "team", "ministry"]);
const SECTION_MAX = 9_000;
const TOTAL_MAX = 20_000;

export const handbookKey = (churchId: string) => `handbook:${churchId}`;

/** Only a known Providence man on the web chat, and only when the store is bound. Never the demo. */
export function handbookAllowed(env: Pick<Env, "CHURCH_DOCS" | "PROVBOT_CHURCH_ID">, caller: CallerRecord): boolean {
  return Boolean(env.CHURCH_DOCS && caller.known && !caller.demo && caller.churchId && caller.churchId === provbotChurchId(env));
}

export interface Section {
  heading: string;
  body: string;
}

export function sections(text: string): Section[] {
  const out: Section[] = [];
  let current: Section = { heading: "Introduction", body: "" };
  for (const line of text.split("\n")) {
    if (/^##\s/.test(line)) {
      if (current.body.trim()) out.push(current);
      current = { heading: line.replace(/^#+\s*/, "").trim(), body: `${line}\n` };
    } else current.body += `${line}\n`;
  }
  if (current.body.trim()) out.push(current);
  return out;
}

export function searchHandbook(text: string, query: string): string {
  const all = sections(text);
  if (!all.length) return "The handbook is empty.";
  const words = query.toLowerCase().split(/[^a-z0-9.]+/).filter((w) => w.length >= 3 && !STOP.has(w));
  if (!words.length) return `PCC Leader Handbook sections: ${all.map((s) => s.heading).join("; ")}. Ask again with keywords for the section you need.`;
  const scored = all
    .map((s) => {
      const head = s.heading.toLowerCase();
      const body = s.body.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (head.includes(w)) score += 10;
        score += Math.min(body.split(w).length - 1, 8);
      }
      return { s, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!scored.length) return `Nothing in the handbook matched. Its sections: ${all.map((s) => s.heading).join("; ")}.`;
  let out = "From the PCC Leader Handbook (internal, for leaders):\n\n";
  for (const { s } of scored) {
    const piece = s.body.trim().slice(0, SECTION_MAX);
    if (out.length + piece.length > TOTAL_MAX) break;
    out += `${piece}\n\n`;
  }
  return out.trim();
}

export async function handbookTool(env: Env, caller: CallerRecord, query: string): Promise<string> {
  if (!handbookAllowed(env, caller)) return "The leader handbook is not available here.";
  const text = await env.CHURCH_DOCS!.get(handbookKey(caller.churchId!));
  if (!text) return "The leader handbook has not been loaded yet. Say so, and do not invent the answer.";
  return searchHandbook(text, query);
}
