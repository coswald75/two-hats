// Puts the team's private audio into the AUDIO_KV namespace in 1 MiB chunks, and writes the catalog the
// Worker serves from. Audio stays private: the Worker only streams it to a signed-in man or his private
// feed link. Run from web/: node scripts/upload-audio.mjs [--catalog-only]
// Files come from the Two Hats vault on the Mac Studio. Nothing here is a secret.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VAULT = "/Users/studio/Documents/Sermon_Vault/Two Hats";
const NAMESPACE = "b8a972ba99694cf2ab275bdad5ca62d6";
const CHUNK = 1024 * 1024;
const curriculum = JSON.parse(readFileSync(new URL("../worker/content/curriculum.json", import.meta.url), "utf8"));

const clean = (title) => title.replace(/\s*→\s*prayer\s*$/i, "").replace(/[\u2013\u2014]/g, "-").replace(/\s+·\s+/, ": ").trim();
const firstLine = (path) => readFileSync(path, "utf8").split("\n")[0].replace(/^#\s*/, "");

const items = [];
for (const lesson of curriculum.theology) {
  const n = lesson.id.slice(1);
  const file = execFileSync("/bin/ls", [join(VAULT, "Podcast Segments/Theology")], { encoding: "utf8" }).split("\n").find((f) => f.startsWith(`W${n} `) && f.endsWith(".mp3"));
  if (file) items.push({ id: lesson.id, kind: "theology", title: lesson.title, week: lesson.week, file: join(VAULT, "Podcast Segments/Theology", file) });
}
items.push({ id: "ep01", kind: "episode", title: "Episode 1: A Steward Who Longs for the King", file: join(VAULT, "Podcast Episodes/2026-11-24-ep01-a-steward-who-longs-for-the-king.mp3") });
for (const kind of ["leadership", "devotional", "brotherhood"]) {
  const dir = join(VAULT, "Podcast Segments", kind);
  for (const f of execFileSync("/bin/ls", [dir], { encoding: "utf8" }).split("\n").filter((x) => x.endsWith(".mp3"))) {
    const slug = f.replace(/\.mp3$/, "");
    items.push({ id: `${kind.slice(0, 3)}-${slug}`.slice(0, 60), kind, title: clean(firstLine(join(dir, `${slug}.md`))), file: join(dir, f) });
  }
}

const catalogOnly = process.argv.includes("--catalog-only");
const work = mkdtempSync(join(tmpdir(), "th-audio-"));
const catalog = [];
let batch = [];
let batchBytes = 0;
let batches = 0;
const flush = () => {
  if (!batch.length) return;
  const path = join(work, `bulk-${batches++}.json`);
  writeFileSync(path, JSON.stringify(batch));
  execFileSync("npx", ["wrangler", "kv", "bulk", "put", path, "--namespace-id", NAMESPACE, "--remote"], { stdio: ["ignore", "ignore", "inherit"] });
  batch = [];
  batchBytes = 0;
};
try {
  for (const item of items) {
    const bytes = readFileSync(item.file);
    const v = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
    const seconds = Math.round(Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", item.file], { encoding: "utf8" }).trim()));
    const chunks = Math.ceil(bytes.length / CHUNK);
    catalog.push({ id: item.id, kind: item.kind, title: item.title, ...(item.week ? { week: item.week } : {}), seconds, size: bytes.length, chunks, v });
    if (catalogOnly) continue;
    for (let i = 0; i < chunks; i++) {
      const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK);
      batch.push({ key: `a:${item.id}:${v}:${i}`, value: part.toString("base64"), base64: true });
      batchBytes += part.length;
      if (batchBytes > 40 * CHUNK) flush();
    }
    console.log(`${item.id}  ${Math.round(seconds / 60)} min  ${chunks} chunks`);
  }
  flush();
} finally {
  rmSync(work, { recursive: true, force: true });
}
writeFileSync(new URL("../worker/content/audio.json", import.meta.url), JSON.stringify(catalog, null, 1) + "\n");
console.log(`${catalog.length} audio files in the catalog.`);
