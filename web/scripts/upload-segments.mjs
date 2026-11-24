// Puts Aristoi's premade segment MP3s into AUDIO_KV, so Ship it can stitch them. Run from web/:
//   node scripts/upload-segments.mjs <folder>
// <folder> holds index.json ({ "<segment_id>": { "file": "<name>.mp3" } }) and the MP3s beside it.
// Each file goes in 1 MiB chunks under seg:<segment_id>:<i>, then seg:manifest lists what's there.
// Only audio goes up: no member data, no secrets. Segments already in the manifest with the same size
// are skipped, so a re-run only uploads what's new.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MiB = 1024 * 1024;
const BYTES_PER_SECOND = 16_000; // the segments are all 128 kbps
const folder = process.argv[2];
if (!folder) throw new Error("Usage: node scripts/upload-segments.mjs <folder>");
const index = JSON.parse(readFileSync(join(folder, "index.json"), "utf8"));
const wrangler = (args, input) => {
  const out = spawnSync("npx", ["wrangler", "kv", ...args, "--binding", "AUDIO_KV", "--remote"], { encoding: "utf8", input });
  if (out.status !== 0) throw new Error(`wrangler kv ${args[0]} ${args[1]} failed: ${out.stderr.slice(-400)}`);
  return out.stdout;
};
let manifest = {};
try {
  manifest = JSON.parse(wrangler(["key", "get", "seg:manifest", "--text"]));
} catch {
  manifest = {};
}
const temp = mkdtempSync(join(tmpdir(), "two-hats-seg-"));
let pairs = [];
let uploaded = 0;
const flush = () => {
  if (!pairs.length) return;
  const file = join(temp, "batch.json");
  writeFileSync(file, JSON.stringify(pairs));
  wrangler(["bulk", "put", file]);
  pairs = [];
};
try {
  for (const [id, { file }] of Object.entries(index)) {
    const path = join(folder, "files", file);
    const size = statSync(path).size;
    if (manifest[id]?.size === size) continue;
    const bytes = readFileSync(path);
    const chunks = Math.ceil(size / MiB);
    for (let i = 0; i < chunks; i++) pairs.push({ key: `seg:${id}:${i}`, value: bytes.subarray(i * MiB, (i + 1) * MiB).toString("base64"), base64: true });
    manifest[id] = { size, chunks, seconds: Math.round(size / BYTES_PER_SECOND) };
    uploaded++;
    if (pairs.length >= 20) flush();
  }
  flush();
  const file = join(temp, "manifest.json");
  writeFileSync(file, JSON.stringify([{ key: "seg:manifest", value: JSON.stringify(manifest) }]));
  wrangler(["bulk", "put", file]);
  console.log(`Uploaded ${uploaded} segment(s). ${Object.keys(manifest).length} on the site in all.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
