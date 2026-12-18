// Audio streamed from AUDIO_KV in 1 MiB chunks, with Range support so iPhones can seek and play on a
// locked screen. A signed-in man can play in the browser. The leadership team podcast is also a public
// feed at /feed/plt/, and the older /feed/<token>/ link for that same church keeps working.
import catalog from "./content/audio.json";
import approved from "./content/feed-approved.json";
import { isLeaderEmail, isOpenDemo, leaderChurchId, secretMatches } from "@two-hats/shared/identity";
import { serviceClient } from "@two-hats/shared/supabase";
import { shippedAudio, shippedFeed } from "./podcast";

const BYO_ID = /^byo-[0-9a-f]{12}$/;
const pubKey = (churchId: string, id: string) => `pub:${churchId}:${id}`;

interface PublishedMeta { id: string; v: string; title: string; feed_title?: string | null; description?: string | null; seconds: number; size: number; chunks: number; sent_at?: string | null; made_at?: string }

type PublishedEpisode = AudioItem & { shipped_at: string; description?: string };

/** Show notes stored on a pub: record, trimmed. Empty notes are left off the episode. */
function showNotes(value: string | null | undefined): string | undefined {
  const text = value?.trim().slice(0, 4000);
  return text || undefined;
}

function episodeFromMeta(meta: PublishedMeta): PublishedEpisode {
  const description = showNotes(meta.description);
  return {
    id: meta.id,
    kind: "byo",
    title: meta.feed_title || meta.title,
    seconds: meta.seconds,
    size: meta.size,
    chunks: meta.chunks,
    v: meta.v,
    shipped_at: meta.sent_at || meta.made_at || new Date(0).toISOString(),
    ...(description ? { description } : {}),
  };
}

/** A custom episode the pastor sent to this church's feed. */
export async function publishedAudio(env: AudioEnv, churchId: string, id: string): Promise<PublishedEpisode | null> {
  if (!BYO_ID.test(id) || !env.AUDIO_KV) return null;
  const meta = await env.AUDIO_KV.get<PublishedMeta>(pubKey(churchId, id), "json");
  return meta ? episodeFromMeta(meta) : null;
}

export async function publishedFeed(env: AudioEnv, churchId: string): Promise<PublishedEpisode[]> {
  if (!env.AUDIO_KV) return [];
  const listed = await env.AUDIO_KV.list({ prefix: `pub:${churchId}:`, limit: 200 });
  const rows = (await Promise.all(listed.keys.map((key) => env.AUDIO_KV!.get<PublishedMeta>(key.name, "json")))).filter((m): m is PublishedMeta => !!m);
  return rows.map(episodeFromMeta);
}
import { memberChurches, teamChurches, TeamRefusal, type TeamEnv, type Viewer } from "./team";
import { recordFeedHit } from "./usage";

