// The team's private audio: streamed from AUDIO_KV in 1 MiB chunks, with Range support so iPhones can
// seek and play on a locked screen. Two ways in: a signed-in man in the browser, or his own private feed
// link in a podcast app (Apple Podcasts, Overcast, CarPlay). Nothing here is public.
import catalog from "./content/audio.json";
import { shippedAudio, shippedFeed } from "./podcast";
import { memberChurches, roster, TeamRefusal, type TeamEnv } from "./team";

export interface AudioEnv extends TeamEnv {
  AUDIO_KV?: KVNamespace;
}

export interface AudioItem {
  id: string;
  kind: string;
  title: string;
  week?: number;
  seconds: number;
  size: number;
  chunks: number;
  v: string;
}

export const AUDIO = catalog as AudioItem[];
const CHUNK = 1024 * 1024;
const KIND_LABEL: Record<string, string> = { theology: "Theology", episode: "Episode", leadership: "Leadership", devotional: "Devotional", brotherhood: "Brotherhood" };

function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null;
  let start = m[1] ? Number(m[1]) : NaN;
  let end = m[2] ? Number(m[2]) : size - 1;
  if (Number.isNaN(start)) {
    start = Math.max(0, size - end);
    end = size - 1;
  }
  if (start >= size || start > end) return null;
  return { start, end: Math.min(end, size - 1) };
}

/** One file, whole or a byte range. HEAD gets the headers only. */
export async function streamAudio(env: AudioEnv, request: Request, id: string, churchId?: string): Promise<Response> {
  // The catalog, or (for a signed-in man or a live feed link) his own church's shipped episodes.
  const item = AUDIO.find((a) => a.id === id) ?? (churchId && env.SUPABASE_URL ? await shippedAudio(env, churchId, id) : null);
  if (!item || !env.AUDIO_KV) return new Response("Not found", { status: 404 });
  const rangeHeader = request.headers.get("range");
  const range = rangeHeader ? parseRange(rangeHeader, item.size) : null;
  if (rangeHeader && !range) return new Response(null, { status: 416, headers: { "content-range": `bytes */${item.size}` } });
  const start = range?.start ?? 0;
  const end = range?.end ?? item.size - 1;
  const headers = new Headers({
    "content-type": "audio/mpeg",
    "accept-ranges": "bytes",
    "content-length": String(end - start + 1),
    "cache-control": "private, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  if (range) headers.set("content-range", `bytes ${start}-${end}/${item.size}`);
  const first = Math.floor(start / CHUNK);
  const last = Math.floor(end / CHUNK);
  const kv = env.AUDIO_KV;
  // Read the first chunk before answering, so a file that isn't uploaded is a clean 404.
  const opening = await kv.get(`a:${item.id}:${item.v}:${first}`, { type: "arrayBuffer", cacheTtl: 3600 });
  if (!opening) return new Response("Not found", { status: 404 });
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });
  const { readable, writable } = new FixedLengthStream(end - start + 1);
  (async () => {
    const writer = writable.getWriter();
    try {
      for (let i = first; i <= last; i++) {
        const buf = i === first ? opening : await kv.get(`a:${item.id}:${item.v}:${i}`, { type: "arrayBuffer", cacheTtl: 3600 });
        if (!buf) throw new Error("missing chunk");
        const from = i === first ? start - i * CHUNK : 0;
        const to = i === last ? end - i * CHUNK + 1 : buf.byteLength;
        await writer.write(new Uint8Array(buf, from, to - from));
      }
      await writer.close();
    } catch (error) {
      console.error("audio stream failed", item.id, error instanceof Error ? error.message : "unknown");
      await writer.abort(error).catch(() => {});
    }
  })();
  return new Response(readable, { status: range ? 206 : 200, headers });
}

// ---------- Private feeds ----------

