// Public subscribe and listen page for the leadership podcast: /plt and /plt/.
// No sign-in. iMessage reads the Open Graph tags; the buttons open a podcast app.
import { PLT_COVER_PATH, PLT_DESCRIPTION, PLT_TITLE, formatFeedDuration, pltChurchId, teamFeedItems, type AudioEnv, type FeedEpisode } from "./audio";

const htmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const when = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(date);
};

function episodeHtml(item: FeedEpisode): string {
  const src = `/feed/plt/${encodeURIComponent(item.id)}.mp3`;
  const notes = item.description ? `<p class="notes">${htmlEscape(item.description)}</p>` : "";
  return `<article class="episode">
<h3>${htmlEscape(item.title)}</h3>
<p class="meta"><time datetime="${htmlEscape(item.at)}">${htmlEscape(when(item.at))}</time><span class="len">${htmlEscape(formatFeedDuration(item.seconds))}</span></p>
${notes}<audio controls preload="metadata" src="${htmlEscape(src)}"></audio>
</article>`;
}

function pageHtml(origin: string, host: string, items: FeedEpisode[]): string {
  const cover = `${origin}${PLT_COVER_PATH}`;
  const pageUrl = `${origin}/plt`;
  const feed = `${origin}/feed/plt/podcast.xml`;
  const apple = `podcast://${host}/feed/plt/podcast.xml`;
  const overcast = `overcast://x-callback-url/add?url=${encodeURIComponent(feed)}`;
  const pocket = `pktc://subscribe/${host}/feed/plt/podcast.xml`;
  const title = htmlEscape(PLT_TITLE);
  const description = htmlEscape(PLT_DESCRIPTION);
  const episodes = items.length
    ? items.map(episodeHtml).join("\n")
    : `<p class="empty">No episodes yet.</p>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#fbf8f1">
<link rel="canonical" href="${htmlEscape(pageUrl)}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${htmlEscape(cover)}">
<meta property="og:url" content="${htmlEscape(pageUrl)}">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${htmlEscape(cover)}">
<link rel="alternate" type="application/rss+xml" title="${title}" href="${htmlEscape(feed)}" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&amp;family=Source+Serif+4:wght@500;600&amp;display=swap" rel="stylesheet">
<style>
:root {
  --paper: #fbf8f1;
  --surface: #fffdf9;
  --teal: #14546f;
  --teal-dark: #0f4258;
  --rust: #b8472f;
  --highlight: #f6ecd0;
  --tint: #e6eff2;
  --rule: #e8e2d4;
  --text: #22272b;
  --text-2: #3b434b;
  --muted: #5d6670;
  --serif: "Source Serif 4", Georgia, "Times New Roman", serif;
  --sans: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
}
* { box-sizing: border-box; }
html { background: var(--paper); }
body {
  margin: 0;
  background: var(--paper);
  color: var(--text);
  font: 400 17px/1.5 var(--sans);
  -webkit-font-smoothing: antialiased;
}
main {
  width: min(28rem, calc(100% - 2rem));
  margin: 0 auto;
  padding: max(1.75rem, env(safe-area-inset-top)) 0 max(2.75rem, env(safe-area-inset-bottom));
}
.cover {
  width: min(16.5rem, 78vw);
  height: auto;
  aspect-ratio: 1;
  margin: 0 auto 1.25rem;
  display: block;
  border-radius: 16px;
  border: 1px solid var(--rule);
  background: var(--highlight);
  object-fit: cover;
}
h1 {
  margin: 0;
  font-family: var(--serif);
  font-weight: 600;
  font-size: 2.05rem;
  line-height: 1.15;
  letter-spacing: -0.01em;
  text-align: center;
}
.rule {
  width: 40px;
  margin: 0.85rem auto 1rem;
  border: 0;
  border-top: 2px solid var(--rust);
}
.lede {
  margin: 0 0 1.5rem;
  color: var(--text-2);
  text-align: center;
  text-wrap: balance;
}
.actions, .secondary { display: flex; flex-direction: column; gap: 0.65rem; }
.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 52px;
  padding: 0.85rem 1rem;
  border-radius: 12px;
  border: 1px solid var(--teal);
  background: var(--surface);
  color: var(--teal);
  font: 600 1rem/1.2 var(--sans);
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}
.btn.primary {
  min-height: 58px;
  background: var(--teal);
  border-color: var(--teal);
  color: #fff;
  font-size: 1.125rem;
}
.btn.primary:hover { background: var(--teal-dark); color: #fff; }
.btn:hover { background: var(--tint); }
.btn:focus-visible { outline: 2px solid var(--teal); outline-offset: 3px; }
.note {
  margin: 1rem 0 0;
  color: var(--muted);
  font-size: 0.92rem;
  line-height: 1.45;
  text-align: center;
  text-wrap: balance;
}
.episodes { margin-top: 2.25rem; }
.episodes > h2 {
  margin: 0 0 0.35rem;
  font-family: var(--serif);
  font-weight: 600;
  font-size: 1.4rem;
}
.episode { padding: 1.05rem 0; border-top: 1px solid var(--rule); }
.episode h3 {
  margin: 0 0 0.2rem;
  font-family: var(--serif);
  font-weight: 600;
  font-size: 1.15rem;
  line-height: 1.3;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.85rem;
  margin: 0 0 0.55rem;
  color: var(--muted);
  font-size: 0.875rem;
}
.notes {
  margin: 0 0 0.75rem;
  color: var(--text-2);
  white-space: pre-wrap;
}
audio { width: 100%; }
.empty { margin: 0.5rem 0 0; color: var(--muted); }
@media (min-width: 720px) {
  main { width: min(40rem, calc(100% - 4rem)); padding-top: 2.75rem; }
  .cover { width: 18rem; }
  .secondary { flex-direction: row; }
  .secondary .btn { flex: 1; min-width: 0; }
}
</style>
</head>
<body>
<main>
<img class="cover" src="${htmlEscape(cover)}" width="3000" height="3000" alt="${title}">
<h1>${title}</h1>
<hr class="rule">
<p class="lede">${description}</p>
<div class="actions">
<a class="btn primary" href="${htmlEscape(apple)}">Open in Apple Podcasts</a>
<div class="secondary">
<a class="btn" href="${htmlEscape(overcast)}">Overcast</a>
<a class="btn" href="${htmlEscape(pocket)}">Pocket Casts</a>
<button type="button" class="btn" id="copy-rss" data-rss="${htmlEscape(feed)}">Copy RSS Link</button>
</div>
</div>
<p class="note">Or in Apple Podcasts, tap Library, the three dots, and Follow a Show by URL.</p>
<section class="episodes" aria-labelledby="episodes-h">
<h2 id="episodes-h">Episodes</h2>
${episodes}
</section>
</main>
<script>
(function () {
  var button = document.getElementById("copy-rss");
  if (!button) return;
  function fallback(url) {
    var area = document.createElement("textarea");
    area.value = url;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    area.remove();
    return ok;
  }
  button.addEventListener("click", function () {
    var url = button.getAttribute("data-rss") || "";
    var mark = function () { button.textContent = "Copied"; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(mark, function () { if (fallback(url)) mark(); });
    } else if (fallback(url)) {
      mark();
    }
  });
})();
</script>
</body>
</html>`;
}

/** GET /plt and GET /plt/. Anything else under /plt/ is a miss, so the app shell never answers it. */
export async function pltPageRoute(env: AudioEnv, request: Request, url: URL): Promise<Response> {
  if (url.pathname !== "/plt" && url.pathname !== "/plt/") return new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found", { status: 404 });
  const churchId = pltChurchId(env);
  if (!churchId) return new Response("Not found", { status: 404 });
  const items = await teamFeedItems(env, churchId);
  const body = pageHtml(url.origin, url.host, items);
  const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" };
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}
