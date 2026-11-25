// Each team man's home page on the board lives at /<church>/<first initial + last name>, such as
// /providence/jsmith. Names are lowercased to letters only; a second man with the same handle in a
// church gets a number (jsmith2), in the order the men were added to the call line.

/** The board's own top-level pages, never read as a church. */
const RESERVED = new Set(["api", "bots", "onboarding", "podcasts", "library", "team", "drafts", "pathway", "this-week", "sign-in", "connectors"]);

const letters = (value: string | null | undefined) => (value ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");

/** The church's first word: "Providence Community Church" is "providence". */
export function churchPathSlug(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/).map(letters).find(Boolean);
  return first && !RESERVED.has(first) ? first : "church";
}

/** First initial and last name, letters only. */
export function handleBase(first: string | null | undefined, last: string | null | undefined): string {
  const initial = letters(first).slice(0, 1);
  const surname = letters(last);
  return surname ? `${initial}${surname}` : letters(first) || "member";
}

/** Handles for men already in their stable order. A repeat gets 2, 3 and so on. */
export function assignHandles<T extends { first_name: string | null; last_name: string | null }>(men: T[]): Array<T & { handle: string }> {
  const taken = new Set<string>();
  return men.map((man) => {
    const base = handleBase(man.first_name, man.last_name);
    let handle = base;
    for (let n = 2; taken.has(handle); n += 1) handle = `${base}${n}`;
    taken.add(handle);
    return { ...man, handle };
  });
}

const HOME_PATH = /^\/([a-z]+)\/([a-z]+[0-9]*)\/?$/;
const ACTIVITY_PATH = /^\/([a-z]+)\/([a-z]+[0-9]*)\/activity\/?$/;

/** The church and handle in a home page address, or null for any other page. */
export function parseHomePath(pathname: string): { church: string; handle: string } | null {
  const match = pathname.match(HOME_PATH);
  if (!match || RESERVED.has(match[1]!)) return null;
  return { church: match[1]!, handle: match[2]! };
}

/** The church and handle in a leader-only Activity address. */
export function parseActivityPath(pathname: string): { church: string; handle: string } | null {
  const match = pathname.match(ACTIVITY_PATH);
  if (!match || RESERVED.has(match[1]!)) return null;
  return { church: match[1]!, handle: match[2]! };
}

export const homePath = (church: string, handle: string) => `/${church}/${handle}`;
export const activityPath = (church: string, handle: string) => `/${church}/${handle}/activity`;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export const CHAT_TURN_MAX = 1_500;
export const CHAT_TURNS_MAX = 12;