interface FeedProps {
  church_id: string;
  person_id: string;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const feedKey = (token: string) => `th:feed:${token}`;
const feedOf = (personId: string) => `th:feed-of:${personId}`;

/** His current private feed link, if he made one. */
export async function feedFor(env: AudioEnv, origin: string, personId: string): Promise<string | null> {
  const token = await env.OAUTH_KV.get(feedOf(personId));
  return token ? `${origin}/feed/${token}/podcast.xml` : null;
}

/** A new private feed link. The old one stops working at once. */
export async function newFeed(env: AudioEnv, origin: string, props: FeedProps): Promise<string> {
  const old = await env.OAUTH_KV.get(feedOf(props.person_id));
  if (old) await env.OAUTH_KV.delete(feedKey(old));
  const token = hex(crypto.getRandomValues(new Uint8Array(24)));
  await env.OAUTH_KV.put(feedKey(token), JSON.stringify(props));
  await env.OAUTH_KV.put(feedOf(props.person_id), token);
  return `${origin}/feed/${token}/podcast.xml`;
}

export async function stopFeed(env: AudioEnv, personId: string) {
  const old = await env.OAUTH_KV.get(feedOf(personId));
  if (old) await env.OAUTH_KV.delete(feedKey(old));
  await env.OAUTH_KV.delete(feedOf(personId));
}

/** The man behind a feed link, if the link is live and he's still on his church's team. */
async function feedOwner(env: AudioEnv, token: string): Promise<{ church_id: string; church_name: string; first_name: string } | null> {
  if (!/^[0-9a-f]{48}$/.test(token) || !memberChurches(env).length) return null;
  const props = await env.OAUTH_KV.get<FeedProps>(feedKey(token), "json");
  if (!props || !memberChurches(env).includes(props.church_id)) return null;
  const r = await roster(env, props.church_id);
  const man = r.men.find((m) => m.person_id === props.person_id);
  return man ? { church_id: props.church_id, church_name: r.church_name, first_name: man.first_name } : null;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const duration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Newest first in a podcast app: the theology lessons on top in path order, then the episode and the library.
const ORDER = ["theology", "episode", "leadership", "devotional", "brotherhood"];
export function feedOrder(): AudioItem[] {
  return AUDIO.slice().sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.week ?? 0) - (b.week ?? 0));
}

export async function feedRoute(env: AudioEnv, request: Request, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/feed\/([0-9a-f]+)\/(podcast\.xml|([a-z0-9-]+)\.mp3)$/);
  if (!m || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404 });
  const owner = await feedOwner(env, m[1]!);
  if (!owner) return new Response("This feed link isn't active. Make a new one on your Two Hats page.", { status: 404 });
  if (m[3]) return streamAudio(env, request, m[3], owner.church_id);
  const base = `${url.origin}/feed/${m[1]}`;
  // The pastor's shipped episodes on top, newest first, dated when he shipped them.
  const shipped = await shippedFeed(env, owner.church_id);
  const items: (AudioItem & { shipped_at?: string })[] = [...shipped, ...feedOrder()];
  // Fixed dates a minute apart keep the order steady in every app.
  const start = Date.UTC(2026, 10, 24, 12, 0, 0);
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
<title>Two Hats: ${xml(owner.church_name)}</title>
<link>${xml(url.origin)}</link>
<description>Private listening for ${xml(owner.first_name)} and the men of ${xml(owner.church_name)}. Please don't share this link.</description>
<language>en-us</language>
<itunes:block>Yes</itunes:block>
<itunes:explicit>false</itunes:explicit>
<itunes:author>Two Hats</itunes:author>
<itunes:image href="${xml(url.origin)}/icon-512.png"/>
${items
  .map((a, i) => `<item>
<title>${xml(a.kind === "shipped" ? a.title : `${KIND_LABEL[a.kind] ?? "Audio"}${a.week ? `, week ${a.week}` : ""}: ${a.title}`)}</title>
<guid isPermaLink="false">two-hats-${a.id}-${a.v}</guid>
<pubDate>${new Date(a.shipped_at ? Date.parse(a.shipped_at) : start - (i - shipped.length) * 60_000).toUTCString()}</pubDate>
<enclosure url="${xml(`${base}/${a.id}.mp3`)}" length="${a.size}" type="audio/mpeg"/>
<itunes:duration>${duration(a.seconds)}</itunes:duration>
</item>`)
  .join("\n")}
</channel>
</rss>`;
  return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "private, max-age=300", "x-robots-tag": "noindex" } });
}

export function requireAudioId(id: string) {
  if (!AUDIO.some((a) => a.id === id)) throw new TeamRefusal(404, "That audio wasn't found.");
}
