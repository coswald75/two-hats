// Read-only browse of public sermon audio and the teaching library for the episode builder.
// publish_hold is filtered here because the service role bypasses RLS. fidelis_*, private study,
// tokens, OAuth, and lead tables are never read. Nothing here writes.
import { libraryHits, libraryRpcBody, searchTerm, sermonHits, sermonPath, type SermonHit, type TextHit } from "../src/builder-plan";
import { TeamRefusal, type Viewer } from "./team";

export interface BrowseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface Catalog {
  men: { id: string; name: string }[];
  sermons: SermonHit[];
  texts: TextHit[];
  term: string;
  sermons_ready: boolean;
  texts_ready: boolean;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > 1_000_000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function rest(env: BrowseEnv, path: string, init?: RequestInit): Promise<unknown | null> {
  const base = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !key) return null;
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        accept: "application/json",
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  return readJson(response);
}

export async function browseCatalog(env: BrowseEnv, viewer: Viewer, rawQuery: string): Promise<Catalog> {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can do that.");
  const term = searchTerm(rawQuery);
  const men = viewer.r.men.map((man) => ({ id: man.person_id, name: `${man.first_name} ${man.last_name}`.trim() }));
  const configured = !!(env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  if (!configured) return { men, sermons: [], texts: [], term, sermons_ready: false, texts_ready: false };
  const [sermonRows, sermonTextRows, libraryRows] = await Promise.all([
    rest(env, sermonPath("audio", term, term ? 20 : 12)),
    term ? rest(env, sermonPath("text", term, 8)) : Promise.resolve([]),
    term ? rest(env, "/rest/v1/rpc/search_library_text", { method: "POST", body: JSON.stringify(libraryRpcBody(term)) }) : Promise.resolve([]),
  ]);
  const sermons = (sermonHits(sermonRows, "audio") as SermonHit[]).filter((hit): hit is SermonHit => "audio" in hit);
  const texts = [
    ...(sermonHits(sermonTextRows, "text") as TextHit[]).filter((hit): hit is TextHit => "kind" in hit),
    ...libraryHits(libraryRows),
  ].slice(0, 12);
  return {
    men,
    sermons: sermons.slice(0, 12),
    texts,
    term,
    sermons_ready: sermonRows !== null,
    texts_ready: !term || libraryRows !== null || sermonTextRows !== null,
  };
}