export interface AudioEnv extends TeamEnv {
  AUDIO_KV?: KVNamespace;
  /** 64-hex token for the pastor's private test feed. A Worker secret; never logged or committed. */
  OWNER_TEST_FEED_TOKEN?: string;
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
export async function streamAudio(env: AudioEnv, request: Request, id: string, churchId?: string, found?: AudioItem | null): Promise<Response> {
  // The catalog, or (for a signed-in man or a live feed link) his own church's shipped episodes.
  // A caller that already looked the file up itself (a leader's Build your own draft) passes it in.
  const item = found !== undefined ? found : AUDIO.find((a) => a.id === id) ?? (churchId && env.SUPABASE_URL ? await shippedAudio(env, churchId, id) : null) ?? (churchId ? await publishedAudio(env, churchId, id) : null);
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

// ---------- The team feed ----------
// /feed/plt/ is the public leadership-team podcast (no token). /feed/<token>/ is the older link for a
// church; for the leadership team it serves the same public show, so an existing subscription keeps
// working. Other churches' token links stay unlisted. Episodes are shipped Mon/Wed/Fri shows, custom
// episodes on pub:<church>:<id>, and any premade episode still listed in content/feed-approved.json.

interface TeamFeedProps {
  church_id: string;
  team: true;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const feedKey = (token: string) => `th:feed:${token}`;
const teamFeedOf = (churchId: string) => `th:team-feed-of:${churchId}`;
const feedUrl = (origin: string, token: string) => `${origin}/feed/${token}/podcast.xml`;

/** Premade episodes the pastor approved for the feed, dated when he approved them. */
export const FEED_APPROVED = approved as { id: string; approved_at: string }[];

export interface FeedEpisode extends AudioItem {
  at: string;
  /** Show notes from a pub: record, when the pastor stored them. */
  description?: string;
}

/** Newest first: shipped shows, custom episodes, and any still-approved premade episodes. */
export async function teamFeedItems(env: AudioEnv, churchId: string): Promise<FeedEpisode[]> {
  const shipped = env.SUPABASE_URL ? await shippedFeed(env, churchId) : [];
  const custom = await publishedFeed(env, churchId);
  const premade = FEED_APPROVED.flatMap((a) => {
    const item = AUDIO.find((x) => x.id === a.id);
    return item ? [{ ...item, at: a.approved_at }] : [];
  });
  return [
    ...shipped.map(({ shipped_at, ...rest }) => ({ ...rest, at: shipped_at })),
    ...custom.map(({ shipped_at, description, ...rest }) => ({ ...rest, at: shipped_at, ...(description ? { description } : {}) })),
    ...premade,
  ].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** The leadership team church: the first real team church, Providence in production. */
export const pltChurchId = (env: AudioEnv) => teamChurches(env)[0] ?? null;

/** The church's team feed link, if a leader made one. */
export async function teamFeedFor(env: AudioEnv, origin: string, churchId: string): Promise<string | null> {
  const token = await env.OAUTH_KV.get(teamFeedOf(churchId));
  return token ? feedUrl(origin, token) : null;
}

/** A new team link. The old one stops working at once. */
export async function newTeamFeed(env: AudioEnv, origin: string, churchId: string): Promise<string> {
  const old = await env.OAUTH_KV.get(teamFeedOf(churchId));
  if (old) await env.OAUTH_KV.delete(feedKey(old));
  const token = hex(crypto.getRandomValues(new Uint8Array(24)));
  const props: TeamFeedProps = { church_id: churchId, team: true };
  await env.OAUTH_KV.put(feedKey(token), JSON.stringify(props));
  await env.OAUTH_KV.put(teamFeedOf(churchId), token);
  return feedUrl(origin, token);
}

/** The church behind a live team link. Retired per-man links (no `team`) open nothing. */
async function feedChurch(env: AudioEnv, token: string): Promise<{ church_id: string; church_name: string } | null> {
  if (!/^[0-9a-f]{48}$/.test(token) || !memberChurches(env).length) return null;
  const props = await env.OAUTH_KV.get<Partial<TeamFeedProps>>(feedKey(token), "json");
  if (!props?.team || !props.church_id || !memberChurches(env).includes(props.church_id)) return null;
  if ((await env.OAUTH_KV.get(teamFeedOf(props.church_id))) !== token) return null;
  const { data } = await serviceClient(env).from("churches").select("name").eq("id", props.church_id).maybeSingle();
  return { church_id: props.church_id, church_name: (data as { name?: string } | null)?.name ?? "Two Hats" };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** itunes:duration, also shown on the public show page. Hours only when the episode is an hour or longer. */
export const formatFeedDuration = (s: number) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(Math.floor(s / 3600) ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
const duration = formatFeedDuration;
const PRIVATE = { "cache-control": "private, max-age=300", "x-robots-tag": "noindex, nofollow" };
const PUBLIC_FEED = { "cache-control": "public, max-age=300" };
const AUDIO_PUBLIC_CACHE = "public, max-age=3600";
export const PLT_TITLE = "PLT Podcast";
export const PLT_DESCRIPTION = "Content pulled together by our senior pastor to help our leadership team family grow together in the Lord.";
/** Square RGB JPEG at /plt-podcast-cover.jpg. The query busts Apple Podcasts, iMessage, and browser caches when the art changes. */
export const PLT_COVER_PATH = "/plt-podcast-cover.jpg?v=2";
export const PLT_AUTHOR = "Chris Oswald";

const isPltChurch = (env: AudioEnv, churchId: string) => churchId === pltChurchId(env);

function presentAudio(audio: Response, pub: boolean): Response {
  if (!pub) {
    audio.headers.set("x-robots-tag", "noindex");
    return audio;
  }
  audio.headers.delete("x-robots-tag");
  audio.headers.set("cache-control", AUDIO_PUBLIC_CACHE);
  return audio;
}

function notesXml(description?: string): string {
  return description ? `\n<description>${xml(description)}</description>` : "";
}

/** RSS for a team feed. The leadership show is public; another church's token link stays unlisted. */
function teamChannel(opts: { title: string; description: string; self: string; origin: string; items: FeedEpisode[]; block: boolean; plt?: boolean }): string {
  const { title, description, self, origin, items, block, plt } = opts;
  // The public PLT show, both /feed/plt and that church's older token link, uses the square cover.
  // Another church's unlisted feed keeps the app icon and does not borrow the PLT byline.
  // The show's website is /plt, so Apple Podcasts opens the public page instead of the app sign-in.
  const imageHref = `${origin}${plt ? PLT_COVER_PATH : "/icon-512.png"}`;
  const author = plt ? PLT_AUTHOR : "Two Hats";
  const site = `${origin}${plt ? "/plt" : ""}`;
  const channelImage = plt
    ? `<image>
<url>${xml(imageHref)}</url>
<title>${xml(PLT_TITLE)}</title>
<link>${xml(site)}</link>
</image>
`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${xml(title)}</title>
<link>${xml(site)}</link>
<atom:link href="${xml(`${self}/podcast.xml`)}" rel="self" type="application/rss+xml"/>
<description>${xml(description)}</description>
<language>en-us</language>
${block ? "<itunes:block>Yes</itunes:block>\n" : ""}<itunes:explicit>false</itunes:explicit>
<itunes:author>${xml(author)}</itunes:author>
<itunes:type>episodic</itunes:type>
<itunes:category text="Religion &amp; Spirituality"><itunes:category text="Christianity" /></itunes:category>
${channelImage}<itunes:image href="${xml(imageHref)}" />
${items
  .map((a) => `<item>
<title>${xml(a.title)}</title>${notesXml(a.description)}
<guid isPermaLink="false">two-hats-${a.id}-${a.v}</guid>
<pubDate>${new Date(a.at).toUTCString()}</pubDate>
<enclosure url="${xml(`${self}/${a.id}.mp3`)}" length="${a.size}" type="audio/mpeg"/>
<itunes:duration>${duration(a.seconds)}</itunes:duration>
</item>`)
  .join("\n")}
</channel>
</rss>`;
}

function feedXmlResponse(request: Request, body: string, pub: boolean): Response {
  const headers = { "content-type": "application/rss+xml; charset=utf-8", ...(pub ? PUBLIC_FEED : PRIVATE) };
  return new Response(request.method === "HEAD" ? null : body, { headers });
}

/** Public, token-free leadership podcast: /feed/plt/podcast.xml and /feed/plt/<id>.mp3. */
export async function publicPltRoute(env: AudioEnv, request: Request, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/feed\/plt\/(podcast\.xml|([a-z0-9-]+)\.mp3)$/);
  if (!m || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404 });
  const churchId = pltChurchId(env);
  if (!churchId) return new Response("Not found", { status: 404 });
  void recordFeedHit(env, churchId, m[2] ?? null);
  const items = await teamFeedItems(env, churchId);
  if (m[2]) {
    if (!items.some((a) => a.id === m[2])) return new Response("Not found", { status: 404 });
    return presentAudio(await streamAudio(env, request, m[2], churchId), true);
  }
  const body = teamChannel({ title: PLT_TITLE, description: PLT_DESCRIPTION, self: `${url.origin}/feed/plt`, origin: url.origin, items, block: false, plt: true });
  return feedXmlResponse(request, body, true);
}

export async function feedRoute(env: AudioEnv, request: Request, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/feed\/([0-9a-f]+)\/(podcast\.xml|([a-z0-9-]+)\.mp3)$/);
  if (!m || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404 });
  const church = await feedChurch(env, m[1]!);
  if (!church) return new Response("This feed link isn't active. Ask your pastor for the new one.", { status: 404, headers: { "x-robots-tag": "noindex" } });
  const pub = isPltChurch(env, church.church_id);
  void recordFeedHit(env, church.church_id, m[3] ?? null);
  const items = await teamFeedItems(env, church.church_id);
  if (m[3]) {
    // Only what's in this feed plays through it.
    if (!items.some((a) => a.id === m[3])) return new Response("Not found", { status: 404, headers: pub ? {} : { "x-robots-tag": "noindex" } });
    return presentAudio(await streamAudio(env, request, m[3], church.church_id), pub);
  }
  const self = `${url.origin}/feed/${m[1]}`;
  const body = pub
    ? teamChannel({ title: PLT_TITLE, description: PLT_DESCRIPTION, self, origin: url.origin, items, block: false, plt: true })
    : teamChannel({
        title: `Two Hats: ${church.church_name}`,
        description: `Private listening for the men of ${church.church_name}. Please keep this link inside the team.`,
        self,
        origin: url.origin,
        items,
        block: true,
      });
  return feedXmlResponse(request, body, pub);
}

// ---------- The pastor's private test feed ----------
// A separate, unguessable link for his own listening. Not the team feed. The token is a Worker
// secret (OWNER_TEST_FEED_TOKEN). Episodes he sends to "My test feed" sit here, plus one seeded
// demo episode so the feed has something to play from the start.

const TEST_TOKEN = /^[0-9a-f]{64}$/;
const testPubKey = (churchId: string, id: string) => `testpub:${churchId}:${id}`;
const testPubPrefix = (churchId: string) => `testpub:${churchId}:`;
const TEST_SEED_ID = "ep01";
export const testFeedUrl = (origin: string, token: string) => `${origin}/feed/mine/${token}/podcast.xml`;

export function ownerTestToken(env: AudioEnv): string | null {
  const token = env.OWNER_TEST_FEED_TOKEN?.trim() ?? "";
  return TEST_TOKEN.test(token) ? token : null;
}

export const ownerTestFeedConfigured = (env: AudioEnv) => !!ownerTestToken(env);

/** The real leader, signed in to his own church, with the test-feed secret set. */
export async function ownerTestFeedAllowed(env: AudioEnv, viewer: Viewer): Promise<boolean> {
  if (!ownerTestFeedConfigured(env) || viewer.kind !== "leader" || isOpenDemo(viewer.props)) return false;
  if (!isLeaderEmail(env, viewer.props.email)) return false;
  const church = await leaderChurchId(env);
  return !!church && church === viewer.r.church_id;
}


/** Custom episodes the pastor sent to his private test feed, not the team feed. */
export async function testPublishedAudio(env: AudioEnv, churchId: string, id: string): Promise<(AudioItem & { shipped_at: string }) | null> {
  if (!BYO_ID.test(id) || !env.AUDIO_KV) return null;
  const meta = await env.AUDIO_KV.get<PublishedMeta>(testPubKey(churchId, id), "json");
  if (!meta) return null;
  return { id: meta.id, kind: "byo", title: meta.feed_title || meta.title, seconds: meta.seconds, size: meta.size, chunks: meta.chunks, v: meta.v, shipped_at: meta.sent_at || meta.made_at || new Date(0).toISOString() };
}

export async function testPublishedFeed(env: AudioEnv, churchId: string): Promise<(AudioItem & { shipped_at: string })[]> {
  if (!env.AUDIO_KV) return [];
  const listed = await env.AUDIO_KV.list({ prefix: testPubPrefix(churchId), limit: 200 });
  const rows = (await Promise.all(listed.keys.map((key) => env.AUDIO_KV!.get<PublishedMeta>(key.name, "json")))).filter((m): m is PublishedMeta => !!m);
  return rows.map((meta) => ({ id: meta.id, kind: "byo" as const, title: meta.feed_title || meta.title, seconds: meta.seconds, size: meta.size, chunks: meta.chunks, v: meta.v, shipped_at: meta.sent_at || meta.made_at || new Date(0).toISOString() }));
}

function testSeedEpisode(): FeedEpisode | null {
  const item = AUDIO.find((x) => x.id === TEST_SEED_ID);
  if (!item) return null;
  const approved = FEED_APPROVED.find((a) => a.id === TEST_SEED_ID);
  return { ...item, at: approved?.approved_at ?? "2026-11-25T14:39:00.000Z" };
}

/** Newest first: episodes sent to the test feed, plus the seeded demo episode. */
export async function ownerTestFeedItems(env: AudioEnv, churchId: string): Promise<FeedEpisode[]> {
  const custom = await testPublishedFeed(env, churchId);
  const seed = testSeedEpisode();
  return [...custom.map(({ shipped_at, ...rest }) => ({ ...rest, at: shipped_at })), ...(seed ? [seed] : [])].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export async function ownerTestFeedFor(env: AudioEnv, origin: string): Promise<string | null> {
  const token = ownerTestToken(env);
  return token ? testFeedUrl(origin, token) : null;
}


function ownerTestApplePage(title: string, appleHref: string, feedHref: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${xml(title)}</title>
<style>
body{margin:0;padding:2.5rem 1.25rem;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#1a1714;color:#f4efe6;text-align:center}
h1{margin:0 0 1.75rem;font-size:1.35rem;font-weight:650;line-height:1.3}
a.btn{display:inline-block;padding:1rem 1.35rem;border-radius:999px;background:#f4efe6;color:#1a1714;font-weight:650;font-size:1.1rem;text-decoration:none}
p.fallback{margin:2rem auto 0;max-width:28rem;font-size:.95rem;line-height:1.45;color:#d8d0c4}
code{display:block;margin-top:.6rem;padding:.7rem .8rem;border-radius:.5rem;background:#2a2622;color:#f4efe6;font-size:.8rem;word-break:break-all;text-align:left}
</style>
</head>
<body>
<h1>${xml(title)}</h1>
<script>window.location = ${JSON.stringify(appleHref)};</script>
<p><a class="btn" href="${xml(appleHref)}">Add to Apple Podcasts</a></p>
<p class="fallback">Not on iPhone? Copy this feed address into your podcast app
<code>${xml(feedHref)}</code></p>
</body>
</html>`;
}

export async function ownerTestFeedRoute(env: AudioEnv, request: Request, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/feed\/mine\/([0-9a-f]+)\/(podcast\.xml|apple|([a-z0-9-]+)\.mp3)$/);
  if (!m || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404 });
  const expected = ownerTestToken(env);
  if (!expected || !TEST_TOKEN.test(m[1]!) || !(await secretMatches(m[1]!, expected))) {
    return new Response("This feed link isn't active.", { status: 404, headers: { "x-robots-tag": "noindex" } });
  }
  const churchId = await leaderChurchId(env);
  if (!churchId || !memberChurches(env).includes(churchId)) {
    return new Response("This feed link isn't active.", { status: 404, headers: { "x-robots-tag": "noindex" } });
  }
  if (m[2] === "apple") {
    const title = "Two Hats: My test feed";
    const feedHref = `${url.origin}/feed/mine/${m[1]}/podcast.xml`;
    const appleHref = `podcasts://${url.host}/feed/mine/${m[1]}/podcast.xml`;
    const headers = { "content-type": "text/html; charset=utf-8", ...PRIVATE };
    return new Response(request.method === "HEAD" ? null : ownerTestApplePage(title, appleHref, feedHref), { headers });
  }
  const items = await ownerTestFeedItems(env, churchId);
  if (m[3]) {
    const item = items.find((a) => a.id === m[3]);
    if (!item) return new Response("Not found", { status: 404, headers: { "x-robots-tag": "noindex" } });
    const found = item.id === TEST_SEED_ID ? item : ((await testPublishedAudio(env, churchId, item.id)) ?? item);
    const audio = await streamAudio(env, request, m[3], churchId, found);
    audio.headers.set("x-robots-tag", "noindex");
    return audio;
  }
  const self = `${url.origin}/feed/mine/${m[1]}`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>Two Hats: My test feed</title>
<link>${xml(url.origin)}</link>
<atom:link href="${xml(`${self}/podcast.xml`)}" rel="self" type="application/rss+xml"/>
<description>Private test listening for the pastor. This is not the team feed. Please keep this link to yourself.</description>
<language>en-us</language>
<itunes:block>Yes</itunes:block>
<itunes:explicit>false</itunes:explicit>
<itunes:author>Two Hats</itunes:author>
<itunes:type>episodic</itunes:type>
<itunes:category text="Religion &amp; Spirituality"><itunes:category text="Christianity"/></itunes:category>
<itunes:image href="${xml(url.origin)}/icon-512.png"/>
${items
  .map((a) => `<item>
<title>${xml(a.title)}</title>
<guid isPermaLink="false">two-hats-test-${a.id}-${a.v}</guid>
<pubDate>${new Date(a.at).toUTCString()}</pubDate>
<enclosure url="${xml(`${self}/${a.id}.mp3`)}" length="${a.size}" type="audio/mpeg"/>
<itunes:duration>${duration(a.seconds)}</itunes:duration>
</item>`)
  .join("\n")}
</channel>
</rss>`;
  const headers = { "content-type": "application/rss+xml; charset=utf-8", ...PRIVATE };
  return new Response(request.method === "HEAD" ? null : body, { headers });
}

export function requireAudioId(id: string) {
  if (!AUDIO.some((a) => a.id === id)) throw new TeamRefusal(404, "That audio wasn't found.");
}
