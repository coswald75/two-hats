// Writes public/demo/sample-episode.wav: 30 seconds of quiet chord tones, so the demo's player cards
// have something to play. It's synthesized here, with no voice or recording in it.
import { mkdirSync, writeFileSync } from "node:fs";

const RATE = 8000;
const SECONDS = 30;
const CHORDS = [[196, 247, 294], [165, 196, 247], [131, 165, 196], [147, 185, 220]];
const CHORD_SECONDS = SECONDS / CHORDS.length / 2;

const samples = Buffer.alloc(RATE * SECONDS);
for (let i = 0; i < samples.length; i++) {
  const time = i / RATE;
  const place = time / CHORD_SECONDS;
  const chord = CHORDS[Math.floor(place) % CHORDS.length];
  const swell = Math.sin(Math.PI * (place % 1)) ** 2;
  const fade = Math.min(1, time / 2, (SECONDS - time) / 2);
  const tone = chord.reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * time), 0) / chord.length;
  samples[i] = Math.round(128 + 70 * swell * fade * tone);
}

const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + samples.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE, 28);
header.writeUInt16LE(1, 32);
header.writeUInt16LE(8, 34);
header.write("data", 36);
header.writeUInt32LE(samples.length, 40);

const out = new URL("../public/demo/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("sample-episode.wav", out), Buffer.concat([header, samples]));
